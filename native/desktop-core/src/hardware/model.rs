use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::time::{SystemTime, UNIX_EPOCH};

pub(crate) const MAX_FRAME: usize = 1024;
pub(crate) const MAX_PROFILES: usize = 64;
pub(crate) const MAX_DEVICES: usize = 32;

#[derive(Clone, Copy, Debug, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DeviceClass {
    Scanner,
    Scale,
    Printer,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Transport {
    KeyboardWedge,
    Serial,
    OsQueue,
    Simulated,
    RawHid,
    Tcp,
}

impl Transport {
    pub(crate) fn implemented(self) -> bool {
        !matches!(self, Self::RawHid | Self::Tcp)
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Protocol {
    Barcode,
    WeightStream,
    WeightQueryW,
    Pdf,
    Zpl,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Terminator {
    Enter,
    Tab,
    CrLf,
    Lf,
}

impl Terminator {
    pub(crate) fn bytes(self) -> &'static [u8] {
        match self {
            Self::Enter => b"\r",
            Self::Tab => b"\t",
            Self::CrLf => b"\r\n",
            Self::Lf => b"\n",
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Encoding {
    Ascii,
    Utf8,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FrameOptions {
    pub prefix: String,
    pub terminator: Terminator,
    pub encoding: Encoding,
    pub max_bytes: u16,
    pub timeout_ms: u16,
    pub gs1_escape: Option<String>,
}

impl Default for FrameOptions {
    fn default() -> Self {
        Self {
            prefix: String::new(),
            terminator: Terminator::Enter,
            encoding: Encoding::Ascii,
            max_bytes: 256,
            timeout_ms: 500,
            gs1_escape: None,
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Parity {
    None,
    Even,
    Odd,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Handshake {
    None,
    Hardware,
    Software,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SerialOptions {
    pub baud_rate: u32,
    pub data_bits: u8,
    pub parity: Parity,
    pub stop_bits: u8,
    pub handshake: Handshake,
}

impl Default for SerialOptions {
    fn default() -> Self {
        Self {
            baud_rate: 9600,
            data_bits: 8,
            parity: Parity::None,
            stop_bits: 1,
            handshake: Handshake::None,
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum WeightUnit {
    G,
    Kg,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ScaleOptions {
    pub default_unit: WeightUnit,
    pub stability_samples: u8,
    pub stability_window_ms: u16,
    pub stability_delta_mg: u32,
    pub stale_after_ms: u16,
    pub poll_interval_ms: u16,
}

impl Default for ScaleOptions {
    fn default() -> Self {
        Self {
            default_unit: WeightUnit::Kg,
            stability_samples: 3,
            stability_window_ms: 1500,
            stability_delta_mg: 2000,
            stale_after_ms: 3000,
            poll_interval_ms: 500,
        }
    }
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DeviceProfile {
    pub schema_version: u16,
    pub id: String,
    pub version: u16,
    pub name: String,
    pub manufacturer: Option<String>,
    pub model: Option<String>,
    pub class: DeviceClass,
    pub transport: Transport,
    pub protocol: Protocol,
    pub frame: Option<FrameOptions>,
    pub serial: Option<SerialOptions>,
    pub scale: Option<ScaleOptions>,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InstalledDevice {
    pub id: String,
    pub name: String,
    pub profile_id: String,
    pub profile_version: u16,
    pub target_id: Option<String>,
    pub enabled: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCandidate {
    pub id: String,
    pub transport: Transport,
    pub name: String,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Connection {
    NotConfigured,
    Ready,
    Connected,
    Disconnected,
    Busy,
    Error,
    Unsupported,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceState {
    pub device_id: String,
    pub class: DeviceClass,
    pub simulated: bool,
    pub connection: Connection,
    pub generation: u64,
    pub error: Option<HardwareError>,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum HardwareError {
    InvalidInput,
    Conflict,
    NotFound,
    TargetUnavailable,
    Unsupported,
    StorageUnavailable,
    InvalidFrame,
    FrameTimeout,
    FrameOverflow,
    ConnectionLost,
    DeviceBusy,
    InvalidWeight,
    UnsupportedMedia,
    SpoolRejected,
    SpoolUnknown,
    ReconciliationRequired,
}

impl std::fmt::Display for HardwareError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "{self:?}")
    }
}

impl std::error::Error for HardwareError {}

pub type HardwareResult<T> = Result<T, HardwareError>;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanEvent {
    pub id: String,
    pub code: String,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum WeightStatus {
    Stable,
    Unstable,
    Negative,
    Overload,
    Invalid,
    Stale,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeightReading {
    pub id: String,
    pub milligrams: Option<i64>,
    pub unit: WeightUnit,
    pub status: WeightStatus,
    pub at_ms: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "type", content = "data", rename_all = "camelCase")]
pub enum DeviceObservation {
    Scan(ScanEvent),
    Weight(WeightReading),
    Error(HardwareError),
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareEvent {
    pub sequence: u64,
    pub device_id: String,
    pub generation: u64,
    pub at_ms: u64,
    pub observation: DeviceObservation,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DocumentType {
    ShippingLabel,
    DeliveryNote,
    Invoice,
    ItemLabel,
    BinLabel,
    PackingList,
    ReturnLabel,
    OtherA4,
}

impl DocumentType {
    pub fn is_label(self) -> bool {
        matches!(
            self,
            Self::ShippingLabel | Self::ItemLabel | Self::BinLabel | Self::ReturnLabel
        )
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PrintFormat {
    Pdf,
    Zpl,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Scaling {
    ActualSize,
    Fit,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PrintParameters {
    pub format: PrintFormat,
    pub width_mm: u16,
    pub height_mm: u16,
    pub landscape: bool,
    pub scaling: Scaling,
    pub copies: u8,
    pub dpi: Option<u16>,
}

impl PrintParameters {
    pub fn for_document(kind: DocumentType) -> Self {
        let (width_mm, height_mm) = if kind.is_label() {
            (100, 150)
        } else {
            (210, 297)
        };
        Self {
            format: PrintFormat::Pdf,
            width_mm,
            height_mm,
            landscape: false,
            scaling: Scaling::ActualSize,
            copies: 1,
            dpi: None,
        }
    }

    pub(crate) fn valid(&self, kind: DocumentType) -> bool {
        (20..=500).contains(&self.width_mm)
            && (20..=500).contains(&self.height_mm)
            && (1..=5).contains(&self.copies)
            && self.dpi.is_none_or(|dpi| matches!(dpi, 203 | 300 | 600))
            && (!kind.is_label() || self.scaling == Scaling::ActualSize)
            && (self.format != PrintFormat::Zpl || kind.is_label())
    }
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PrintRoute {
    pub document_type: DocumentType,
    pub device_id: String,
    pub parameters: PrintParameters,
}

pub(crate) fn timestamp_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

pub(crate) fn new_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

pub(crate) fn digest(bytes: &[u8]) -> String {
    use std::fmt::Write;
    let mut output = String::with_capacity(64);
    for byte in Sha256::digest(bytes) {
        write!(output, "{byte:02x}").expect("writing to a string cannot fail");
    }
    output
}

pub(crate) fn valid_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

pub(crate) fn valid_label(value: &str, max_len: usize) -> bool {
    !value.trim().is_empty() && value.len() <= max_len && !value.chars().any(char::is_control)
}
