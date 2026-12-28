use super::model::*;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StationConfig {
    pub schema_version: u16,
    pub station_id: String,
    pub revision: u32,
    pub profiles: Vec<DeviceProfile>,
    pub devices: Vec<InstalledDevice>,
    pub defaults: BTreeMap<DeviceClass, String>,
    pub routes: Vec<PrintRoute>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PortableSettings {
    schema_version: u16,
    profiles: Vec<DeviceProfile>,
    documents: Vec<PortableDocument>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PortableDocument {
    document_type: DocumentType,
    parameters: PrintParameters,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum ConfigChange {
    Profile {
        profile: DeviceProfile,
    },
    Import {
        profiles: Vec<DeviceProfile>,
    },
    ImportSettings {
        settings: PortableSettings,
    },
    Device {
        device: InstalledDevice,
    },
    Remove {
        id: String,
    },
    Default {
        class: DeviceClass,
        id: Option<String>,
    },
    Route {
        route: PrintRoute,
    },
    Reset,
    Restore,
}

impl StationConfig {
    pub(crate) fn new() -> Self {
        let profiles = built_in_profiles();
        let demo = [
            (
                "demo-scanner",
                "Simulierter Scanner",
                "sim-scanner",
                DeviceClass::Scanner,
            ),
            (
                "demo-scale",
                "Simulierte Waage",
                "sim-scale",
                DeviceClass::Scale,
            ),
            (
                "demo-printer",
                "Simulierter PDF-Drucker",
                "sim-pdf",
                DeviceClass::Printer,
            ),
        ];
        Self {
            schema_version: 1,
            station_id: new_id(),
            revision: 1,
            profiles,
            devices: demo
                .iter()
                .map(|(id, name, profile, _)| InstalledDevice {
                    id: (*id).into(),
                    name: (*name).into(),
                    profile_id: (*profile).into(),
                    profile_version: 1,
                    target_id: None,
                    enabled: true,
                })
                .collect(),
            defaults: demo
                .iter()
                .map(|(id, _, _, class)| (*class, (*id).into()))
                .collect(),
            routes: Vec::new(),
        }
    }

    pub(crate) fn profile(&self, device: &InstalledDevice) -> Option<&DeviceProfile> {
        self.profiles
            .iter()
            .find(|p| p.id == device.profile_id && p.version == device.profile_version)
    }

    pub(crate) fn device(&self, id: &str) -> HardwareResult<(&InstalledDevice, &DeviceProfile)> {
        let device = self
            .devices
            .iter()
            .find(|d| d.id == id)
            .ok_or(HardwareError::NotFound)?;
        let profile = self.profile(device).ok_or(HardwareError::NotFound)?;
        Ok((device, profile))
    }

    pub(crate) fn verify(&self) -> HardwareResult<()> {
        if self.schema_version != 1
            || self.revision == 0
            || !valid_id(&self.station_id)
            || self.profiles.len() > MAX_PROFILES
            || self.devices.len() > MAX_DEVICES
            || self.routes.len() > 8
        {
            return Err(HardwareError::InvalidInput);
        }
        let mut profile_ids = BTreeSet::new();
        for p in &self.profiles {
            verify_profile(p)?;
            if !profile_ids.insert((&p.id, p.version)) {
                return Err(HardwareError::InvalidInput);
            }
        }
        for builtin in built_in_profiles() {
            if !self.profiles.contains(&builtin) {
                return Err(HardwareError::InvalidInput);
            }
        }
        let mut device_ids = BTreeSet::new();
        let mut targets = BTreeSet::new();
        for d in &self.devices {
            let p = self.profile(d).ok_or(HardwareError::InvalidInput)?;
            if !valid_id(&d.id)
                || !valid_label(&d.name, 96)
                || !device_ids.insert(&d.id)
                || (d.enabled && !p.transport.implemented())
                || match p.transport {
                    Transport::Serial | Transport::OsQueue => {
                        d.target_id.as_deref().is_none_or(|t| !valid_id(t))
                    }
                    _ => d.target_id.is_some(),
                }
                || (d.enabled && d.target_id.as_ref().is_some_and(|id| !targets.insert(id)))
            {
                return Err(HardwareError::InvalidInput);
            }
        }
        for (class, id) in &self.defaults {
            let (d, p) = self.device(id)?;
            if p.class != *class || !d.enabled {
                return Err(HardwareError::InvalidInput);
            }
        }
        let mut routed = BTreeSet::new();
        for route in &self.routes {
            let (d, p) = self.device(&route.device_id)?;
            if !d.enabled
                || p.class != DeviceClass::Printer
                || !routed.insert(route.document_type)
                || !route.parameters.valid(route.document_type)
                || !matches!(
                    (p.protocol, route.parameters.format),
                    (Protocol::Pdf, PrintFormat::Pdf) | (Protocol::Zpl, PrintFormat::Zpl)
                )
            {
                return Err(HardwareError::InvalidInput);
            }
        }
        Ok(())
    }

    pub(crate) fn apply(&mut self, change: ConfigChange) -> HardwareResult<()> {
        match change {
            ConfigChange::Profile { profile } => self.add_profile(profile)?,
            ConfigChange::Import { profiles } => {
                if profiles.len() > MAX_PROFILES {
                    return Err(HardwareError::InvalidInput);
                }
                for profile in profiles {
                    self.add_profile(profile)?;
                }
            }
            ConfigChange::ImportSettings { settings } => {
                if settings.schema_version != 1
                    || settings.profiles.len() > MAX_PROFILES
                    || settings.documents.len() > 8
                {
                    return Err(HardwareError::InvalidInput);
                }
                for profile in settings.profiles {
                    self.add_profile(profile)?;
                }
                let mut kinds = BTreeSet::new();
                for document in settings.documents {
                    if !kinds.insert(document.document_type) {
                        return Err(HardwareError::InvalidInput);
                    }
                    let device_id = self
                        .routes
                        .iter()
                        .find(|r| r.document_type == document.document_type)
                        .map(|r| &r.device_id)
                        .or_else(|| self.defaults.get(&DeviceClass::Printer))
                        .ok_or(HardwareError::NotFound)?
                        .clone();
                    self.routes
                        .retain(|route| route.document_type != document.document_type);
                    self.routes.push(PrintRoute {
                        document_type: document.document_type,
                        device_id,
                        parameters: document.parameters,
                    });
                }
            }
            ConfigChange::Device { device } => {
                if !device.enabled {
                    self.defaults.retain(|_, id| *id != device.id);
                    self.routes.retain(|r| r.device_id != device.id);
                }
                if let Some(current) = self.devices.iter_mut().find(|d| d.id == device.id) {
                    *current = device;
                } else {
                    self.devices.push(device);
                }
            }
            ConfigChange::Remove { id } => {
                self.devices.retain(|d| d.id != id);
                self.defaults.retain(|_, current| *current != id);
                self.routes.retain(|r| r.device_id != id);
            }
            ConfigChange::Default { class, id } => {
                if let Some(id) = id {
                    self.defaults.insert(class, id);
                } else {
                    self.defaults.remove(&class);
                }
            }
            ConfigChange::Route { route } => {
                self.routes
                    .retain(|r| r.document_type != route.document_type);
                self.routes.push(route);
            }
            ConfigChange::Reset | ConfigChange::Restore => return Err(HardwareError::InvalidInput),
        }
        self.verify()
    }

    fn add_profile(&mut self, profile: DeviceProfile) -> HardwareResult<()> {
        verify_profile(&profile)?;
        if let Some(prior) = self
            .profiles
            .iter()
            .find(|p| p.id == profile.id && p.version == profile.version)
        {
            return if *prior == profile {
                Ok(())
            } else {
                Err(HardwareError::Conflict)
            };
        }
        if profile.id.starts_with("builtin-") {
            return Err(HardwareError::InvalidInput);
        }
        self.profiles.push(profile);
        Ok(())
    }
}

fn verify_profile(p: &DeviceProfile) -> HardwareResult<()> {
    let contract = matches!(
        (p.class, p.transport, p.protocol),
        (
            DeviceClass::Scanner,
            Transport::KeyboardWedge | Transport::Serial | Transport::Simulated | Transport::RawHid,
            Protocol::Barcode
        ) | (
            DeviceClass::Scale,
            Transport::Serial | Transport::Simulated | Transport::RawHid | Transport::Tcp,
            Protocol::WeightStream
        ) | (
            DeviceClass::Scale,
            Transport::Serial,
            Protocol::WeightQueryW
        ) | (
            DeviceClass::Printer,
            Transport::OsQueue | Transport::Simulated,
            Protocol::Pdf
        ) | (DeviceClass::Printer, Transport::Simulated, Protocol::Zpl)
    );
    let frame_valid = p.frame.as_ref().is_some_and(|f| {
        (1..=MAX_FRAME).contains(&usize::from(f.max_bytes))
            && (50..=5000).contains(&f.timeout_ms)
            && f.prefix.len() <= 32
            && f.prefix.bytes().all(|b| b.is_ascii_graphic())
            && f.gs1_escape.as_ref().is_none_or(|s| {
                (2..=12).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_graphic())
            })
            && (p.transport != Transport::KeyboardWedge
                || matches!(f.terminator, Terminator::Enter | Terminator::Tab))
    });
    let serial_valid = p.serial.as_ref().is_some_and(|s| {
        (300..=1_000_000).contains(&s.baud_rate)
            && (5..=8).contains(&s.data_bits)
            && (1..=2).contains(&s.stop_bits)
    });
    let scale_valid = p.scale.as_ref().is_some_and(|s| {
        (2..=30).contains(&s.stability_samples)
            && (100..=10000).contains(&s.stability_window_ms)
            && s.stability_delta_mg <= 100_000
            && (250..=30000).contains(&s.stale_after_ms)
            && (100..=10000).contains(&s.poll_interval_ms)
    });
    if !contract
        || p.schema_version != 1
        || p.version == 0
        || !valid_id(&p.id)
        || !valid_label(&p.name, 96)
        || p.manufacturer.as_ref().is_some_and(|v| !valid_label(v, 96))
        || p.model.as_ref().is_some_and(|v| !valid_label(v, 96))
        || (p.class != DeviceClass::Printer && !frame_valid)
        || (p.class == DeviceClass::Printer && p.frame.is_some())
        || (p.transport == Transport::Serial && !serial_valid)
        || (p.transport != Transport::Serial && p.serial.is_some())
        || (p.class == DeviceClass::Scale && !scale_valid)
        || (p.class != DeviceClass::Scale && p.scale.is_some())
    {
        return Err(HardwareError::InvalidInput);
    }
    Ok(())
}

pub(crate) fn built_in_profiles() -> Vec<DeviceProfile> {
    use DeviceClass::*;
    use Protocol::*;
    use Transport::*;
    [
        (
            "sim-scanner",
            "Scanner-Simulation",
            Scanner,
            Simulated,
            Barcode,
        ),
        (
            "sim-scale",
            "Waagen-Simulation",
            Scale,
            Simulated,
            WeightStream,
        ),
        ("sim-pdf", "PDF-Simulation", Printer, Simulated, Pdf),
        ("sim-zpl", "ZPL-Simulation", Printer, Simulated, Zpl),
        (
            "builtin-wedge",
            "Keyboard-Wedge",
            Scanner,
            KeyboardWedge,
            Barcode,
        ),
        (
            "builtin-serial-scanner",
            "Serieller Scanner",
            Scanner,
            Serial,
            Barcode,
        ),
        (
            "builtin-serial-scale",
            "Serielle Waage",
            Scale,
            Serial,
            WeightStream,
        ),
        (
            "builtin-serial-query",
            "Serielle Waage mit W-Abfrage",
            Scale,
            Serial,
            WeightQueryW,
        ),
        (
            "builtin-raw-hid",
            "Raw-HID-Scanner (vorbereitet)",
            Scanner,
            RawHid,
            Barcode,
        ),
        (
            "builtin-hid-scale",
            "USB-HID-Waage (vorbereitet)",
            Scale,
            RawHid,
            WeightStream,
        ),
        (
            "builtin-tcp-scale",
            "TCP-Waage (vorbereitet)",
            Scale,
            Tcp,
            WeightStream,
        ),
        (
            "builtin-os-pdf",
            "PDF über Betriebssystemdrucker",
            Printer,
            OsQueue,
            Pdf,
        ),
    ]
    .into_iter()
    .map(|(id, name, class, transport, protocol)| DeviceProfile {
        schema_version: 1,
        id: id.into(),
        version: 1,
        name: name.into(),
        manufacturer: None,
        model: None,
        class,
        transport,
        protocol,
        frame: (class != Printer).then(FrameOptions::default),
        serial: (transport == Serial).then(SerialOptions::default),
        scale: (class == Scale).then(ScaleOptions::default),
    })
    .collect()
}
