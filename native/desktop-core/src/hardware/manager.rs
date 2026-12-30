use super::{
    config::{ConfigChange, StationConfig},
    framing::{Framer, ScaleMonitor, normalize},
    model::*,
    platform,
    printing::{PrintAttempt, SimulatedPrintFault, start_dispatch},
    store::{Store, storage_error},
};
use serde::Serialize;
use std::collections::{BTreeMap, VecDeque};
use std::path::Path;
use std::sync::{
    Arc, Mutex, MutexGuard,
    atomic::{AtomicBool, Ordering},
    mpsc,
};
use std::time::Duration;

const EVENT_LIMIT: usize = 512;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareSnapshot {
    pub config: StationConfig,
    pub states: Vec<DeviceState>,
    pub events: Vec<HardwareEvent>,
    pub weights: BTreeMap<String, WeightReading>,
    pub cursor: u64,
    pub gap: bool,
    pub recovered_config: bool,
    pub attempts: Vec<PrintAttempt>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticSample {
    pub raw: String,
    pub framing: Option<FrameOptions>,
    pub at_ms: u64,
}

struct Runtime {
    states: BTreeMap<String, DeviceState>,
    installed: BTreeMap<String, InstalledDevice>,
    generation: u64,
    start_cursor: u64,
    events: VecDeque<HardwareEvent>,
    sequence: u64,
    weights: BTreeMap<String, WeightReading>,
    samples: BTreeMap<String, DiagnosticSample>,
    workers: BTreeMap<String, SerialWorker>,
    serial_targets: BTreeMap<String, String>,
    last_discovery_ms: u64,
    revision: u32,
}

impl Runtime {
    fn new() -> Self {
        // A random cursor epoch makes a recreated manager observable to old clients.
        let epoch = u64::from(u32::from_be_bytes(
            uuid::Uuid::new_v4().as_bytes()[..4].try_into().unwrap(),
        ));
        Self {
            states: BTreeMap::new(),
            installed: BTreeMap::new(),
            generation: 0,
            start_cursor: epoch << 20,
            events: VecDeque::new(),
            sequence: epoch << 20,
            weights: BTreeMap::new(),
            samples: BTreeMap::new(),
            workers: BTreeMap::new(),
            serial_targets: BTreeMap::new(),
            last_discovery_ms: 0,
            revision: 0,
        }
    }

    fn publish(&mut self, device_id: &str, generation: u64, observation: DeviceObservation) {
        if self
            .states
            .get(device_id)
            .is_none_or(|s| s.generation != generation)
        {
            return;
        }
        if let DeviceObservation::Weight(reading) = &observation {
            self.weights.insert(device_id.into(), reading.clone());
        }
        if let DeviceObservation::Error(error) = &observation
            && let Some(state) = self.states.get_mut(device_id)
        {
            state.error = Some(*error);
        }
        self.sequence += 1;
        if self.events.len() >= EVENT_LIMIT {
            self.events.pop_front();
        }
        self.events.push_back(HardwareEvent {
            sequence: self.sequence,
            device_id: device_id.into(),
            generation,
            at_ms: timestamp_ms(),
            observation,
        });
    }

    fn remember_sample(&mut self, device: &str, raw: &str, framing: Option<FrameOptions>) {
        let escaped: String = raw
            .chars()
            .take(96)
            .flat_map(|ch| {
                if ch.is_control() {
                    ch.escape_default().to_string()
                } else {
                    ch.to_string()
                }
                .chars()
                .collect::<Vec<_>>()
            })
            .collect();
        self.samples.insert(
            device.into(),
            DiagnosticSample {
                raw: escaped,
                framing,
                at_ms: timestamp_ms(),
            },
        );
    }

    fn state(
        &mut self,
        device: &str,
        generation: u64,
        connection: Connection,
        error: Option<HardwareError>,
    ) {
        if let Some(state) = self
            .states
            .get_mut(device)
            .filter(|s| s.generation == generation)
        {
            state.connection = connection;
            state.error = error;
            if !matches!(connection, Connection::Connected | Connection::Ready) {
                self.weights.remove(device);
                self.samples.remove(device);
            }
        }
    }
}

struct SerialWorker {
    stop: Arc<AtomicBool>,
    target: String,
    device: InstalledDevice,
    profile: DeviceProfile,
}

impl Drop for SerialWorker {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
    }
}

