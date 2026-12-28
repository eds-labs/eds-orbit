use super::*;
use ::windows::{
    Data::Pdf::{PdfDocument, PdfPage, PdfPageRenderOptions},
    Graphics::Imaging::{
        BitmapAlphaMode, BitmapDecoder, BitmapPixelFormat, BitmapTransform, ColorManagementMode,
        ExifOrientationMode,
    },
    Storage::Streams::{DataWriter, InMemoryRandomAccessStream},
    Win32::{
        Foundation::POINT,
        Graphics::{
            Gdi::*,
            Printing::{
                ClosePrinter, DocumentPropertiesW, EnumPrintersW, GetPrinterW, OpenPrinterW,
                PRINTER_ENUM_CONNECTIONS, PRINTER_ENUM_LOCAL, PRINTER_HANDLE, PRINTER_INFO_2W,
            },
        },
        Storage::Xps::{
            AbortDoc, DC_PAPERS, DC_PAPERSIZE, DOCINFOW, DeviceCapabilitiesW, EndDoc, EndPage,
            StartDocW, StartPage,
        },
        System::WinRT::{RO_INIT_MULTITHREADED, RoInitialize, RoUninitialize},
    },
    core::{PCWSTR, PWSTR, w},
};

fn aligned_buffer(size: u32) -> HardwareResult<Vec<usize>> {
    if size == 0 || size > 8 * 1024 * 1024 {
        return Err(HardwareError::SpoolRejected);
    }
    Ok(vec![
        0;
        (size as usize).div_ceil(std::mem::size_of::<usize>())
    ])
}

pub(super) fn queues() -> HardwareResult<Vec<String>> {
    let mut needed = 0;
    let mut count = 0;
    let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
    let _ = unsafe { EnumPrintersW(flags, PCWSTR::null(), 2, None, &mut needed, &mut count) };
    if needed == 0 {
        return Ok(Vec::new());
    }
    let mut storage = aligned_buffer(needed)?;
    let bytes = unsafe {
        std::slice::from_raw_parts_mut(
            storage.as_mut_ptr().cast(),
            storage.len() * size_of::<usize>(),
        )
    };
    unsafe {
        EnumPrintersW(
            flags,
            PCWSTR::null(),
            2,
            Some(bytes),
            &mut needed,
            &mut count,
        )
    }
    .map_err(pre_submit)?;
    if count as usize > bytes.len() / size_of::<PRINTER_INFO_2W>() {
        return Err(HardwareError::SpoolRejected);
    }
    let queues = unsafe {
        std::slice::from_raw_parts(storage.as_ptr().cast::<PRINTER_INFO_2W>(), count as usize)
    };
    Ok(queues
        .iter()
        .filter_map(|queue| {
            if queue.pPrinterName.is_null()
                || queue.pPortName.is_null()
                || queue.pDriverName.is_null()
            {
                return None;
            }
            let port = unsafe { queue.pPortName.to_string() }
                .ok()?
                .to_ascii_uppercase();
            let driver = unsafe { queue.pDriverName.to_string() }
                .ok()?
                .to_ascii_uppercase();
            let name = unsafe { queue.pPrinterName.to_string() }.ok()?;
            // These drivers may ask for a filename or recipient outside our UI.
            let interactive = port
                .split(',')
                .any(|port| matches!(port.trim(), "FILE:" | "PORTPROMPT:" | "FAX:" | "XPSPORT:"))
                || driver.contains("PRINT TO PDF")
                || driver.contains("XPS DOCUMENT WRITER")
                || driver == "FAX";
            (!interactive && valid_label(&name, 256)).then_some(name)
        })
        .take(256)
        .collect())
}

struct PrinterHandle(PRINTER_HANDLE);
impl Drop for PrinterHandle {
    fn drop(&mut self) {
        let _ = unsafe { ClosePrinter(self.0) };
    }
}
struct DeviceContext(HDC);
impl Drop for DeviceContext {
    fn drop(&mut self) {
        let _ = unsafe { DeleteDC(self.0) };
    }
}
struct WinRt;
impl Drop for WinRt {
    fn drop(&mut self) {
        unsafe {
            RoUninitialize();
        }
    }
}
struct PendingDocument(HDC, bool);
impl Drop for PendingDocument {
    fn drop(&mut self) {
        if self.1 {
            unsafe {
                AbortDoc(self.0);
            }
        }
    }
}

fn pre_submit<T>(_: T) -> HardwareError {
    HardwareError::SpoolRejected
}

