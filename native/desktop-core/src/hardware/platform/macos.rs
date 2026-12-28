use super::*;
use std::ffi::{CStr, CString, c_char, c_int, c_uint, c_void};
use std::ptr::{null, null_mut};

#[repr(C)]
struct COption {
    name: *mut c_char,
    value: *mut c_char,
}
#[repr(C)]
struct Dest {
    name: *mut c_char,
    instance: *mut c_char,
    is_default: c_int,
    num_options: c_int,
    options: *mut COption,
}
#[repr(C)]
struct Media {
    name: [c_char; 128],
    width: c_int,
    length: c_int,
    bottom: c_int,
    left: c_int,
    right: c_int,
    top: c_int,
}

type Http = c_void;
type DestInfo = c_void;

#[link(name = "cups")]
unsafe extern "C" {
    fn httpConnect2(
        host: *const c_char,
        port: c_int,
        list: *mut c_void,
        family: c_int,
        encryption: c_int,
        blocking: c_int,
        msec: c_int,
        cancel: *mut c_int,
    ) -> *mut Http;
    fn httpClose(http: *mut Http);
    fn httpSetTimeout(http: *mut Http, timeout: f64, callback: *const c_void, data: *mut c_void);
    fn cupsSetPasswordCB2(
        cb: extern "C" fn(
            *const c_char,
            *mut Http,
            *const c_char,
            *const c_char,
            *mut c_void,
        ) -> *const c_char,
        data: *mut c_void,
    );
    fn cupsGetDests2(http: *mut Http, dests: *mut *mut Dest) -> c_int;
    fn cupsGetNamedDest(http: *mut Http, name: *const c_char, instance: *const c_char)
    -> *mut Dest;
    fn cupsFreeDests(count: c_int, dests: *mut Dest);
    fn cupsCopyDestInfo(http: *mut Http, dest: *mut Dest) -> *mut DestInfo;
    fn cupsFreeDestInfo(info: *mut DestInfo);
    fn cupsGetDestMediaBySize(
        http: *mut Http,
        dest: *mut Dest,
        info: *mut DestInfo,
        width: c_int,
        length: c_int,
        flags: c_uint,
        media: *mut Media,
    ) -> c_int;
    fn cupsCheckDestSupported(
        http: *mut Http,
        dest: *mut Dest,
        info: *mut DestInfo,
        option: *const c_char,
        value: *const c_char,
    ) -> c_int;
    fn cupsAddOption(
        name: *const c_char,
        value: *const c_char,
        count: c_int,
        options: *mut *mut COption,
    ) -> c_int;
    fn cupsFreeOptions(count: c_int, options: *mut COption);
    fn cupsCreateDestJob(
        http: *mut Http,
        dest: *mut Dest,
        info: *mut DestInfo,
        job_id: *mut c_int,
        title: *const c_char,
        count: c_int,
        options: *mut COption,
    ) -> c_int;
    fn cupsStartDestDocument(
        http: *mut Http,
        dest: *mut Dest,
        info: *mut DestInfo,
        job_id: c_int,
        document: *const c_char,
        format: *const c_char,
        count: c_int,
        options: *mut COption,
        last: c_int,
    ) -> c_int;
    fn cupsWriteRequestData(http: *mut Http, buffer: *const c_char, length: usize) -> c_int;
    fn cupsFinishDestDocument(http: *mut Http, dest: *mut Dest, info: *mut DestInfo) -> c_int;
}

extern "C" fn decline_password(
    _: *const c_char,
    _: *mut Http,
    _: *const c_char,
    _: *const c_char,
    _: *mut c_void,
) -> *const c_char {
    null()
}

struct LocalQueueConnection(*mut Http);
impl LocalQueueConnection {
    fn open() -> HardwareResult<Self> {
        // Always connect to the system scheduler's local socket. In particular,
        // CUPS_SERVER and the user's CUPS configuration cannot redirect IPC.
        let http = unsafe {
            cupsSetPasswordCB2(decline_password, null_mut());
            httpConnect2(
                c"/private/var/run/cupsd".as_ptr(),
                0,
                null_mut(),
                0,
                0,
                1,
                2000,
                null_mut(),
            )
        };
        if http.is_null() {
            return Err(HardwareError::TargetUnavailable);
        }
        unsafe {
            httpSetTimeout(http, 5.0, null(), null_mut());
        }
        Ok(Self(http))
    }
}
impl Drop for LocalQueueConnection {
    fn drop(&mut self) {
        unsafe {
            httpClose(self.0);
        }
    }
}

