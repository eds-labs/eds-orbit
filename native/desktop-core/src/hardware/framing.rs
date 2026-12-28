use super::model::*;
use std::collections::VecDeque;

pub(crate) struct DecodedFrame {
    pub(crate) payload: String,
    pub(crate) raw: String,
}

pub(crate) struct Framer {
    options: FrameOptions,
    bytes: Vec<u8>,
    matched: usize,
    since_ms: Option<u64>,
    discard: bool,
    skip_lf: bool,
}

impl Framer {
    pub(crate) fn new(options: FrameOptions) -> Self {
        Self {
            options,
            bytes: Vec::new(),
            matched: 0,
            since_ms: None,
            discard: false,
            skip_lf: false,
        }
    }

    pub(crate) fn expire(&mut self, now: u64) -> bool {
        if self
            .since_ms
            .is_some_and(|since| now.saturating_sub(since) >= self.options.timeout_ms.into())
        {
            self.reset();
            return true;
        }
        false
    }

    pub(crate) fn push(&mut self, chunk: &[u8], now: u64) -> Vec<HardwareResult<DecodedFrame>> {
        let delimiter = self.options.terminator.bytes();
        let mut results = Vec::new();
        if self.expire(now) {
            results.push(Err(HardwareError::FrameTimeout));
        }
        for &byte in chunk {
            if std::mem::take(&mut self.skip_lf) && byte == b'\n' {
                continue;
            }
            self.since_ms.get_or_insert(now);
            self.matched = if byte == delimiter[self.matched] {
                self.matched + 1
            } else {
                usize::from(byte == delimiter[0])
            };

            if !self.discard {
                self.bytes.push(byte);
                if self.bytes.len() - self.matched > usize::from(self.options.max_bytes) {
                    self.bytes.clear();
                    self.discard = true;
                    results.push(Err(HardwareError::FrameOverflow));
                }
            }
            if self.matched == delimiter.len() {
                if !self.discard {
                    let end = self.bytes.len() - delimiter.len();
                    let payload = &self.bytes[..end];
                    let decoded = match self.options.encoding {
                        Encoding::Ascii if !payload.is_ascii() => Err(HardwareError::InvalidFrame),
                        _ => std::str::from_utf8(payload).map_err(|_| HardwareError::InvalidFrame),
                    };
                    results.push(decoded.and_then(|payload| {
                        Ok(DecodedFrame {
                            payload: normalize(payload, &self.options)?,
                            raw: String::from_utf8_lossy(&self.bytes).into_owned(),
                        })
                    }));
                }
                self.reset();
                self.skip_lf = self.options.terminator == Terminator::Enter;
            }
        }
        results
    }

    fn reset(&mut self) {
        self.bytes.clear();
        self.matched = 0;
        self.since_ms = None;
        self.discard = false;
    }
}

pub(crate) fn normalize(input: &str, options: &FrameOptions) -> HardwareResult<String> {
    if input.len() > usize::from(options.max_bytes)
        || (options.encoding == Encoding::Ascii && !input.is_ascii())
    {
        return Err(HardwareError::FrameOverflow);
    }
    let input = input
        .strip_prefix(&options.prefix)
        .ok_or(HardwareError::InvalidFrame)?;
    let output = match &options.gs1_escape {
        Some(escape) => input.replace(escape, "\u{001d}"),
        None => input.to_owned(),
    };
    if output.is_empty() || output.chars().any(|c| c.is_control() && c != '\u{001d}') {
        return Err(HardwareError::InvalidFrame);
    }
    Ok(output)
}

pub(crate) struct ScaleMonitor {
    options: ScaleOptions,
    window: VecDeque<(u64, i64)>,
    latest: Option<WeightReading>,
}

impl ScaleMonitor {
    pub(crate) fn new(options: ScaleOptions) -> Self {
        Self {
            options,
            window: VecDeque::new(),
            latest: None,
        }
    }

    pub(crate) fn read(&mut self, payload: &str, now: u64) -> WeightReading {
        let payload = payload.trim();
        let (hint, measurement) = match payload.split_once([',', ' ']) {
            Some(("ST", rest)) => (Some(WeightStatus::Stable), rest.trim()),
            Some(("US", rest)) => (Some(WeightStatus::Unstable), rest.trim()),
            _ => (None, payload),
        };
        let (measurement, unit) = measurement
            .strip_suffix("kg")
            .map(|v| (v, WeightUnit::Kg))
            .or_else(|| measurement.strip_suffix('g').map(|v| (v, WeightUnit::G)))
            .unwrap_or((measurement, self.options.default_unit));
        let milligrams = parse_weight(measurement.trim(), unit);
        let status = match milligrams {
            _ if matches!(payload, "OL" | "OVER" | "OVERLOAD") => WeightStatus::Overload,
            Some(value) if value < 0 => WeightStatus::Negative,
            Some(value) => self.observe(value, now, hint),
            None => WeightStatus::Invalid,
        };
        if !matches!(status, WeightStatus::Stable | WeightStatus::Unstable) {
            self.window.clear();
        }
        let reading = WeightReading {
            id: new_id(),
            milligrams,
            unit,
            status,
            at_ms: now,
        };
        self.latest = Some(reading.clone());
        reading
    }

