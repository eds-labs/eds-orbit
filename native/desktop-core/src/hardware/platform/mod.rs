use super::{model::*, printing::PrintOutcome};
#[cfg(any(windows, target_os = "macos"))]
use std::collections::BTreeMap;

#[cfg(target_os = "macos")]
mod macos;
#[cfg(windows)]
mod windows;

#[derive(Clone, Debug)]
pub(crate) struct Target {
    pub candidate: DeviceCandidate,
    pub locator: String,
}

fn lookup_id(scope: &str, value: &str) -> String {
    format!("{scope}-{}", &digest(value.as_bytes())[..32])
}

pub(crate) fn discover() -> HardwareResult<Vec<Target>> {
    let mut list = serial_targets();
    list.extend(queues().unwrap_or_default().into_iter().map(|name| Target {
        candidate: DeviceCandidate {
            id: lookup_id("queue", &name),
            transport: Transport::OsQueue,
            name: name.clone(),
        },
        locator: name,
    }));
    Ok(list)
}

pub(crate) fn serial_targets() -> Vec<Target> {
    #[cfg(any(windows, target_os = "macos"))]
    {
        use serialport::SerialPortType::UsbPort;
        let ports = serialport::available_ports().unwrap_or_default();
        let mut unique = BTreeMap::<String, Vec<Target>>::new();
        for port in ports.into_iter().take(256) {
            if cfg!(target_os = "macos") && port.port_name.starts_with("/dev/tty.") {
                // A macOS USB device can expose both dial-in and call-out paths.
                continue;
            }
            if !valid_label(&port.port_name, 256) {
                continue;
            }
            let fingerprint = match &port.port_type {
                UsbPort(info) if info.serial_number.as_ref().is_some_and(|s| !s.is_empty()) => {
                    format!(
                        "usb:{:04x}:{:04x}:{}",
                        info.vid,
                        info.pid,
                        info.serial_number.as_deref().unwrap_or_default()
                    )
                }
                _ => format!("path:{}", port.port_name),
            };
            let name = match &port.port_type {
                UsbPort(info) => info
                    .product
                    .as_ref()
                    .filter(|s| valid_label(s, 100))
                    .map(|s| format!("{s} · {}", port.port_name))
                    .unwrap_or_else(|| port.port_name.clone()),
                _ => port.port_name.clone(),
            };
            unique.entry(fingerprint.clone()).or_default().push(Target {
                candidate: DeviceCandidate {
                    id: lookup_id("serial", &fingerprint),
                    transport: Transport::Serial,
                    name,
                },
                locator: port.port_name,
            });
        }
        unique
            .into_iter()
            .filter_map(|(_, mut variants)| {
                if variants.len() == 1 {
                    variants.pop()
                } else {
                    None
                }
            })
            .collect()
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    Vec::new()
}

fn queues() -> HardwareResult<Vec<String>> {
    #[cfg(target_os = "macos")]
    return macos::queues();
    #[cfg(windows)]
    return windows::queues();
    #[cfg(not(any(windows, target_os = "macos")))]
    Ok(Vec::new())
}

pub(crate) fn submit(
    target_id: &str,
    attempt_id: &str,
    params: &PrintParameters,
    output: &[u8],
    record: impl FnMut(String) -> HardwareResult<()>,
) -> HardwareResult<PrintOutcome> {
    let name = queues()?
        .into_iter()
        .find(|name| lookup_id("queue", name) == target_id)
        .ok_or(HardwareError::TargetUnavailable)?;
    if params.format != PrintFormat::Pdf || output.len() > 5 * 1024 * 1024 {
        return Err(HardwareError::InvalidInput);
    }
    #[cfg(target_os = "macos")]
    return macos::submit(&name, attempt_id, params, output, record);
    #[cfg(windows)]
    return windows::submit(&name, attempt_id, params, output, record);
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = (name, attempt_id, record);
        Err(HardwareError::Unsupported)
    }
}

pub(crate) fn seen_by_queue(
    target_id: &str,
    attempt_id: &str,
    spool_id: &str,
) -> HardwareResult<bool> {
    let name = queues()?
        .into_iter()
        .find(|name| lookup_id("queue", name) == target_id)
        .ok_or(HardwareError::TargetUnavailable)?;
    let id = spool_id
        .parse::<u32>()
        .map_err(|_| HardwareError::InvalidInput)?;
    #[cfg(target_os = "macos")]
    return macos::observed_job(&name, attempt_id, id);
    #[cfg(windows)]
    return windows::observed_job(&name, attempt_id, id);
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = (name, attempt_id, id);
        Err(HardwareError::Unsupported)
    }
}
