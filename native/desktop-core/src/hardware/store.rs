use super::{config::StationConfig, model::*};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::Serialize;
use serde::de::DeserializeOwned;
use std::fs::{File, OpenOptions};
use std::path::Path;
use std::time::Duration;

pub(crate) struct Store {
    pub(crate) db: Connection,
    _station_lock: File,
}

impl Store {
    pub(crate) fn open(root: &Path) -> HardwareResult<Self> {
        std::fs::create_dir_all(root).map_err(storage_error)?;
        let station_lock = lock_station(&root.join("hardware.lock"))?;
        let mut db = Connection::open(root.join("hardware.sqlite3")).map_err(storage_error)?;
        db.busy_timeout(Duration::from_secs(2))
            .map_err(storage_error)?;
        let version: u16 = db
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .map_err(storage_error)?;
        if version > 1 {
            return Err(HardwareError::StorageUnavailable);
        }
        db.execute_batch(
            "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;",
        )
        .map_err(storage_error)?;
        if version == 0 {
            let tx = db
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(storage_error)?;
            tx.execute_batch(
                "CREATE TABLE settings (
                   singleton INTEGER PRIMARY KEY CHECK(singleton=1), current TEXT NOT NULL, previous TEXT
                 );
                 CREATE TABLE print_job (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
                 CREATE TABLE print_attempt (
                   id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES print_job(id),
                   request_id TEXT NOT NULL UNIQUE, state TEXT NOT NULL, created INTEGER NOT NULL,
                   payload TEXT NOT NULL
                 );
                 CREATE INDEX print_attempt_queue ON print_attempt(state, created, id);
                 CREATE INDEX print_attempt_job ON print_attempt(job_id);
                 PRAGMA user_version=1;",
            ).map_err(storage_error)?;
            tx.execute(
                "INSERT INTO settings (singleton, current) VALUES (1, ?1)",
                [serialize(&StationConfig::new())?],
            )
            .map_err(storage_error)?;
            tx.commit().map_err(storage_error)?;
        }
        Ok(Self {
            db,
            _station_lock: station_lock,
        })
    }

    pub(crate) fn load(&self) -> HardwareResult<StationConfig> {
        let config: StationConfig = self
            .db
            .query_row(
                "SELECT current FROM settings WHERE singleton=1",
                [],
                |row| row.get::<_, String>(0),
            )
            .map_err(storage_error)
            .and_then(|text| deserialize(&text))?;
        config.verify().map_err(storage_error)?;
        Ok(config)
    }

    pub(crate) fn backup(&self) -> HardwareResult<StationConfig> {
        let text: Option<String> = self
            .db
            .query_row(
                "SELECT previous FROM settings WHERE singleton=1",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(storage_error)?
            .flatten();
        let config: StationConfig = deserialize(&text.ok_or(HardwareError::NotFound)?)?;
        config.verify().map_err(storage_error)?;
        Ok(config)
    }

    pub(crate) fn save(
        &mut self,
        config: &StationConfig,
        keep_previous: bool,
    ) -> HardwareResult<()> {
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(storage_error)?;
        let sql = if keep_previous {
            "UPDATE settings SET previous=current, current=?1 WHERE singleton=1"
        } else {
            "UPDATE settings SET current=?1 WHERE singleton=1"
        };
        tx.execute(sql, params![serialize(config)?])
            .map_err(storage_error)?;
        tx.commit().map_err(storage_error)
    }
}

pub(crate) fn serialize<T: Serialize>(value: &T) -> HardwareResult<String> {
    serde_json::to_string(value).map_err(storage_error)
}

pub(crate) fn deserialize<T: DeserializeOwned>(text: &str) -> HardwareResult<T> {
    serde_json::from_str(text).map_err(storage_error)
}

pub(crate) fn storage_error<T>(_error: T) -> HardwareError {
    HardwareError::StorageUnavailable
}

fn lock_station(path: &Path) -> HardwareResult<File> {
    let mut options = OpenOptions::new();
    options.read(true).write(true).create(true).truncate(false);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.share_mode(0);
    }
    let file = options.open(path).map_err(storage_error)?;
    #[cfg(unix)]
    {
        use std::os::fd::AsRawFd;
        unsafe extern "C" {
            fn flock(fd: std::ffi::c_int, operation: std::ffi::c_int) -> std::ffi::c_int;
        }
        // LOCK_EX | LOCK_NB holds exclusive ownership until this file descriptor closes.
        if unsafe { flock(file.as_raw_fd(), 2 | 4) } != 0 {
            return Err(HardwareError::DeviceBusy);
        }
    }
    Ok(file)
}