pub struct DeviceManager {
    store: Arc<Mutex<Store>>,
    runtime: Arc<Mutex<Runtime>>,
    jobs: mpsc::SyncSender<()>,
    recovered_config: bool,
}

impl DeviceManager {
    pub fn open(root: &Path) -> HardwareResult<Self> {
        let mut store = Store::open(root)?;
        let recovered_config = store.load().is_err();
        if recovered_config {
            let mut backup = store.backup().unwrap_or_else(|_| StationConfig::new());
            // A recovered binding requires local confirmation before issuing I/O.
            for device in &mut backup.devices {
                if device.target_id.is_some() {
                    device.enabled = false;
                    backup.defaults.retain(|_, id| *id != device.id);
                    backup.routes.retain(|route| route.device_id != device.id);
                }
            }
            backup.revision = backup
                .revision
                .checked_add(1)
                .ok_or(HardwareError::Conflict)?;
            store.save(&backup, false)?;
        }
        store.recover_attempts()?;
        let store = Arc::new(Mutex::new(store));
        let jobs = start_dispatch(Arc::clone(&store));
        Ok(Self {
            store,
            runtime: Arc::new(Mutex::new(Runtime::new())),
            jobs,
            recovered_config,
        })
    }

    fn store(&self) -> HardwareResult<MutexGuard<'_, Store>> {
        self.store.lock().map_err(storage_error)
    }

    fn runtime(&self) -> HardwareResult<MutexGuard<'_, Runtime>> {
        self.runtime.lock().map_err(storage_error)
    }

    pub fn discover(&self) -> HardwareResult<Vec<DeviceCandidate>> {
        let list = platform::discover()?;
        Ok(list.into_iter().map(|target| target.candidate).collect())
    }

    pub fn configure(&self, revision: u32, change: ConfigChange) -> HardwareResult<StationConfig> {
        let mut store = self.store()?;
        let before = store.load()?;
        if before.revision != revision {
            return Err(HardwareError::Conflict);
        }

        let mut config = match change {
            ConfigChange::Reset => StationConfig::new(),
            ConfigChange::Restore => store.backup()?,
            change => {
                let mut next = before.clone();
                next.apply(change)?;
                next
            }
        };
        config.station_id.clone_from(&before.station_id);
        config.revision = revision.checked_add(1).ok_or(HardwareError::Conflict)?;
        config.verify()?;
        let new_bindings: Vec<_> = config
            .devices
            .iter()
            .filter(|d| {
                d.enabled
                    && d.target_id.is_some()
                    && !before
                        .devices
                        .iter()
                        .any(|old| old.id == d.id && old.enabled && old.target_id == d.target_id)
            })
            .collect();
        if !new_bindings.is_empty() {
            let targets = platform::discover()?;
            for device in new_bindings {
                let profile = config.profile(device).ok_or(HardwareError::InvalidInput)?;
                if !targets.iter().any(|target| {
                    Some(&target.candidate.id) == device.target_id.as_ref()
                        && profile.transport == target.candidate.transport
                }) {
                    return Err(HardwareError::TargetUnavailable);
                }
            }
        }
        store.save(&config, true)?;
        drop(store);
        self.sync_devices(&config, true)?;
        Ok(config)
    }

    pub fn snapshot(&self, after: Option<u64>) -> HardwareResult<HardwareSnapshot> {
        let (config, attempts) = {
            let store = self.store()?;
            (store.load()?, store.attempts()?)
        };
        self.sync_devices(&config, false)?;
        let runtime = self.runtime()?;
        let mut states: Vec<_> = runtime.states.values().cloned().collect();
        for state in &mut states {
            if state.class == DeviceClass::Printer
                && attempts.iter().any(|attempt| {
                    attempt.device_id == state.device_id && attempt.state.is_pending()
                })
            {
                state.connection = Connection::Busy;
            }
        }
        let gap = after.is_some_and(|cursor| {
            cursor < runtime.start_cursor
                || cursor > runtime.sequence
                || runtime
                    .events
                    .front()
                    .is_some_and(|event| cursor.saturating_add(1) < event.sequence)
        });
        let events = after
            .filter(|_| !gap)
            .map(|cursor| {
                runtime
                    .events
                    .iter()
                    .filter(|event| event.sequence > cursor)
                    .cloned()
                    .collect()
            })
            .unwrap_or_default();
        let mut weights = runtime.weights.clone();
        let now = timestamp_ms();
        for (id, reading) in &mut weights {
            if config
                .device(id)
                .ok()
                .and_then(|(_, profile)| profile.scale.as_ref())
                .is_some_and(|options| {
                    now.saturating_sub(reading.at_ms) >= options.stale_after_ms.into()
                })
            {
                reading.status = WeightStatus::Stale;
            }
        }
        Ok(HardwareSnapshot {
            config,
            states,
            events,
            weights,
            cursor: runtime.sequence,
            gap,
            recovered_config: self.recovered_config,
            attempts,
        })
    }

    pub fn wedge(
        &self,
        device_id: &str,
        input: &str,
        observation_id: String,
    ) -> HardwareResult<ScanEvent> {
        if !valid_id(&observation_id) || input.len() > MAX_FRAME {
            return Err(HardwareError::InvalidInput);
        }
        let config = self.store()?.load()?;
        let (device, profile) = config.device(device_id)?;
        if !device.enabled || profile.transport != Transport::KeyboardWedge {
            return Err(HardwareError::InvalidInput);
        }
        self.sync_devices(&config, false)?;
        let mut runtime = self.runtime()?;
        let generation = runtime
            .states
            .get(device_id)
            .ok_or(HardwareError::NotFound)?
            .generation;
        let framing = profile.frame.as_ref().ok_or(HardwareError::InvalidInput)?;
        let code = normalize(input, framing)?;
        for event in &runtime.events {
            if let DeviceObservation::Scan(scan) = &event.observation
                && scan.id == observation_id
            {
                return if scan.code == code
                    && event.device_id == device_id
                    && event.generation == generation
                {
                    Ok(scan.clone())
                } else {
                    Err(HardwareError::Conflict)
                };
            }
        }
        let scan = ScanEvent {
            id: observation_id,
            code,
        };
        runtime.remember_sample(device_id, input, Some(framing.clone()));
        runtime.publish(device_id, generation, DeviceObservation::Scan(scan.clone()));
        Ok(scan)
    }

    pub fn sample(&self, device_id: &str) -> HardwareResult<Option<DiagnosticSample>> {
        self.store()?.load()?.device(device_id)?;
        Ok(self.runtime()?.samples.get(device_id).cloned())
    }

    pub fn simulate(
        &self,
        device_id: &str,
        input: Option<&str>,
        fault: bool,
    ) -> HardwareResult<()> {
        let config = self.store()?.load()?;
        let (device, profile) = config.device(device_id)?;
        if !device.enabled || profile.transport != Transport::Simulated {
            return Err(HardwareError::InvalidInput);
        }
        self.sync_devices(&config, false)?;
        let mut runtime = self.runtime()?;
        let generation = runtime
            .states
            .get(device_id)
            .ok_or(HardwareError::NotFound)?
            .generation;
        if fault {
            runtime.state(
                device_id,
                generation,
                Connection::Error,
                Some(HardwareError::ConnectionLost),
            );
            runtime.publish(
                device_id,
                generation,
                DeviceObservation::Error(HardwareError::ConnectionLost),
            );
            return Ok(());
        }
        runtime.state(device_id, generation, Connection::Ready, None);
        if let Some(input) = input {
            if input.len() > MAX_FRAME {
                return Err(HardwareError::InvalidInput);
            }
            let frame = profile.frame.clone();
            let observation = observe(
                profile,
                input,
                profile.scale.clone().map(ScaleMonitor::new).as_mut(),
            )
            .inspect_err(|&error| {
                runtime.publish(device_id, generation, DeviceObservation::Error(error));
            })?;
            runtime.remember_sample(device_id, input, frame);
            runtime.publish(device_id, generation, observation);
        }
        Ok(())
    }

    pub fn reconnect(&self, device_id: &str) -> HardwareResult<()> {
        let config = self.store()?.load()?;
        let (device, profile) = config.device(device_id)?;
        if !device.enabled {
            return Err(HardwareError::InvalidInput);
        }
        if profile.transport == Transport::Simulated {
            return self.simulate(device_id, None, false);
        }
        if profile.transport != Transport::Serial {
            return Err(HardwareError::Unsupported);
        }
        {
            let mut runtime = self.runtime()?;
            runtime.workers.remove(device_id);
            runtime.states.remove(device_id);
        }
        self.sync_devices(&config, true)
    }

    pub fn submit_approved_pdf(
        &self,
        request_id: String,
        printer: &str,
        kind: DocumentType,
        parameters: PrintParameters,
        bytes: &[u8],
        digest: &str,
    ) -> HardwareResult<PrintAttempt> {
        super::printing::submit_approved_pdf(
            &self.store,
            request_id,
            printer,
            kind,
            parameters,
            bytes,
            digest,
        )
    }

    pub fn test_print(
        &self,
        request_id: String,
        kind: DocumentType,
        device_id: Option<String>,
        fault: Option<SimulatedPrintFault>,
    ) -> HardwareResult<PrintAttempt> {
        let attempt = self.store()?.enqueue(request_id, kind, device_id, fault)?;
        let _ = self.jobs.try_send(());
        Ok(attempt)
    }

    pub fn reprint(
        &self,
        attempt_id: &str,
        request_id: String,
        reason: String,
    ) -> HardwareResult<PrintAttempt> {
        let attempt = self.store()?.reprint(attempt_id, request_id, reason)?;
        let _ = self.jobs.try_send(());
        Ok(attempt)
    }

    pub fn resolve_print(&self, attempt_id: &str, reason: String) -> HardwareResult<PrintAttempt> {
        self.store()?.resolve(attempt_id, reason)
    }

    pub fn has_pending_print(&self) -> HardwareResult<bool> {
        self.store()?.db.query_row(
            "SELECT EXISTS(SELECT 1 FROM print_attempt WHERE state IN ('waiting', 'submitting', 'submitted', 'unknown'))",
            [],
            |row| row.get(0),
        ).map_err(super::store::storage_error)
    }

    pub fn reconcile_print(&self, attempt_id: &str) -> HardwareResult<PrintAttempt> {
        let (target, spool_id) = self.store()?.spooler_reference(attempt_id)?;
        if !platform::seen_by_queue(&target, attempt_id, &spool_id)? {
            return Err(HardwareError::ReconciliationRequired);
        }
        self.store()?.confirm_spooler(attempt_id, &spool_id)
    }

    pub fn diagnostic_report(&self) -> HardwareResult<serde_json::Value> {
        let snapshot = self.snapshot(None)?;
        let devices: Vec<_> = snapshot.states.iter().filter_map(|s| {
            let (_, profile) = snapshot.config.device(&s.device_id).ok()?;
            Some(serde_json::json!({
                "class": s.class, "transport": profile.transport, "profileVersion": profile.version,
                "simulated": s.simulated, "connection": s.connection, "error": s.error
            }))
        }).collect();
        let candidates = self.discover().unwrap_or_default();
        Ok(serde_json::json!({
            "schemaVersion": 1, "runtime": std::env::consts::OS, "architecture": std::env::consts::ARCH,
            "version": env!("CARGO_PKG_VERSION"), "devices": devices,
            "interfaces": {
                "serial": candidates.iter().filter(|c| c.transport == Transport::Serial).count(),
                "printer": candidates.iter().filter(|c| c.transport == Transport::OsQueue).count(),
            }
        }))
    }

    fn sync_devices(&self, config: &StationConfig, force: bool) -> HardwareResult<()> {
        let now = timestamp_ms();
        let discover = {
            let mut runtime = self.runtime()?;
            if !force && now.saturating_sub(runtime.last_discovery_ms) < 1000 {
                false
            } else {
                runtime.last_discovery_ms = now;
                true
            }
        };
        let discovered = discover.then(|| {
            platform::serial_targets()
                .into_iter()
                .map(|target| (target.candidate.id, target.locator))
                .collect::<BTreeMap<_, _>>()
        });
        let mut runtime = self.runtime()?;
        if config.revision < runtime.revision {
            return Ok(());
        }
        let previous_targets =
            discovered.map(|targets| std::mem::replace(&mut runtime.serial_targets, targets));
        runtime.revision = config.revision;
        runtime
            .workers
            .retain(|id, _| config.devices.iter().any(|device| device.id == *id));
        runtime
            .states
            .retain(|id, _| config.devices.iter().any(|device| device.id == *id));
        runtime.samples.retain(|id, _| {
            config
                .devices
                .iter()
                .any(|device| device.id == *id && device.enabled)
        });
        runtime.weights.retain(|id, _| {
            config
                .devices
                .iter()
                .any(|device| device.id == *id && device.enabled)
        });
        runtime
            .installed
            .retain(|id, _| config.devices.iter().any(|device| device.id == *id));
        for device in &config.devices {
            let Some(profile) = config.profile(device) else {
                continue;
            };
            let changed = runtime.installed.get(&device.id) != Some(device);
            if changed {
                runtime.installed.insert(device.id.clone(), device.clone());
                runtime.weights.remove(&device.id);
                runtime.samples.remove(&device.id);
            }
            let connection = if !profile.transport.implemented() {
                Connection::Unsupported
            } else if device.enabled {
                Connection::Ready
            } else {
                Connection::NotConfigured
            };
            if !device.enabled || profile.transport != Transport::Serial {
                runtime.workers.remove(&device.id);
                if changed || !runtime.states.contains_key(&device.id) {
                    runtime.generation += 1;
                    let generation = runtime.generation;
                    runtime.states.insert(
                        device.id.clone(),
                        DeviceState {
                            device_id: device.id.clone(),
                            class: profile.class,
                            simulated: profile.transport == Transport::Simulated,
                            generation,
                            connection,
                            error: None,
                        },
                    );
                }
                continue;
            }

            let locator = device
                .target_id
                .as_ref()
                .and_then(|id| runtime.serial_targets.get(id))
                .cloned();
            let current = runtime.workers.get(&device.id);
            let reappeared = device.target_id.as_ref().is_some_and(|id| {
                previous_targets
                    .as_ref()
                    .is_some_and(|previous| !previous.contains_key(id))
                    && locator.is_some()
            });
            if current.is_some_and(|worker| {
                worker.device == *device
                    && worker.profile == *profile
                    && locator.as_ref() == Some(&worker.target)
                    && !reappeared
            }) {
                continue;
            }
            if !changed
                && current.is_none()
                && locator.is_none()
                && runtime.states.contains_key(&device.id)
            {
                continue;
            }
            runtime.workers.remove(&device.id);
            runtime.generation += 1;
            let generation = runtime.generation;
            runtime.weights.remove(&device.id);
            runtime.samples.remove(&device.id);
            runtime.states.insert(
                device.id.clone(),
                DeviceState {
                    device_id: device.id.clone(),
                    class: profile.class,
                    simulated: false,
                    generation,
                    connection: if locator.is_some() {
                        Connection::Busy
                    } else {
                        Connection::Disconnected
                    },
                    error: locator
                        .is_none()
                        .then_some(HardwareError::TargetUnavailable),
                },
            );
            if let Some(target) = locator {
                let stop = Arc::new(AtomicBool::new(false));
                let worker = SerialWorker {
                    stop: Arc::clone(&stop),
                    target,
                    device: device.clone(),
                    profile: profile.clone(),
                };
                start_serial(Arc::downgrade(&self.runtime), &worker, generation);
                runtime.workers.insert(device.id.clone(), worker);
            }
        }
        Ok(())
    }
}

