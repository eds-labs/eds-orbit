use serde::{Deserialize, Serialize};

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DeviceStatus {
    Ready,
    Disconnected,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StationStatus {
    pub core: DeviceStatus,
    pub scanner: DeviceStatus,
    pub scale: DeviceStatus,
    pub printer: DeviceStatus,
    pub secure_store: DeviceStatus,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ScanFixture {
    Widget,
    Cable,
    Unknown,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct ScanReading {
    pub code: &'static str,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct ScaleReading {
    pub grams: u32,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LabelFixture {
    Order101,
    Order102,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintReceipt {
    pub job_id: &'static str,
    pub state: PrintState,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PrintState {
    Simulated,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum DeviceFault {
    DeviceUnavailable,
}

pub trait Scanner {
    type Input;
    fn read(&self, input: Self::Input) -> Result<ScanReading, DeviceFault>;
}

pub trait Scale {
    fn read(&self) -> Result<ScaleReading, DeviceFault>;
}

pub trait Printer {
    type Job;
    fn submit(&self, job: Self::Job) -> Result<PrintReceipt, DeviceFault>;
}

pub trait SecureStore {
    type Entry;
    fn status(&self) -> DeviceStatus;
    fn read(&self) -> Result<Option<Self::Entry>, DeviceFault>;
    fn write(&mut self, entry: Self::Entry) -> Result<(), DeviceFault>;
    fn clear(&mut self) -> Result<(), DeviceFault>;
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MockEnrollment {
    StationFixture,
}

#[derive(Default)]
pub struct MockSecureStore {
    pub disconnected: bool,
    entry: Option<MockEnrollment>,
}

impl MockSecureStore {
    fn require_available(&self) -> Result<(), DeviceFault> {
        if self.disconnected {
            return Err(DeviceFault::DeviceUnavailable);
        }
        Ok(())
    }
}

impl SecureStore for MockSecureStore {
    type Entry = MockEnrollment;

    fn status(&self) -> DeviceStatus {
        if self.disconnected {
            DeviceStatus::Disconnected
        } else {
            DeviceStatus::Ready
        }
    }

    fn read(&self) -> Result<Option<Self::Entry>, DeviceFault> {
        self.require_available()?;
        Ok(self.entry)
    }

    fn write(&mut self, entry: Self::Entry) -> Result<(), DeviceFault> {
        self.require_available()?;
        self.entry = Some(entry);
        Ok(())
    }

    fn clear(&mut self) -> Result<(), DeviceFault> {
        self.require_available()?;
        self.entry = None;
        Ok(())
    }
}

pub trait CoreConnection {
    fn status(&self) -> DeviceStatus;
}

#[derive(Default)]
pub struct MockStation {
    pub disconnected: bool,
}

impl MockStation {
    fn status(&self) -> DeviceStatus {
        if self.disconnected {
            DeviceStatus::Disconnected
        } else {
            DeviceStatus::Ready
        }
    }

    fn require_device(&self) -> Result<(), DeviceFault> {
        if self.disconnected {
            return Err(DeviceFault::DeviceUnavailable);
        }
        Ok(())
    }

    pub fn snapshot(&self) -> StationStatus {
        StationStatus {
            core: CoreConnection::status(self),
            scanner: self.status(),
            scale: self.status(),
            printer: self.status(),
            secure_store: MockSecureStore {
                disconnected: self.disconnected,
                ..MockSecureStore::default()
            }
            .status(),
        }
    }
}

impl Scanner for MockStation {
    type Input = ScanFixture;

    fn read(&self, input: ScanFixture) -> Result<ScanReading, DeviceFault> {
        self.require_device()?;
        let code = match input {
            ScanFixture::Widget => "0040101",
            ScanFixture::Cable => "0040202",
            ScanFixture::Unknown => "0000000",
        };
        Ok(ScanReading { code })
    }
}

impl Scale for MockStation {
    fn read(&self) -> Result<ScaleReading, DeviceFault> {
        self.require_device()?;
        Ok(ScaleReading { grams: 840 })
    }
}

impl Printer for MockStation {
    type Job = LabelFixture;

    fn submit(&self, job: LabelFixture) -> Result<PrintReceipt, DeviceFault> {
        self.require_device()?;
        let job_id = match job {
            LabelFixture::Order101 => "demo-label-101",
            LabelFixture::Order102 => "demo-label-102",
        };
        Ok(PrintReceipt {
            job_id,
            state: PrintState::Simulated,
        })
    }
}

impl CoreConnection for MockStation {
    fn status(&self) -> DeviceStatus {
        self.status()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fixture_devices_report_and_return_typed_results() {
        let station = MockStation::default();
        assert_eq!(station.snapshot().core, DeviceStatus::Ready);
        assert_eq!(station.snapshot().secure_store, DeviceStatus::Ready);
        assert_eq!(
            Scanner::read(&station, ScanFixture::Widget).unwrap().code,
            "0040101"
        );
        assert_eq!(Scale::read(&station).unwrap().grams, 840);
        assert_eq!(
            station.submit(LabelFixture::Order102).unwrap().job_id,
            "demo-label-102"
        );
    }

    #[test]
    fn mock_enrollment_is_scoped_to_its_store_and_clears_on_request() {
        let mut store = MockSecureStore::default();
        assert_eq!(store.read(), Ok(None));
        store.write(MockEnrollment::StationFixture).unwrap();
        assert_eq!(store.read(), Ok(Some(MockEnrollment::StationFixture)));
        assert_eq!(MockSecureStore::default().read(), Ok(None));
        store.disconnected = true;
        assert_eq!(store.read(), Err(DeviceFault::DeviceUnavailable));
        assert_eq!(store.clear(), Err(DeviceFault::DeviceUnavailable));
        store.disconnected = false;
        store.clear().unwrap();
        assert_eq!(store.read(), Ok(None));
    }

    #[test]
    fn disconnected_devices_do_not_return_receipts() {
        let station = MockStation { disconnected: true };
        assert_eq!(station.snapshot().printer, DeviceStatus::Disconnected);
        assert_eq!(
            Scanner::read(&station, ScanFixture::Widget),
            Err(DeviceFault::DeviceUnavailable)
        );
        assert_eq!(Scale::read(&station), Err(DeviceFault::DeviceUnavailable));
        assert_eq!(
            station.submit(LabelFixture::Order101),
            Err(DeviceFault::DeviceUnavailable)
        );
    }
}

pub mod hardware;

pub mod profile;