fn matching_stock(printer: PRINTER_HANDLE, name: PCWSTR, params: &PrintParameters) -> Option<i16> {
    let mut needed = 0;
    let _ = unsafe { GetPrinterW(printer, 2, None, &mut needed) };
    if needed < size_of::<PRINTER_INFO_2W>() as u32 {
        return None;
    }
    let mut storage = aligned_buffer(needed).ok()?;
    let bytes = unsafe {
        std::slice::from_raw_parts_mut(
            storage.as_mut_ptr().cast(),
            storage.len() * size_of::<usize>(),
        )
    };
    unsafe { GetPrinterW(printer, 2, Some(bytes), &mut needed) }.ok()?;
    let printer_info = unsafe { &*storage.as_ptr().cast::<PRINTER_INFO_2W>() };
    let port = PCWSTR(printer_info.pPortName.0);
    let count = unsafe { DeviceCapabilitiesW(name, port, DC_PAPERS, None, None) };
    let sizes = unsafe { DeviceCapabilitiesW(name, port, DC_PAPERSIZE, None, None) };
    if count <= 0 || count != sizes || count > 512 {
        return None;
    }
    let mut ids = [0u16; 512];
    let mut dimensions = [POINT::default(); 512];
    let ids_read =
        unsafe { DeviceCapabilitiesW(name, port, DC_PAPERS, Some(PWSTR(ids.as_mut_ptr())), None) };
    let sizes_read = unsafe {
        DeviceCapabilitiesW(
            name,
            port,
            DC_PAPERSIZE,
            Some(PWSTR(dimensions.as_mut_ptr().cast())),
            None,
        )
    };
    if ids_read != count || sizes_read != count {
        return None;
    }

    ids.into_iter()
        .zip(dimensions)
        .take(count as usize)
        .find_map(|(id, size)| {
            let fits = (size.x - i32::from(params.width_mm) * 10).abs() <= 3
                && (size.y - i32::from(params.height_mm) * 10).abs() <= 3;
            fits.then_some(id as i16)
        })
}