fn observe(
    profile: &DeviceProfile,
    value: &str,
    scale: Option<&mut ScaleMonitor>,
) -> HardwareResult<DeviceObservation> {
    match profile.class {
        DeviceClass::Scanner => {
            let options = profile.frame.as_ref().ok_or(HardwareError::InvalidInput)?;
            let code = if profile.transport == Transport::Simulated {
                normalize(value, options)?
            } else {
                value.to_owned()
            };
            Ok(DeviceObservation::Scan(ScanEvent { id: new_id(), code }))
        }
        DeviceClass::Scale => Ok(DeviceObservation::Weight(
            scale
                .ok_or(HardwareError::InvalidInput)?
                .read(value, timestamp_ms()),
        )),
        DeviceClass::Printer => Err(HardwareError::Unsupported),
    }
}

fn start_serial(runtime: std::sync::Weak<Mutex<Runtime>>, worker: &SerialWorker, generation: u64) {
    #[cfg(any(windows, target_os = "macos"))]
    {
        let device = worker.device.id.clone();
        let target = worker.target.clone();
        let profile = worker.profile.clone();
        let stop = Arc::clone(&worker.stop);
        std::thread::spawn(move || {
            for delay in [0, 250, 500, 1000] {
                std::thread::sleep(Duration::from_millis(delay));
                if stop.load(Ordering::Acquire) {
                    return;
                }
                if let Err(error) =
                    serial_session(&runtime, &stop, &device, generation, &target, &profile)
                {
                    if stop.load(Ordering::Acquire) {
                        return;
                    }
                    if let Some(runtime) = runtime.upgrade()
                        && let Ok(mut runtime) = runtime.lock()
                    {
                        runtime.state(&device, generation, Connection::Disconnected, Some(error));
                        runtime.publish(&device, generation, DeviceObservation::Error(error));
                    }
                } else {
                    return;
                }
            }
        });
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    let _ = (runtime, worker, generation);
}

#[cfg(any(windows, target_os = "macos"))]
fn serial_session(
    runtime: &std::sync::Weak<Mutex<Runtime>>,
    stop: &AtomicBool,
    device: &str,
    generation: u64,
    target: &str,
    profile: &DeviceProfile,
) -> HardwareResult<()> {
    use serialport::{DataBits, FlowControl, StopBits};
    let frame = profile.frame.clone().ok_or(HardwareError::InvalidInput)?;
    let serial = profile.serial.as_ref().ok_or(HardwareError::InvalidInput)?;
    let bits = match serial.data_bits {
        5 => DataBits::Five,
        6 => DataBits::Six,
        7 => DataBits::Seven,
        _ => DataBits::Eight,
    };
    let parity = match serial.parity {
        Parity::None => serialport::Parity::None,
        Parity::Even => serialport::Parity::Even,
        Parity::Odd => serialport::Parity::Odd,
    };
    let handshake = match serial.handshake {
        Handshake::None => FlowControl::None,
        Handshake::Hardware => FlowControl::Hardware,
        Handshake::Software => FlowControl::Software,
    };
    let mut port = serialport::new(target, serial.baud_rate)
        .data_bits(bits)
        .parity(parity)
        .flow_control(handshake)
        .stop_bits(if serial.stop_bits == 2 {
            StopBits::Two
        } else {
            StopBits::One
        })
        .timeout(Duration::from_millis(100))
        .open()
        .map_err(|_| HardwareError::TargetUnavailable)?;
    let mut framer = Framer::new(frame.clone());
    let mut scale = profile.scale.clone().map(ScaleMonitor::new);
    let mut buffer = [0; 256];
    let mut last_poll = 0u64;

    if let Some(runtime) = runtime.upgrade() {
        runtime.lock().map_err(storage_error)?.state(
            device,
            generation,
            Connection::Connected,
            None,
        );
    }
    while !stop.load(Ordering::Acquire) {
        let now = timestamp_ms();
        if profile.protocol == Protocol::WeightQueryW
            && profile.scale.as_ref().is_some_and(|options| {
                now.saturating_sub(last_poll) >= options.poll_interval_ms.into()
            })
        {
            port.write_all(b"W\r\n")
                .map_err(|_| HardwareError::ConnectionLost)?;
            last_poll = now;
        }
        let read = port.read(&mut buffer);
        let now = timestamp_ms();
        let Some(runtime) = runtime.upgrade() else {
            return Ok(());
        };
        let mut runtime = runtime.lock().map_err(storage_error)?;
        if stop.load(Ordering::Acquire) {
            return Ok(());
        }
        match read {
            Ok(0) => return Err(HardwareError::ConnectionLost),
            Ok(count) => {
                for result in framer.push(&buffer[..count], now) {
                    let result = result.and_then(|observation| {
                        runtime.remember_sample(device, &observation.raw, Some(frame.clone()));
                        observe(profile, &observation.payload, scale.as_mut())
                    });
                    runtime.publish(
                        device,
                        generation,
                        result.unwrap_or_else(DeviceObservation::Error),
                    );
                }
            }
            Err(error)
                if matches!(
                    error.kind(),
                    std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock
                ) =>
            {
                if framer.expire(now) {
                    runtime.publish(
                        device,
                        generation,
                        DeviceObservation::Error(HardwareError::FrameTimeout),
                    );
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => return Err(HardwareError::ConnectionLost),
        }
        if let Some(reading) = scale.as_mut().and_then(|scale| scale.stale(now)) {
            runtime.publish(device, generation, DeviceObservation::Weight(reading));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profile_bindings_restart_without_replaying_scan_events() {
        let root = std::env::temp_dir().join(format!("orbit-ap02-config-{}", new_id()));
        let manager = DeviceManager::open(&root).unwrap();
        let initial = manager.snapshot(None).unwrap();
        let config = manager
            .configure(
                initial.config.revision,
                ConfigChange::Device {
                    device: InstalledDevice {
                        id: "wedge-test".into(),
                        name: "Wedge Test".into(),
                        profile_id: "builtin-wedge".into(),
                        profile_version: 1,
                        target_id: None,
                        enabled: true,
                    },
                },
            )
            .unwrap();
        manager.simulate("demo-scale", None, true).unwrap();
        let cursor = manager.snapshot(None).unwrap().cursor;
        let a = manager
            .wedge("wedge-test", "000012345\u{001d}21a", "scan-a".into())
            .unwrap();
        let replay = manager
            .wedge("wedge-test", &a.code, "scan-a".into())
            .unwrap();
        let b = manager
            .wedge("wedge-test", &a.code, "scan-b".into())
            .unwrap();
        assert_eq!(a.id, replay.id);
        assert_ne!(a.id, b.id);
        let updates = manager.snapshot(Some(cursor)).unwrap();
        assert_eq!(updates.events.len(), 2);
        assert_eq!(
            updates
                .states
                .iter()
                .find(|state| state.device_id == "demo-scale")
                .unwrap()
                .connection,
            Connection::Error
        );
        assert!(matches!(
            manager.configure(1, ConfigChange::Reset),
            Err(HardwareError::Conflict)
        ));

        drop(manager);
        let reopened = (0..20)
            .find_map(|_| {
                let result = DeviceManager::open(&root).ok();
                if result.is_none() {
                    std::thread::sleep(Duration::from_millis(25));
                }
                result
            })
            .expect("previous instance releases the test journal");
        let restored = reopened.snapshot(None).unwrap();
        assert_eq!(restored.config, config);
        assert!(restored.events.is_empty());
        drop(reopened);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_serial_session_reads_real_pty_frames() {
        use std::io::Write;
        let (mut master, slave) = serialport::TTYPort::pair().unwrap();
        let path = serialport::SerialPort::name(&slave).unwrap();
        serialport::SerialPort::clear(&slave, serialport::ClearBuffer::All).unwrap();
        drop(slave);
        let runtime = Arc::new(Mutex::new(Runtime::new()));
        runtime.lock().unwrap().states.insert(
            "pty-scanner".into(),
            DeviceState {
                device_id: "pty-scanner".into(),
                class: DeviceClass::Scanner,
                simulated: false,
                connection: Connection::Ready,
                generation: 1,
                error: None,
            },
        );
        let mut profile = super::super::config::built_in_profiles()
            .into_iter()
            .find(|profile| profile.id == "builtin-serial-scanner")
            .unwrap();
        // On macOS a pseudo terminal has no configurable baud rate.
        profile.serial.as_mut().unwrap().baud_rate = 0;
        let worker = SerialWorker {
            stop: Arc::new(AtomicBool::new(false)),
            target: path,
            device: InstalledDevice {
                id: "pty-scanner".into(),
                name: "PTY".into(),
                profile_id: profile.id.clone(),
                profile_version: 1,
                target_id: None,
                enabled: true,
            },
            profile,
        };
        start_serial(Arc::downgrade(&runtime), &worker, 1);
        for _ in 0..80 {
            if runtime.lock().unwrap().states["pty-scanner"].connection == Connection::Connected {
                break;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        assert_eq!(
            runtime.lock().unwrap().states["pty-scanner"].connection,
            Connection::Connected
        );
        master.write_all(b"00000042\x1d21AB\r00000042\r").unwrap();
        for _ in 0..80 {
            if runtime.lock().unwrap().events.len() >= 2 {
                break;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        let guard = runtime.lock().unwrap();
        assert_eq!(guard.events.len(), 2);
        assert!(
            matches!(&guard.events[0].observation, DeviceObservation::Scan(event) if event.code == "00000042\u{1d}21AB")
        );
        assert!(
            matches!(&guard.events[1].observation, DeviceObservation::Scan(event) if event.code == "00000042")
        );
    }
}