struct Destinations(*mut Dest, c_int);
impl Drop for Destinations {
    fn drop(&mut self) {
        unsafe {
            cupsFreeDests(self.1, self.0);
        }
    }
}
struct DestinationInfo(*mut DestInfo);
impl Drop for DestinationInfo {
    fn drop(&mut self) {
        unsafe {
            cupsFreeDestInfo(self.0);
        }
    }
}
struct Options(*mut COption, c_int);
impl Options {
    fn add(&mut self, key: &CStr, value: &CStr) -> HardwareResult<()> {
        let count = unsafe { cupsAddOption(key.as_ptr(), value.as_ptr(), self.1, &mut self.0) };
        if count <= self.1 {
            return Err(HardwareError::SpoolRejected);
        }
        self.1 = count;
        Ok(())
    }
}
impl Drop for Options {
    fn drop(&mut self) {
        unsafe {
            cupsFreeOptions(self.1, self.0);
        }
    }
}

pub(super) fn queues() -> HardwareResult<Vec<String>> {
    let http = LocalQueueConnection::open()?;
    let mut pointer = null_mut();
    let count = unsafe { cupsGetDests2(http.0, &mut pointer) };
    if count < 0 {
        return Err(HardwareError::TargetUnavailable);
    }
    let dests = Destinations(pointer, count);
    if count == 0 || dests.0.is_null() {
        return Ok(Vec::new());
    }
    let entries = unsafe { std::slice::from_raw_parts(dests.0, count as usize) };
    Ok(entries
        .iter()
        .filter(|d| d.instance.is_null() && !d.name.is_null())
        .filter_map(|d| unsafe { CStr::from_ptr(d.name) }.to_str().ok())
        .filter(|name| valid_label(name, 256))
        .take(256)
        .map(String::from)
        .collect())
}