pub(super) fn submit(
    name: &str,
    attempt_id: &str,
    params: &PrintParameters,
    bytes: &[u8],
    mut record: impl FnMut(String) -> HardwareResult<()>,
) -> HardwareResult<PrintOutcome> {
    let name: Vec<_> = name.encode_utf16().chain([0]).collect();
    let name = PCWSTR(name.as_ptr());
    let mut handle = PRINTER_HANDLE::default();
    unsafe { OpenPrinterW(name, &mut handle, None) }.map_err(pre_submit)?;
    let handle = PrinterHandle(handle);

    let size = unsafe { DocumentPropertiesW(None, handle.0, name, None, None, 0) };
    if size < size_of::<DEVMODEW>() as i32 {
        return Err(HardwareError::UnsupportedMedia);
    }
    let mut input = aligned_buffer(size as u32)?;
    let input = input.as_mut_slice();
    let mut output = aligned_buffer(size as u32)?;
    let proposed = input.as_mut_ptr().cast::<DEVMODEW>();
    let accepted = output.as_mut_ptr().cast::<DEVMODEW>();
    let read =
        unsafe { DocumentPropertiesW(None, handle.0, name, Some(proposed), None, DM_OUT_BUFFER.0) };
    if read != 1 {
        return Err(HardwareError::SpoolRejected);
    }
    let mode = unsafe { &mut *proposed };
    let paper = matching_stock(handle.0, name, params).or_else(|| {
        (params.width_mm == 210 && params.height_mm == 297).then_some(DMPAPER_A4 as i16)
    });
    let supports_scale = mode.dmFields.contains(DM_SCALE);
    mode.dmFields |= DM_PAPERSIZE | DM_ORIENTATION | DM_COPIES;
    if paper.is_none() {
        mode.dmFields |= DM_PAPERWIDTH | DM_PAPERLENGTH;
    } else {
        mode.dmFields &= !(DM_PAPERWIDTH | DM_PAPERLENGTH);
    }
    let fields = unsafe { &mut mode.Anonymous1.Anonymous1 };
    fields.dmOrientation = if params.landscape { 2 } else { 1 };
    fields.dmPaperSize = paper.unwrap_or(DMPAPER_USER as i16);
    if supports_scale {
        fields.dmScale = 100;
    }
    fields.dmPaperWidth = (params.width_mm * 10) as i16;
    fields.dmPaperLength = (params.height_mm * 10) as i16;
    fields.dmCopies = i16::from(params.copies);
    if let Some(dpi) = params.dpi {
        mode.dmFields |= DM_PRINTQUALITY | DM_YRESOLUTION;
        fields.dmPrintQuality = dpi as i16;
        mode.dmYResolution = dpi as i16;
    }
    let merged = unsafe {
        DocumentPropertiesW(
            None,
            handle.0,
            name,
            Some(accepted),
            Some(proposed),
            (DM_IN_BUFFER | DM_OUT_BUFFER).0,
        )
    };
    if merged != 1 {
        return Err(HardwareError::UnsupportedMedia);
    }
    let mode = unsafe { &*accepted };
    let fields = unsafe { mode.Anonymous1.Anonymous1 };
    if (params.copies > 1
        && (!mode.dmFields.contains(DM_COPIES) || fields.dmCopies != i16::from(params.copies)))
        || (supports_scale && fields.dmScale != 100 && fields.dmScale != 0)
    {
        return Err(HardwareError::UnsupportedMedia);
    }

    let dc = unsafe { CreateDCW(w!("WINSPOOL"), name, PCWSTR::null(), Some(accepted)) };
    if dc.is_invalid() {
        return Err(HardwareError::SpoolRejected);
    }
    let dc = DeviceContext(dc);
    let caps = |index| unsafe { GetDeviceCaps(Some(dc.0), index) };
    let (dpi_x, dpi_y) = (caps(LOGPIXELSX), caps(LOGPIXELSY));
    let (physical_w, physical_h) = (caps(PHYSICALWIDTH), caps(PHYSICALHEIGHT));
    let (printable_w, printable_h) = (caps(HORZRES), caps(VERTRES));
    let (mw, mh) = if params.landscape {
        (params.height_mm, params.width_mm)
    } else {
        (params.width_mm, params.height_mm)
    };
    if dpi_x <= 0
        || dpi_y <= 0
        || printable_w <= 0
        || printable_h <= 0
        || (f64::from(physical_w) * 25.4 / f64::from(dpi_x) - f64::from(mw)).abs() > 0.8
        || (f64::from(physical_h) * 25.4 / f64::from(dpi_y) - f64::from(mh)).abs() > 0.8
        || params
            .dpi
            .is_some_and(|dpi| dpi_x != i32::from(dpi) || dpi_y != i32::from(dpi))
    {
        return Err(HardwareError::UnsupportedMedia);
    }

    let render_dpi = params
        .dpi
        .map(i32::from)
        .unwrap_or(dpi_x.min(dpi_y).min(300))
        .min(600);
    let width = (f64::from(mw) * f64::from(render_dpi) / 25.4).round() as u32;
    let height = (f64::from(mh) * f64::from(render_dpi) / 25.4).round() as u32;
    if u64::from(width) * u64::from(height) > 40_000_000 {
        return Err(HardwareError::UnsupportedMedia);
    }
    let pixels = render(bytes, width, height)?;
    let (x, y, target_w, target_h) = match params.scaling {
        Scaling::ActualSize => (
            -caps(PHYSICALOFFSETX),
            -caps(PHYSICALOFFSETY),
            physical_w,
            physical_h,
        ),
        Scaling::Fit => {
            let ratio = (f64::from(printable_w) / f64::from(physical_w))
                .min(f64::from(printable_h) / f64::from(physical_h));
            let w = (f64::from(physical_w) * ratio).round() as i32;
            let h = (f64::from(physical_h) * ratio).round() as i32;
            ((printable_w - w) / 2, (printable_h - h) / 2, w, h)
        }
    };
    let bitmap = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width as i32,
            biHeight: -(height as i32),
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        },
        ..Default::default()
    };
    let title: Vec<_> = format!("Orbit Packtisch TEST {attempt_id}")
        .encode_utf16()
        .chain([0])
        .collect();
    let doc = DOCINFOW {
        cbSize: size_of::<DOCINFOW>() as i32,
        lpszDocName: PCWSTR(title.as_ptr()),
        ..Default::default()
    };
    let id = unsafe { StartDocW(dc.0, &doc) };
    if id <= 0 {
        return Err(HardwareError::SpoolUnknown);
    }
    let mut document = PendingDocument(dc.0, true);
    record(id.to_string()).map_err(|_| HardwareError::SpoolUnknown)?;
    if unsafe { StartPage(dc.0) } <= 0 {
        return Err(HardwareError::SpoolUnknown);
    }
    let rows = unsafe {
        StretchDIBits(
            dc.0,
            x,
            y,
            target_w,
            target_h,
            0,
            0,
            width as i32,
            height as i32,
            Some(pixels.as_ptr().cast()),
            &bitmap,
            DIB_RGB_COLORS,
            SRCCOPY,
        )
    };
    if rows <= 0 || unsafe { EndPage(dc.0) } <= 0 || unsafe { EndDoc(dc.0) } <= 0 {
        return Err(HardwareError::SpoolUnknown);
    }
    document.1 = false;
    Ok(PrintOutcome::Accepted)
}

