use orbit_desktop_core::hardware::{
    ConfigChange, DeviceManager, DocumentType, HardwareError, HardwareResult, SimulatedPrintFault,
};
use serde::Deserialize;
use serde_json::Value;
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicUsize, Ordering},
};
use tauri::{Manager, Runtime, State};

#[derive(Clone)]
pub(crate) struct HardwareState {
    manager: Arc<Mutex<Option<Arc<DeviceManager>>>>,
    operations: Arc<AtomicUsize>,
}

impl HardwareState {
    pub(crate) fn manager(&self) -> Option<Arc<DeviceManager>> {
        self.manager.lock().ok()?.clone()
    }
    pub(crate) fn activate(&self, path: &std::path::Path) -> HardwareResult<()> {
        let mut manager = self.manager.lock().map_err(|_| HardwareError::DeviceBusy)?;
        if manager.is_none() {
            *manager = Some(Arc::new(DeviceManager::open(path)?));
        }
        Ok(())
    }

    pub(crate) fn deactivate(&self) -> HardwareResult<()> {
        let mut manager = self.manager.lock().map_err(|_| HardwareError::DeviceBusy)?;
        if self.operations.load(Ordering::Acquire) != 0
            || manager
                .as_ref()
                .is_some_and(|active| Arc::strong_count(active) != 1)
        {
            return Err(HardwareError::DeviceBusy);
        }
        if let Some(active) = manager.as_ref() {
            if active.has_pending_print()? {
                return Err(HardwareError::DeviceBusy);
            }
        }
        *manager = None;
        Ok(())
    }
}

#[derive(Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum Request {
    Snapshot {
        after: Option<u64>,
    },
    Discover,
    Configure {
        revision: u32,
        change: ConfigChange,
    },
    Wedge {
        device_id: String,
        input: String,
        observation_id: String,
    },
    Sample {
        device_id: String,
    },
    Simulate {
        device_id: String,
        input: Option<String>,
        fault: bool,
    },
    Reconnect {
        device_id: String,
    },
    TestPrint {
        request_id: String,
        document_type: DocumentType,
        device_id: Option<String>,
        fault: Option<SimulatedPrintFault>,
    },
    Reprint {
        attempt_id: String,
        request_id: String,
        reason: String,
    },
    Resolve {
        attempt_id: String,
        reason: String,
    },
    Reconcile {
        attempt_id: String,
    },
    Report,
}

impl Request {
    fn execute(self, manager: &DeviceManager) -> HardwareResult<Value> {
        let reply = match self {
            Self::Snapshot { after } => serde_json::to_value(manager.snapshot(after)?),
            Self::Discover => serde_json::to_value(manager.discover()?),
            Self::Configure { revision, change } => {
                serde_json::to_value(manager.configure(revision, change)?)
            }
            Self::Wedge {
                device_id,
                input,
                observation_id,
            } => serde_json::to_value(manager.wedge(&device_id, &input, observation_id)?),
            Self::Sample { device_id } => serde_json::to_value(manager.sample(&device_id)?),
            Self::Simulate {
                device_id,
                input,
                fault,
            } => {
                if cfg!(feature = "distribution") && fault {
                    return Err(HardwareError::InvalidInput);
                }
                manager.simulate(&device_id, input.as_deref(), fault)?;
                return Ok(Value::Null);
            }
            Self::Reconnect { device_id } => {
                manager.reconnect(&device_id)?;
                return Ok(Value::Null);
            }
            Self::TestPrint {
                request_id,
                document_type,
                device_id,
                fault,
            } => {
                if cfg!(feature = "distribution") && fault.is_some() {
                    return Err(HardwareError::InvalidInput);
                }
                serde_json::to_value(manager.test_print(
                    request_id,
                    document_type,
                    device_id,
                    fault,
                )?)
            }
            Self::Reprint {
                attempt_id,
                request_id,
                reason,
            } => serde_json::to_value(manager.reprint(&attempt_id, request_id, reason)?),
            Self::Resolve { attempt_id, reason } => {
                serde_json::to_value(manager.resolve_print(&attempt_id, reason)?)
            }
            Self::Reconcile { attempt_id } => {
                serde_json::to_value(manager.reconcile_print(&attempt_id)?)
            }
            Self::Report => return manager.diagnostic_report(),
        };
        reply.map_err(|_| HardwareError::StorageUnavailable)
    }
}

struct Operation(Arc<AtomicUsize>);
impl Drop for Operation {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Release);
    }
}

#[tauri::command]
pub(crate) async fn hardware_request<R: Runtime>(
    window: tauri::WebviewWindow<R>,
    state: State<'_, HardwareState>,
    request: Value,
) -> HardwareResult<Value> {
    if window.label() != "main" {
        return Err(HardwareError::InvalidInput);
    }
    let manager = state.manager().ok_or(HardwareError::StorageUnavailable)?;
    let operations = Arc::clone(&state.operations);
    operations
        .fetch_update(Ordering::AcqRel, Ordering::Acquire, |count| {
            (count < 4).then_some(count + 1)
        })
        .map_err(|_| HardwareError::DeviceBusy)?;
    let operation = Operation(operations);
    tauri::async_runtime::spawn_blocking(move || {
        let _operation = operation;
        let size = serde_json::to_vec(&request)
            .map_err(|_| HardwareError::InvalidInput)?
            .len();
        if size > 64 * 1024 {
            return Err(HardwareError::InvalidInput);
        }
        let request: Request =
            serde_json::from_value(request).map_err(|_| HardwareError::InvalidInput)?;
        request.execute(&manager)
    })
    .await
    .map_err(|_| HardwareError::StorageUnavailable)?
}

pub(crate) fn install<R: Runtime>(app: &tauri::App<R>) {
    #[cfg(feature = "ipc-smoke")]
    let path = Some(
        std::env::temp_dir().join(format!("orbit-packtisch-ipc-smoke-{}", std::process::id())),
    );
    #[cfg(all(not(feature = "ipc-smoke"), not(feature = "distribution")))]
    let path = app.path().app_local_data_dir().ok().map(|directory| {
        directory.join(if tauri::is_dev() {
            "devices-dev"
        } else {
            "devices"
        })
    });
    #[cfg(feature = "distribution")]
    let path: Option<std::path::PathBuf> = None;
    let manager = path
        .and_then(|path| DeviceManager::open(&path).ok())
        .map(Arc::new);
    app.manage(HardwareState {
        manager: Arc::new(Mutex::new(manager)),
        operations: Arc::new(AtomicUsize::new(0)),
    });
}
