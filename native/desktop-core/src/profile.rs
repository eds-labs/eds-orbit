use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs::{File, OpenOptions};
use std::path::{Path, PathBuf};
use uuid::Uuid;

const STORAGE: &str = "PACKTISCH_PROFILE_UNAVAILABLE";

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Appearance {
    #[default]
    System,
    Light,
    Dark,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkstationProfile {
    pub id: Uuid,
    pub server: String,
    pub project_id: Option<Uuid>,
    pub station_id: Option<Uuid>,
    pub device_id: Option<Uuid>,
    pub station_name: Option<String>,
    #[serde(default)]
    pub hardware_ready: bool,
    #[serde(default)]
    pub revoke_pending: bool,
    #[serde(default)]
    pub appearance: Appearance,
}

impl WorkstationProfile {
    pub fn new(server: String) -> Self {
        Self {
            id: Uuid::new_v4(),
            server,
            project_id: None,
            station_id: None,
            device_id: None,
            station_name: None,
            hardware_ready: false,
            revoke_pending: false,
            appearance: Appearance::System,
        }
    }
}

pub struct ProfileStore {
    root: PathBuf,
    db: Connection,
    _instance_lock: File,
}

impl ProfileStore {
    pub fn open(root: &Path) -> Result<Self, &'static str> {
        std::fs::create_dir_all(root).map_err(|_| STORAGE)?;
        let lock = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(root.join("instance.lock"))
            .map_err(|_| STORAGE)?;
        lock.try_lock().map_err(|_| "PACKTISCH_INSTANCE_RUNNING")?;
        let mut db = Connection::open(root.join("profiles.sqlite3")).map_err(|_| STORAGE)?;
        let version: u32 = db
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .map_err(|_| STORAGE)?;
        match version {
            0 => {
                let migration = db.transaction().map_err(|_| STORAGE)?;
                migration.execute_batch(
                    "CREATE TABLE profiles (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
                     CREATE TABLE active_profile (id INTEGER PRIMARY KEY CHECK(id = 1), profile TEXT NOT NULL);
                     CREATE TABLE recovery (
                        profile TEXT NOT NULL, kind TEXT NOT NULL, item TEXT NOT NULL,
                        payload TEXT NOT NULL, PRIMARY KEY (profile, kind, item)
                     );
                     PRAGMA user_version = 1;",
                ).map_err(|_| STORAGE)?;
                migration.commit().map_err(|_| STORAGE)?;
            }
            1 => {}
            _ => return Err("PACKTISCH_PROFILE_UPGRADE_REQUIRED"),
        }
        Ok(Self {
            root: root.into(),
            db,
            _instance_lock: lock,
        })
    }

    pub fn load(&self) -> Result<Option<WorkstationProfile>, &'static str> {
        let data = self.db.query_row(
            "SELECT p.payload FROM active_profile a JOIN profiles p ON p.id = a.profile WHERE a.id = 1",
            [],
            |row| row.get::<_, String>(0),
        ).optional().map_err(|_| STORAGE)?;
        data.map(|json| serde_json::from_str(&json).map_err(|_| STORAGE))
            .transpose()
    }

    pub fn save(&mut self, profile: &WorkstationProfile) -> Result<(), &'static str> {
        let payload = serde_json::to_string(profile).map_err(|_| STORAGE)?;
        let id = profile.id.to_string();
        let write = self.db.transaction().map_err(|_| STORAGE)?;
        write.execute(
            "INSERT INTO profiles VALUES (?1, ?2) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload",
            params![id, payload],
        ).map_err(|_| STORAGE)?;
        write.execute(
            "INSERT INTO active_profile VALUES (1, ?1) ON CONFLICT(id) DO UPDATE SET profile = excluded.profile",
            [&id],
        ).map_err(|_| STORAGE)?;
        write.commit().map_err(|_| STORAGE)
    }

    pub fn archive(&self) -> Result<(), &'static str> {
        self.db
            .execute("DELETE FROM active_profile WHERE id = 1", [])
            .map_err(|_| STORAGE)?;
        Ok(())
    }

    pub fn devices(&self, id: Uuid) -> PathBuf {
        self.root.join("workstations").join(id.to_string())
    }

    pub fn record(
        &self,
        profile: Uuid,
        kind: &str,
        item: Uuid,
        entry: Option<&Value>,
    ) -> Result<(), &'static str> {
        let profile = profile.to_string();
        let item = item.to_string();
        if let Some(entry) = entry {
            let payload = serde_json::to_string(entry).map_err(|_| STORAGE)?;
            self.db
                .execute(
                    "INSERT INTO recovery VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(profile, kind, item) DO UPDATE SET payload = excluded.payload",
                    params![profile, kind, item, payload],
                )
                .map_err(|_| STORAGE)?;
        } else {
            self.db
                .execute(
                    "DELETE FROM recovery WHERE profile = ?1 AND kind = ?2 AND item = ?3",
                    params![profile, kind, item],
                )
                .map_err(|_| STORAGE)?;
        }
        Ok(())
    }

    pub fn recoveries(
        &self,
        profile: Uuid,
        kind: &str,
    ) -> Result<Vec<(Uuid, Value)>, &'static str> {
        let mut read = self
            .db
            .prepare(
                "SELECT item, payload FROM recovery WHERE profile = ?1 AND kind = ?2 ORDER BY item",
            )
            .map_err(|_| STORAGE)?;
        let rows = read
            .query_map(params![profile.to_string(), kind], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(|_| STORAGE)?;
        rows.map(|row| {
            let (id, payload) = row.map_err(|_| STORAGE)?;
            Ok((
                Uuid::parse_str(&id).map_err(|_| STORAGE)?,
                serde_json::from_str(&payload).map_err(|_| STORAGE)?,
            ))
        })
        .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reopens_one_profile_without_inheriting_archived_work() {
        let root = std::env::temp_dir().join(format!("orbit-profile-{}", Uuid::new_v4()));
        let mut store = ProfileStore::open(&root).expect("profile storage");
        let profile = WorkstationProfile::new("https://orbit.example/".into());
        store.save(&profile).unwrap();
        let job = Uuid::new_v4();
        let receipt = serde_json::json!({"outcome": "unknown"});
        store
            .record(profile.id, "print", job, Some(&receipt))
            .unwrap();
        assert_eq!(
            ProfileStore::open(&root).err(),
            Some("PACKTISCH_INSTANCE_RUNNING")
        );
        drop(store);

        let mut store = ProfileStore::open(&root).unwrap();
        assert_eq!(store.load().unwrap().unwrap().id, profile.id);
        assert_eq!(
            store.recoveries(profile.id, "print").unwrap(),
            [(job, receipt)]
        );
        store.archive().unwrap();
        let next = WorkstationProfile::new("https://another.example/".into());
        store.save(&next).unwrap();
        assert_ne!(store.devices(profile.id), store.devices(next.id));
        assert!(store.recoveries(next.id, "print").unwrap().is_empty());
        assert_eq!(store.recoveries(profile.id, "print").unwrap().len(), 1);
        drop(store);
        std::fs::remove_dir_all(root).unwrap();
    }
}