fn render(bytes: &[u8], width: u32, height: u32) -> HardwareResult<Vec<u8>> {
    unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.map_err(pre_submit)?;
    let _apartment = WinRt;
    let pdf = load_single_page_pdf(bytes)?;
    let page = pdf.GetPage(0).map_err(pre_submit)?;
    render_page(&page, width, height)
}

fn load_single_page_pdf(bytes: &[u8]) -> HardwareResult<PdfDocument> {
    let source = InMemoryRandomAccessStream::new().map_err(pre_submit)?;
    let writer = DataWriter::CreateDataWriter(&source).map_err(pre_submit)?;
    writer.WriteBytes(bytes).map_err(pre_submit)?;
    writer
        .StoreAsync()
        .map_err(pre_submit)?
        .join()
        .map_err(pre_submit)?;
    writer.DetachStream().map_err(pre_submit)?;
    source.Seek(0).map_err(pre_submit)?;
    let pdf = PdfDocument::LoadFromStreamAsync(&source)
        .map_err(pre_submit)?
        .join()
        .map_err(pre_submit)?;
    if pdf.PageCount().map_err(pre_submit)? != 1 {
        return Err(HardwareError::InvalidInput);
    }
    Ok(pdf)
}

fn render_page(page: &PdfPage, width: u32, height: u32) -> HardwareResult<Vec<u8>> {
    let options = PdfPageRenderOptions::new().map_err(pre_submit)?;
    options.SetDestinationWidth(width).map_err(pre_submit)?;
    options.SetDestinationHeight(height).map_err(pre_submit)?;
    let bitmap = InMemoryRandomAccessStream::new().map_err(pre_submit)?;
    page.RenderWithOptionsToStreamAsync(&bitmap, &options)
        .map_err(pre_submit)?
        .join()
        .map_err(pre_submit)?;
    bitmap.Seek(0).map_err(pre_submit)?;
    let decoder = BitmapDecoder::CreateAsync(&bitmap)
        .map_err(pre_submit)?
        .join()
        .map_err(pre_submit)?;
    if decoder.PixelWidth().map_err(pre_submit)? != width
        || decoder.PixelHeight().map_err(pre_submit)? != height
    {
        return Err(HardwareError::UnsupportedMedia);
    }
    let transform = BitmapTransform::new().map_err(pre_submit)?;
    let data = decoder
        .GetPixelDataTransformedAsync(
            BitmapPixelFormat::Bgra8,
            BitmapAlphaMode::Ignore,
            &transform,
            ExifOrientationMode::IgnoreExifOrientation,
            ColorManagementMode::DoNotColorManage,
        )
        .map_err(pre_submit)?
        .join()
        .map_err(pre_submit)?;
    let pixels = data.DetachPixelData().map_err(pre_submit)?;
    if pixels.len() != width as usize * height as usize * 4 {
        return Err(HardwareError::SpoolRejected);
    }
    Ok(pixels.to_vec())
}

