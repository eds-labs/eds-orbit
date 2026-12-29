use super::{model::*, platform, store::*};
use rusqlite::{OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex, mpsc};
use std::time::Duration;

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PrintOutcome {
    Waiting,
    Submitting,
    Submitted,
    Accepted,
    Simulated,
    Failed,
    Unknown,
}

impl PrintOutcome {
    fn key(self) -> &'static str {
        match self {
            Self::Waiting => "waiting",
            Self::Submitting => "submitting",
            Self::Submitted => "submitted",
            Self::Accepted => "accepted",
            Self::Simulated => "simulated",
            Self::Failed => "failed",
            Self::Unknown => "unknown",
        }
    }

    pub(crate) fn is_pending(self) -> bool {
        matches!(self, Self::Waiting | Self::Submitting | Self::Submitted)
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SimulatedPrintFault {
    Rejected,
    Unknown,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintAttempt {
    pub id: String,
    pub job_id: String,
    pub device_id: String,
    pub document_type: DocumentType,
    pub artifact_sha256: String,
    pub parameters: PrintParameters,
    pub request_id: String,
    pub state: PrintOutcome,
    pub spool_id: Option<String>,
    pub error: Option<HardwareError>,
    pub reason: Option<String>,
    pub resolution: Option<String>,
    pub created_ms: u64,
    pub updated_ms: u64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct PrintJob {
    id: String,
    device_id: String,
    target_id: Option<String>,
    protocol: Protocol,
    simulated: bool,
    #[serde(default)]
    simulated_fault: Option<SimulatedPrintFault>,
    kind: DocumentType,
    parameters: PrintParameters,
    artifact_sha256: String,
    #[serde(default)]
    approved_pdf: bool,
}

impl PrintJob {
    fn new(
        device: &InstalledDevice,
        profile: &DeviceProfile,
        kind: DocumentType,
        params: PrintParameters,
        simulated_fault: Option<SimulatedPrintFault>,
    ) -> HardwareResult<Self> {
        if profile.class != DeviceClass::Printer
            || !device.enabled
            || !params.valid(kind)
            || (simulated_fault.is_some() && profile.transport != Transport::Simulated)
            || !matches!(
                (profile.protocol, params.format),
                (Protocol::Pdf, PrintFormat::Pdf) | (Protocol::Zpl, PrintFormat::Zpl)
            )
        {
            return Err(HardwareError::InvalidInput);
        }
        Ok(Self {
            id: new_id(),
            device_id: device.id.clone(),
            target_id: device.target_id.clone(),
            protocol: profile.protocol,
            simulated: profile.transport == Transport::Simulated,
            simulated_fault,
            kind,
            artifact_sha256: digest(&test_artifact(kind, &params)),
            approved_pdf: false,
            parameters: params,
        })
    }

    fn attempt(&self, request_id: String, reason: Option<String>) -> PrintAttempt {
        let now = timestamp_ms();
        PrintAttempt {
            id: new_id(),
            job_id: self.id.clone(),
            device_id: self.device_id.clone(),
            document_type: self.kind,
            artifact_sha256: self.artifact_sha256.clone(),
            parameters: self.parameters.clone(),
            request_id,
            state: PrintOutcome::Waiting,
            spool_id: None,
            error: None,
            reason,
            resolution: None,
            created_ms: now,
            updated_ms: now,
        }
    }
}

impl Store {
    fn prior_request(&self, request_id: &str) -> HardwareResult<Option<PrintAttempt>> {
        self.db
            .query_row(
                "SELECT payload FROM print_attempt WHERE request_id=?1",
                [request_id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(storage_error)?
            .map(|payload| deserialize(&payload))
            .transpose()
    }

    pub(crate) fn attempts(&self) -> HardwareResult<Vec<PrintAttempt>> {
        let mut query = self
            .db
            .prepare("SELECT payload FROM print_attempt ORDER BY created DESC, rowid DESC LIMIT 40")
            .map_err(storage_error)?;
        query
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(storage_error)?
            .map(|row| {
                row.map_err(storage_error)
                    .and_then(|data| deserialize(&data))
            })
            .collect()
    }

    pub(crate) fn enqueue(
        &mut self,
        request_id: String,
        kind: DocumentType,
        target: Option<String>,
        fault: Option<SimulatedPrintFault>,
    ) -> HardwareResult<PrintAttempt> {
        if !valid_id(&request_id) || target.as_ref().is_some_and(|id| !valid_id(id)) {
            return Err(HardwareError::InvalidInput);
        }
        if let Some(prior) = self.prior_request(&request_id)? {
            if self.read_job(&prior.job_id)?.simulated_fault != fault
                || prior.document_type != kind
                || target.as_ref().is_some_and(|id| *id != prior.device_id)
            {
                return Err(HardwareError::Conflict);
            }
            return Ok(prior);
        }
        let config = self.load()?;
        let route = config.routes.iter().find(|r| r.document_type == kind);
        let id = target
            .as_deref()
            .or_else(|| route.map(|r| r.device_id.as_str()))
            .or_else(|| {
                config
                    .defaults
                    .get(&DeviceClass::Printer)
                    .map(String::as_str)
            })
            .ok_or(HardwareError::NotFound)?;
        let (device, profile) = config.device(id)?;
        let params = match route.filter(|r| r.device_id == id) {
            Some(route) => route.parameters.clone(),
            None => {
                let mut params = PrintParameters::for_document(kind);
                if profile.protocol == Protocol::Zpl {
                    params.format = PrintFormat::Zpl;
                }
                params
            }
        };
        let job = PrintJob::new(device, profile, kind, params, fault)?;
        self.insert_attempt(&job, request_id, None, true)
    }

    pub(crate) fn reprint(
        &mut self,
        attempt_id: &str,
        request_id: String,
        reason: String,
    ) -> HardwareResult<PrintAttempt> {
        if !valid_id(attempt_id) || !valid_id(&request_id) || !valid_label(&reason, 160) {
            return Err(HardwareError::InvalidInput);
        }
        let previous = self.read_attempt(attempt_id)?;
        if self.read_job(&previous.job_id)?.approved_pdf {
            return Err(HardwareError::ReconciliationRequired);
        }
        if let Some(prior) = self.prior_request(&request_id)? {
            return if prior.job_id == previous.job_id && prior.reason.as_ref() == Some(&reason) {
                Ok(prior)
            } else {
                Err(HardwareError::Conflict)
            };
        }
        if previous.state.is_pending() {
            return Err(HardwareError::DeviceBusy);
        }
        // Reprints are based on the most recent attempt for the job. A stale UI
        // cannot bypass a newer pending or ambiguous dispatch.
        let latest: String = self
            .db
            .query_row(
                "SELECT id FROM print_attempt WHERE job_id=?1 ORDER BY rowid DESC LIMIT 1",
                [&previous.job_id],
                |row| row.get(0),
            )
            .map_err(storage_error)?;
        if latest != previous.id {
            return Err(HardwareError::Conflict);
        }
        if matches!(
            previous.state,
            PrintOutcome::Unknown | PrintOutcome::Submitted
        ) && previous.resolution.is_none()
        {
            return Err(HardwareError::ReconciliationRequired);
        }
        let job = self.read_job(&previous.job_id)?;
        self.insert_attempt(&job, request_id, Some(reason), false)
    }

    pub(crate) fn resolve(&mut self, id: &str, reason: String) -> HardwareResult<PrintAttempt> {
        if !valid_id(id) || !valid_label(&reason, 160) {
            return Err(HardwareError::InvalidInput);
        }
        let mut attempt = self.read_attempt(id)?;
        if !matches!(
            attempt.state,
            PrintOutcome::Unknown | PrintOutcome::Submitted
        ) || attempt.resolution.is_some()
        {
            return Err(HardwareError::Conflict);
        }
        attempt.resolution = Some(reason);
        self.update_attempt(&mut attempt)?;
        Ok(attempt)
    }

    pub(crate) fn spooler_reference(&self, id: &str) -> HardwareResult<(String, String)> {
        if !valid_id(id) {
            return Err(HardwareError::InvalidInput);
        }
        let attempt = self.read_attempt(id)?;
        if attempt.state != PrintOutcome::Unknown || attempt.resolution.is_some() {
            return Err(HardwareError::Conflict);
        }
        let job = self.read_job(&attempt.job_id)?;
        Ok((
            job.target_id.ok_or(HardwareError::Unsupported)?,
            attempt.spool_id.ok_or(HardwareError::NotFound)?,
        ))
    }

    pub(crate) fn confirm_spooler(
        &mut self,
        id: &str,
        spool_id: &str,
    ) -> HardwareResult<PrintAttempt> {
        let mut attempt = self.read_attempt(id)?;
        if attempt.state != PrintOutcome::Unknown
            || attempt.spool_id.as_deref() != Some(spool_id)
            || attempt.resolution.is_some()
        {
            return Err(HardwareError::Conflict);
        }
        attempt.state = PrintOutcome::Accepted;
        attempt.error = None;
        self.update_attempt(&mut attempt)?;
        Ok(attempt)
    }

    fn insert_attempt(
        &mut self,
        job: &PrintJob,
        request_id: String,
        reason: Option<String>,
        new: bool,
    ) -> HardwareResult<PrintAttempt> {
        let mut attempt = job.attempt(request_id, reason);
        if job.approved_pdf {
            attempt.state = PrintOutcome::Submitting;
        }
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(storage_error)?;
        let pending: u32 = tx
            .query_row(
                "SELECT count(*) FROM print_attempt WHERE state IN ('waiting','submitting','submitted')",
                [],
                |row| row.get(0),
            )
            .map_err(storage_error)?;
        if pending >= 20 {
            return Err(HardwareError::DeviceBusy);
        }
        if new {
            tx.execute(
                "INSERT INTO print_job (id, payload) VALUES (?1, ?2)",
                params![job.id, serialize(job)?],
            )
            .map_err(storage_error)?;
        }
        tx.execute(
            "INSERT INTO print_attempt (id, job_id, request_id, state, created, payload) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![attempt.id, attempt.job_id, attempt.request_id, attempt.state.key(), attempt.created_ms as i64, serialize(&attempt)?],
        ).map_err(storage_error)?;
        tx.commit().map_err(storage_error)?;
        Ok(attempt)
    }

    fn read_attempt(&self, id: &str) -> HardwareResult<PrintAttempt> {
        let text = self
            .db
            .query_row(
                "SELECT payload FROM print_attempt WHERE id=?1",
                [id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(storage_error)?
            .ok_or(HardwareError::NotFound)?;
        deserialize(&text)
    }

    fn read_job(&self, id: &str) -> HardwareResult<PrintJob> {
        let text: String = self
            .db
            .query_row("SELECT payload FROM print_job WHERE id=?1", [id], |row| {
                row.get(0)
            })
            .map_err(storage_error)?;
        deserialize(&text)
    }

    fn update_attempt(&mut self, attempt: &mut PrintAttempt) -> HardwareResult<()> {
        attempt.updated_ms = timestamp_ms();
        self.db
            .execute(
                "UPDATE print_attempt SET state=?2, payload=?3 WHERE id=?1",
                params![attempt.id, attempt.state.key(), serialize(attempt)?],
            )
            .map_err(storage_error)?;
        Ok(())
    }

    fn next_attempt(&mut self) -> HardwareResult<Option<(PrintJob, PrintAttempt)>> {
        let pending = self
            .db
            .query_row(
                "SELECT payload FROM print_attempt WHERE state='waiting' ORDER BY rowid LIMIT 1",
                [],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(storage_error)?;
        let Some(pending) = pending else {
            return Ok(None);
        };
        let mut attempt: PrintAttempt = deserialize(&pending)?;
        let job = self.read_job(&attempt.job_id)?;
        attempt.state = PrintOutcome::Submitting;
        self.update_attempt(&mut attempt)?;
        Ok(Some((job, attempt)))
    }

    pub(crate) fn recover_attempts(&mut self) -> HardwareResult<()> {
        let pending = {
            let mut query = self.db.prepare("SELECT payload FROM print_attempt WHERE state IN ('submitting','submitted','unknown')")
                .map_err(storage_error)?;
            query
                .query_map([], |row| row.get::<_, String>(0))
                .map_err(storage_error)?
                .collect::<Result<Vec<_>, _>>()
                .map_err(storage_error)?
        };
        for data in pending {
            let mut attempt: PrintAttempt = deserialize(&data)?;
            if attempt.resolution.is_some() {
                continue;
            }
            if matches!(
                attempt.state,
                PrintOutcome::Submitting | PrintOutcome::Submitted
            ) {
                attempt.state = PrintOutcome::Unknown;
                attempt.error = Some(HardwareError::SpoolUnknown);
                self.update_attempt(&mut attempt)?;
            }
        }
        Ok(())
    }
}

pub(crate) fn start_dispatch(store: Arc<Mutex<Store>>) -> mpsc::SyncSender<()> {
    let (wake, requests) = mpsc::sync_channel(1);
    std::thread::spawn(move || {
        loop {
            let work = store
                .lock()
                .map_err(storage_error)
                .and_then(|mut db| db.next_attempt());
            match work {
                Ok(Some((job, attempt))) => dispatch(&store, job, attempt),
                Ok(None) | Err(_) => {
                    if matches!(
                        requests.recv_timeout(Duration::from_millis(500)),
                        Err(mpsc::RecvTimeoutError::Disconnected)
                    ) {
                        break;
                    }
                }
            }
        }
    });
    wake
}

fn dispatch(store: &Mutex<Store>, job: PrintJob, attempt: PrintAttempt) {
    let output = test_artifact(job.kind, &job.parameters);
    let _ = dispatch_bytes(store, job, attempt, &output);
}

fn dispatch_bytes(
    store: &Mutex<Store>,
    job: PrintJob,
    mut attempt: PrintAttempt,
    output: &[u8],
) -> HardwareResult<PrintAttempt> {
    let authorized = store.lock().map_err(storage_error).and_then(|db| {
        let config = db.load()?;
        let (device, profile) = config.device(&job.device_id)?;
        if !device.enabled
            || device.target_id != job.target_id
            || profile.protocol != job.protocol
            || (profile.transport == Transport::Simulated) != job.simulated
        {
            return Err(HardwareError::TargetUnavailable);
        }
        Ok(())
    });
    let outcome = match authorized {
        Err(err) => Err(err),
        Ok(()) if digest(output) != job.artifact_sha256 => Err(HardwareError::Conflict),
        Ok(()) if job.simulated => match job.simulated_fault.filter(|_| attempt.reason.is_none()) {
            Some(SimulatedPrintFault::Rejected) => Err(HardwareError::SpoolRejected),
            Some(SimulatedPrintFault::Unknown) => Err(HardwareError::SpoolUnknown),
            None => Ok(PrintOutcome::Simulated),
        },
        Ok(()) => platform::submit(
            job.target_id.as_deref().unwrap_or_default(),
            &attempt.id.clone(),
            &job.parameters,
            output,
            |spool_id| {
                attempt.spool_id = Some(spool_id);
                attempt.state = PrintOutcome::Submitted;
                store
                    .lock()
                    .map_err(storage_error)?
                    .update_attempt(&mut attempt)
            },
        ),
    };
    (attempt.state, attempt.error) = match outcome {
        Ok(state) => (state, None),
        Err(HardwareError::SpoolUnknown) => {
            (PrintOutcome::Unknown, Some(HardwareError::SpoolUnknown))
        }
        Err(error) => (PrintOutcome::Failed, Some(error)),
    };
    store
        .lock()
        .map_err(storage_error)?
        .update_attempt(&mut attempt)?;
    Ok(attempt)
}

pub(crate) fn submit_approved_pdf(
    store: &Mutex<Store>,
    request_id: String,
    printer: &str,
    kind: DocumentType,
    parameters: PrintParameters,
    bytes: &[u8],
    expected_digest: &str,
) -> HardwareResult<PrintAttempt> {
    if !valid_id(&request_id)
        || !bytes.starts_with(b"%PDF-")
        || bytes.len() > 25 * 1024 * 1024
        || digest(bytes) != expected_digest
    {
        return Err(HardwareError::InvalidInput);
    }
    let (job, attempt) = {
        let mut db = store.lock().map_err(storage_error)?;
        if let Some(attempt) = db.prior_request(&request_id)? {
            let job = db.read_job(&attempt.job_id)?;
            if !job.approved_pdf
                || job.parameters != parameters
                || job.artifact_sha256 != expected_digest
                || job.kind != kind
            {
                return Err(HardwareError::Conflict);
            }
            return Ok(attempt);
        }
        let config = db.load()?;
        let route = config
            .routes
            .iter()
            .find(|route| route.document_type == kind)
            .ok_or(HardwareError::NotFound)?;
        let (device, profile) = config.device(&route.device_id)?;
        if device.name != printer
            || profile.protocol != Protocol::Pdf
            || profile.transport != Transport::OsQueue
            || route.parameters != parameters
        {
            return Err(HardwareError::TargetUnavailable);
        }
        let mut job = PrintJob::new(device, profile, kind, parameters, None)?;
        job.approved_pdf = true;
        job.artifact_sha256 = expected_digest.to_owned();
        let attempt = db.insert_attempt(&job, request_id, None, true)?;
        (job, attempt)
    };
    dispatch_bytes(store, job, attempt, bytes)
}

pub(crate) fn test_artifact(kind: DocumentType, params: &PrintParameters) -> Vec<u8> {
    if params.format == PrintFormat::Zpl {
        let dpi = u32::from(params.dpi.unwrap_or(203));
        let width = u32::from(params.width_mm) * dpi * 10 / 254;
        let height = u32::from(params.height_mm) * dpi * 10 / 254;
        return format!("^XA^PW{width}^LL{height}^FO24,24^A0N,28,28^FDTEST - UNGUELTIG^FS^FO24,70^BCN,48,N,N,N^FD0000000^FS^XZ").into_bytes();
    }
    let (width, height) = if params.landscape {
        (params.height_mm, params.width_mm)
    } else {
        (params.width_mm, params.height_mm)
    };
    let width = f64::from(width) * 72.0 / 25.4;
    let height = f64::from(height) * 72.0 / 25.4;
    let label = if kind.is_label() {
        "TESTETIKETT - UNGUELTIG"
    } else {
        "TESTDOKUMENT - UNGUELTIG"
    };
    let mut stream = format!(
        "0.5 w 10 10 {:.3} {:.3} re S\nBT /F1 9 Tf 14 {:.3} Td ({label}) Tj ET\n[2 2] 0 d 14 16 m 44 16 l S\n",
        width - 20.0,
        height - 20.0,
        height - 25.0,
    );
    for index in 0..22 {
        let x = 14.0 + f64::from(index) * 1.7;
        let bar = if index % 3 == 0 { 0.6 } else { 1.0 };
        stream.push_str(&format!("{x:.2} 30 {bar:.2} 22 re f\n"));
    }
    let objects = [
        "<< /Type /Catalog /Pages 2 0 R >>".to_owned(),
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_owned(),
        format!(
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {width:.4} {height:.4}] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>"
        ),
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_owned(),
        format!("<< /Length {} >>\nstream\n{stream}endstream", stream.len()),
    ];
    let mut pdf = String::from("%PDF-1.4\n");
    let mut offsets = Vec::new();
    for (index, object) in objects.iter().enumerate() {
        offsets.push(pdf.len());
        pdf.push_str(&format!("{} 0 obj\n{object}\nendobj\n", index + 1));
    }
    let xref = pdf.len();
    pdf.push_str("xref\n0 6\n0000000000 65535 f \n");
    for offset in offsets {
        pdf.push_str(&format!("{offset:010} 00000 n \n"));
    }
    pdf.push_str(&format!(
        "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n"
    ));
    pdf.into_bytes()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hardware::config::StationConfig;

    #[test]
    fn crash_after_job_id_does_not_dispatch_twice() {
        let root = std::env::temp_dir().join(format!("orbit-ap02-crash-{}", new_id()));
        let mut store = Store::open(&root).unwrap();
        let kind = DocumentType::ShippingLabel;
        let first = store
            .enqueue("request-one".into(), kind, None, None)
            .unwrap();
        let (job, mut started) = store.next_attempt().unwrap().unwrap();
        started.state = PrintOutcome::Submitted;
        started.spool_id = Some("17".into());
        store.update_attempt(&mut started).unwrap();
        drop(store);

        let mut store = Store::open(&root).unwrap();
        store.recover_attempts().unwrap();
        assert!(store.next_attempt().unwrap().is_none());
        let replay = store
            .enqueue("request-one".into(), kind, None, None)
            .unwrap();
        assert_eq!(replay.id, first.id);
        assert_eq!(replay.state, PrintOutcome::Unknown);
        assert_eq!(replay.spool_id.as_deref(), Some("17"));
        assert_eq!(
            store.reprint(&first.id, "reprint-once".into(), "Test replacement".into()),
            Err(HardwareError::ReconciliationRequired)
        );
        store
            .resolve(&first.id, "No test output observed".into())
            .unwrap();
        let reprint = store
            .reprint(&first.id, "reprint-once".into(), "Test replacement".into())
            .unwrap();
        assert_ne!(reprint.id, first.id);
        assert_eq!(reprint.job_id, job.id);
        assert_eq!(reprint.artifact_sha256, first.artifact_sha256);
        assert_eq!(
            store
                .reprint(&first.id, "reprint-once".into(), "Test replacement".into())
                .unwrap()
                .id,
            reprint.id
        );
        assert_eq!(store.attempts().unwrap().len(), 2);

        // A settings reset is unrelated to the print history.
        store.save(&StationConfig::new(), true).unwrap();
        assert_eq!(store.attempts().unwrap().len(), 2);
        drop(store);
        std::fs::remove_dir_all(&root).unwrap();
    }
}