    pub(crate) fn stale(&mut self, now: u64) -> Option<WeightReading> {
        let reading = self.latest.as_mut()?;
        if reading.status == WeightStatus::Stale
            || now.saturating_sub(reading.at_ms) < self.options.stale_after_ms.into()
        {
            return None;
        }
        self.window.clear();
        reading.status = WeightStatus::Stale;
        Some(reading.clone())
    }

    fn observe(&mut self, value: i64, now: u64, hint: Option<WeightStatus>) -> WeightStatus {
        if let Some(status) = hint {
            self.window.clear();
            return status;
        }
        let max_samples = usize::from(self.options.stability_samples);
        while self.window.len() >= max_samples
            || self.window.front().is_some_and(|(previous, _)| {
                now.saturating_sub(*previous) > self.options.stability_window_ms.into()
            })
        {
            self.window.pop_front();
        }
        self.window.push_back((now, value));
        let weights = self.window.iter().map(|(_, weight)| *weight);
        let range = weights.clone().max().unwrap_or(value) - weights.min().unwrap_or(value);
        if self.window.len() >= max_samples && range <= self.options.stability_delta_mg.into() {
            WeightStatus::Stable
        } else {
            WeightStatus::Unstable
        }
    }
}

fn parse_weight(input: &str, unit: WeightUnit) -> Option<i64> {
    let (input, negative) = input
        .strip_prefix('-')
        .map(|v| (v, true))
        .unwrap_or_else(|| (input.strip_prefix('+').unwrap_or(input), false));
    let input = input.trim_start();
    let (whole, fractional) = input.split_once(['.', ',']).unwrap_or((input, ""));
    let decimal_places = match unit {
        WeightUnit::Kg => 6,
        WeightUnit::G => 3,
    };
    if whole.len() > 7
        || fractional.len() > 9
        || whole.is_empty()
        || !whole.bytes().all(|b| b.is_ascii_digit())
        || !fractional.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let whole: i64 = whole.parse().ok()?;
    let used = fractional.len().min(decimal_places);
    let fraction: i64 = if used == 0 {
        0
    } else {
        fractional[..used].parse().ok()?
    };
    let rounding = i64::from(fractional.as_bytes().get(used).is_some_and(|b| *b >= b'5'));
    let milligrams = whole * 10_i64.pow(decimal_places as u32)
        + fraction * 10_i64.pow((decimal_places - used) as u32)
        + rounding;
    Some(if negative { -milligrams } else { milligrams })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames_preserve_significant_bytes_and_recover_after_overflow() {
        let mut framer = Framer::new(FrameOptions {
            max_bytes: 12,
            ..Default::default()
        });
        assert!(framer.push(b"0001", 1).is_empty());
        assert_eq!(
            framer
                .push(b"\x1d21AB\r0001\r\n", 2)
                .into_iter()
                .map(|frame| frame.map(|p| p.payload))
                .collect::<Vec<_>>(),
            [Ok("0001\u{1d}21AB".into()), Ok("0001".into())]
        );
        assert_eq!(
            framer
                .push(b"oversizedframe\r0001\r", 3)
                .into_iter()
                .map(|frame| frame.map(|p| p.payload))
                .collect::<Vec<_>>(),
            [Err(HardwareError::FrameOverflow), Ok("0001".into())]
        );
        assert!(framer.push(b"001", 4).is_empty());
        assert!(framer.expire(1000));
    }

    #[test]
    fn future_transport_fixtures_share_the_bounded_protocol_contract() {
        let options = FrameOptions {
            terminator: Terminator::CrLf,
            ..Default::default()
        };
        // Transport adapters hand their decoded bytes to the same parser.
        let mut hid = Framer::new(options.clone());
        let report_payload = b"0001234567890\x1d211\r\n";
        let frames = hid.push(report_payload, 1);
        let scan = frames
            .first()
            .and_then(|frame| frame.as_ref().ok())
            .unwrap();
        assert_eq!(scan.payload, "0001234567890\u{1d}211");
        assert_eq!(scan.raw.as_bytes(), report_payload);

        let mut tcp = Framer::new(options);
        assert!(tcp.push(b"ST,0.", 2).is_empty());
        assert!(tcp.push(b"500kg\r", 3).is_empty());
        let frames = tcp.push(b"\n", 4);
        let reading = frames
            .first()
            .and_then(|frame| frame.as_ref().ok())
            .unwrap();
        assert_eq!(reading.payload, "ST,0.500kg");
    }

    #[test]
    fn scale_status_and_conversion_are_independent() {
        let mut scale = ScaleMonitor::new(ScaleOptions::default());
        assert_eq!(scale.read("840 g", 100).milligrams, Some(840_000));
        assert_eq!(scale.read("0,840 kg", 200).status, WeightStatus::Unstable);
        assert_eq!(scale.read("0.84 kg", 300).status, WeightStatus::Stable);
        assert_eq!(scale.stale(3500).unwrap().status, WeightStatus::Stale);
        assert_eq!(scale.read("ST,+1.01 kg", 4000).status, WeightStatus::Stable);
        assert_eq!(scale.read("-10 g", 4100).status, WeightStatus::Negative);
        assert_eq!(scale.read("OL", 4200).status, WeightStatus::Overload);
        assert_eq!(scale.read("NaN", 4300).status, WeightStatus::Invalid);
    }
}