pub(super) fn observed_job(name: &str, attempt_id: &str, spool_id: u32) -> HardwareResult<bool> {
    use ::windows::Win32::Graphics::Printing::{
        GetJobW, JOB_INFO_1W, JOB_STATUS_COMPLETE, JOB_STATUS_PRINTED, JOB_STATUS_PRINTING,
    };
    let name: Vec<_> = name.encode_utf16().chain([0]).collect();
    let mut handle = PRINTER_HANDLE::default();
    unsafe { OpenPrinterW(PCWSTR(name.as_ptr()), &mut handle, None) }.map_err(pre_submit)?;
    let handle = PrinterHandle(handle);
    let mut needed = 0;
    let _ = unsafe { GetJobW(handle.0, spool_id, 1, None, &mut needed) };
    if needed < size_of::<JOB_INFO_1W>() as u32 {
        return Ok(false);
    }
    let mut buffer = aligned_buffer(needed)?;
    let bytes = unsafe {
        std::slice::from_raw_parts_mut(
            buffer.as_mut_ptr().cast(),
            buffer.len() * size_of::<usize>(),
        )
    };
    let ok = unsafe { GetJobW(handle.0, spool_id, 1, Some(bytes), &mut needed) }.as_bool();
    if !ok {
        return Ok(false);
    }
    let job = unsafe { &*buffer.as_ptr().cast::<JOB_INFO_1W>() };
    let title = format!("Orbit Packtisch TEST {attempt_id}");
    Ok(job.JobId == spool_id
        && job.Status & (JOB_STATUS_COMPLETE | JOB_STATUS_PRINTED | JOB_STATUS_PRINTING) != 0
        && !job.pDocument.is_null()
        && unsafe { job.pDocument.to_string() }.ok().as_deref() == Some(&title))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hardware::printing::test_artifact;

    #[test]
    #[ignore = "requires PDFs captured from the isolated Windows IPP test queue"]
    fn windows_capture_preserves_media_and_content() {
        let directory = std::path::PathBuf::from(
            std::env::var_os("ORBIT_AP02_CAPTURE_DIR").expect("isolated IPP capture directory"),
        );
        unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.unwrap();
        let _apartment = WinRt;
        for (index, kind) in [DocumentType::OtherA4, DocumentType::ShippingLabel]
            .into_iter()
            .enumerate()
        {
            let parameters = PrintParameters::for_document(kind);
            let captured =
                std::fs::read(directory.join(format!("job-{}.spool", index + 1))).unwrap();
            let pdf =
                load_single_page_pdf(&captured).expect("a single PDF page from the Windows queue");
            let page = pdf.GetPage(0).unwrap();
            let size = page.Size().unwrap();
            let (width_mm, height_mm) = (
                f64::from(size.Width) * 25.4 / 96.0,
                f64::from(size.Height) * 25.4 / 96.0,
            );
            assert!(
                (width_mm - f64::from(parameters.width_mm)).abs() <= 0.8
                    && (height_mm - f64::from(parameters.height_mm)).abs() <= 0.8,
                "{kind:?} substituted stock: {width_mm:.2} x {height_mm:.2} mm"
            );

            let expected = load_single_page_pdf(&test_artifact(kind, &parameters)).unwrap();
            let expected_page = expected.GetPage(0).unwrap();
            let width = u32::from(parameters.width_mm) * 4;
            let height = u32::from(parameters.height_mm) * 4;
            let reference = dark_pixels(&render_page(&expected_page, width, height).unwrap());
            let actual = dark_pixels(&render_page(&page, width, height).unwrap());
            // Check the page frame, header, and barcode bars independently.
            // Bounding the matching distance rejects content translated or scaled by the driver.
            assert_region(
                &reference,
                &actual,
                width as usize,
                (0, 0, width, height),
                kind,
                "page",
            );
            assert_region(
                &reference,
                &actual,
                width as usize,
                (12, 16, 280, 44),
                kind,
                "test marker",
            );
            assert_region(
                &reference,
                &actual,
                width as usize,
                (16, height - 84, 88, height - 32),
                kind,
                "barcode bars",
            );
            println!(
                "Captured {kind:?}: {width_mm:.2} x {height_mm:.2} mm, frame, test marker and barcode bars verified"
            );
        }
    }

    fn dark_pixels(bgra: &[u8]) -> Vec<bool> {
        bgra.chunks_exact(4)
            .map(|p| p[0].max(p[1]).max(p[2]) < 170)
            .collect()
    }

    fn assert_region(
        expected: &[bool],
        observed: &[bool],
        width: usize,
        bounds: (u32, u32, u32, u32),
        kind: DocumentType,
        label: &str,
    ) {
        let (left, top, right, bottom) = bounds;
        for (reference, counterpart) in [(expected, observed), (observed, expected)] {
            let mut ink = 0;
            let mut matches = 0;
            for y in top as usize..bottom as usize {
                for x in left as usize..right as usize {
                    if !reference[y * width + x] {
                        continue;
                    }
                    ink += 1;
                    let nearby = (y.saturating_sub(3)..=(y + 3).min(reference.len() / width - 1))
                        .any(|row| {
                            (x.saturating_sub(3)..=(x + 3).min(width - 1))
                                .any(|col| counterpart[row * width + col])
                        });
                    matches += usize::from(nearby);
                }
            }
            assert!(
                ink >= 30 && matches * 100 >= 90 * ink,
                "{kind:?} {label}: {matches} of {ink} ink pixels match within 0.75 mm"
            );
        }
    }
}