pub(super) fn submit(
    name: &str,
    attempt_id: &str,
    params: &PrintParameters,
    bytes: &[u8],
    mut record: impl FnMut(String) -> HardwareResult<()>,
) -> HardwareResult<PrintOutcome> {
    let http = LocalQueueConnection::open()?;
    let name = CString::new(name).map_err(|_| HardwareError::InvalidInput)?;
    let dest_ptr = unsafe { cupsGetNamedDest(http.0, name.as_ptr(), null()) };
    if dest_ptr.is_null() {
        return Err(HardwareError::TargetUnavailable);
    }
    let dest = Destinations(dest_ptr, 1);
    let info_ptr = unsafe { cupsCopyDestInfo(http.0, dest.0) };
    if info_ptr.is_null() {
        return Err(HardwareError::TargetUnavailable);
    }
    let info = DestinationInfo(info_ptr);
    let mut media = Media {
        name: [0; 128],
        width: 0,
        length: 0,
        bottom: 0,
        left: 0,
        right: 0,
        top: 0,
    };
    let found = unsafe {
        cupsGetDestMediaBySize(
            http.0,
            dest.0,
            info.0,
            i32::from(params.width_mm) * 100,
            i32::from(params.height_mm) * 100,
            4,
            &mut media,
        )
    };
    if found == 0
        || media.name[0] == 0
        || media.name.last() != Some(&0)
        || (media.width - i32::from(params.width_mm) * 100).abs() > 50
        || (media.length - i32::from(params.height_mm) * 100).abs() > 50
    {
        return Err(HardwareError::UnsupportedMedia);
    }
    let media_name = unsafe { CStr::from_ptr(media.name.as_ptr()) };
    let scaling = match params.scaling {
        Scaling::ActualSize => c"none",
        Scaling::Fit => c"fit",
    };
    let supported = |key: &CStr, value: &CStr| unsafe {
        cupsCheckDestSupported(http.0, dest.0, info.0, key.as_ptr(), value.as_ptr()) != 0
    };
    if !supported(c"print-scaling", scaling) {
        return Err(HardwareError::UnsupportedMedia);
    }
    let mut options = Options(null_mut(), 0);
    options.add(c"media", media_name)?;
    options.add(c"print-scaling", scaling)?;
    if params.landscape {
        if !supported(c"orientation-requested", c"4") {
            return Err(HardwareError::UnsupportedMedia);
        }
        options.add(c"orientation-requested", c"4")?;
    }
    if params.copies > 1 {
        let copies =
            CString::new(params.copies.to_string()).map_err(|_| HardwareError::InvalidInput)?;
        if !supported(c"copies", &copies) {
            return Err(HardwareError::UnsupportedMedia);
        }
        options.add(c"copies", &copies)?;
    }
    if let Some(dpi) = params.dpi {
        let resolution =
            CString::new(format!("{dpi}dpi")).map_err(|_| HardwareError::InvalidInput)?;
        if !supported(c"printer-resolution", &resolution) {
            return Err(HardwareError::UnsupportedMedia);
        }
        options.add(c"printer-resolution", &resolution)?;
    }
    let title = CString::new(format!("Orbit Packtisch TEST {attempt_id}"))
        .map_err(|_| HardwareError::InvalidInput)?;
    let mut id = 0;
    let status = unsafe {
        cupsCreateDestJob(
            http.0,
            dest.0,
            info.0,
            &mut id,
            title.as_ptr(),
            options.1,
            options.0,
        )
    };
    // A successful substitution cannot be called a verified media match.
    if status != 0 || id <= 0 {
        return Err(if id > 0 || status < 0 {
            HardwareError::SpoolUnknown
        } else {
            HardwareError::SpoolRejected
        });
    }
    record(id.to_string()).map_err(|_| HardwareError::SpoolUnknown)?;
    let started = unsafe {
        cupsStartDestDocument(
            http.0,
            dest.0,
            info.0,
            id,
            title.as_ptr(),
            c"application/pdf".as_ptr(),
            0,
            null_mut(),
            1,
        )
    };
    if started != 100 {
        return Err(HardwareError::SpoolUnknown);
    }
    for chunk in bytes.chunks(16 * 1024) {
        if unsafe { cupsWriteRequestData(http.0, chunk.as_ptr().cast(), chunk.len()) } != 100 {
            return Err(HardwareError::SpoolUnknown);
        }
    }
    let finished = unsafe { cupsFinishDestDocument(http.0, dest.0, info.0) };
    if finished == 0 {
        Ok(PrintOutcome::Accepted)
    } else {
        Err(HardwareError::SpoolUnknown)
    }
}

#[repr(C)]
struct CupsJob {
    id: c_int,
    dest: *const c_char,
    title: *const c_char,
    user: *const c_char,
    format: *const c_char,
    state: c_int,
    size: c_int,
    priority: c_int,
    completed_time: i64,
    creation_time: i64,
    processing_time: i64,
}

unsafe extern "C" {
    fn cupsGetJobs2(
        http: *mut Http,
        jobs: *mut *mut CupsJob,
        name: *const c_char,
        my_jobs: c_int,
        which_jobs: c_int,
    ) -> c_int;
    fn cupsFreeJobs(count: c_int, jobs: *mut CupsJob);
}

pub(super) fn observed_job(name: &str, attempt_id: &str, spool_id: u32) -> HardwareResult<bool> {
    let http = LocalQueueConnection::open()?;
    let name = CString::new(name).map_err(|_| HardwareError::InvalidInput)?;
    let title = format!("Orbit Packtisch TEST {attempt_id}");
    let mut jobs = null_mut();
    let count = unsafe { cupsGetJobs2(http.0, &mut jobs, name.as_ptr(), 1, -1) };
    if count <= 0 || jobs.is_null() {
        return Ok(false);
    }
    let entries = unsafe { std::slice::from_raw_parts(jobs, count as usize) };
    let observed = entries.iter().any(|job| {
        job.id as u32 == spool_id
            && matches!(job.state, 5 | 9)
            && !job.title.is_null()
            && unsafe { CStr::from_ptr(job.title) }.to_bytes() == title.as_bytes()
    });
    unsafe {
        cupsFreeJobs(count, jobs);
    }
    Ok(observed)
}
