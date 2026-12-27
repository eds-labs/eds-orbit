# Packtisch device management

AP DESKTOP 02 extends the [AP01 foundation](packtisch-foundation.md). It uses the hardware ports in `packages/desktop-core`, the Device Manager in `native/desktop-core` and the explicitly granted hardware command in `apps/desktop-packtisch`. The app uses sample orders and synthetic document fixtures. See [ADR 0032](../adr/0032-warehouse-execution-boundary.md) for packing and print ownership.

## Set up a local workstation

Open **Geräteeinstellungen** from Packtisch. Under **Barcodescanner**, **Paketwaagen** or **Drucker**, search for available interfaces, add a named device, select a profile and approve the specific interface. Device and document assignments live on the workstation. Configure the printer per document under **Dokumentzuordnungen**. **Geräteprofile** supports JSON import and export and creates a new revision when an operator edits a profile. The workstation export includes profile revisions and document settings without device bindings, station identifiers or past print attempts. Import preserves current printer bindings and validates the incoming settings against those printers. The diagnostics view and its synthetic test actions work with Orbit Core disconnected.

- A keyboard-wedge scanner uses the explicitly focused scan field. Configure the scanner and profile to agree on Enter or Tab, prefix and any reversible GS1 separator representation. The OS delivers keyboard-wedge events as ordinary keystrokes, so this mode cannot identify individual physical keyboards. Use serial for a separately identified input stream.
- For a serial device select an OS-listed COM or TTY interface. The standard scanner profiles process framed ASCII or UTF-8 data. The generic scale profiles accept a decimal weight with an optional `g` or `kg` suffix, optional `ST` or `US` prefix, and `OL` for overload. The polled profile sends the fixed `W\r\n` query. Other device protocols require a separately implemented native adapter. A USB identity is reused only when the reported fingerprint is unique.
- Packtisch shows a live scale reading in kg. Reconnect and device faults invalidate a stale reading. The next-stable-reading action applies once to the active parcel. The live display does not update a weight already attached to the parcel.
- For an OS printer, approve the installed queue and choose supported stock and settings. Test labels use original size. The native app produces the sample documents and never accepts arbitrary PDF files, ZPL inputs or output addresses from the renderer. The separate ZPL profile uses the simulated adapter.

## Local contracts and recovery

The native Device Manager owns activated profile revisions, device bindings, per-device lifecycle and timestamped observations. The app reads bounded ordered events with a cursor. Changing the underlying connection invalidates its generation. A fresh scan gets a new observation ID even when its text matches the preceding scan. The pack draft applies observations sequentially. In AP01, the draft exists only as a demonstration. Productive scan validation, shipments and inventory movements remain in ERP.

Settings and the print journal are in a versioned SQLite database in the app-local data directory. Development and bundled apps use separate directories. Browser preview uses its own synthetic ports and storage. Profile import validates version, field types and transport combinations before writing. A corrupt settings record can restore the prior configuration or the demo defaults. Recovered native bindings are disabled until confirmed. The device settings reset does not delete print history. If the journal cannot be opened, the app still opens and the hardware actions show a storage error.

A print request creates a stable job and an immutable artifact digest before a serialized dispatcher starts a recorded attempt. A restarted app can run work that was still waiting. An attempt that was submitting or had a spool ID without a recorded completion remains unknown after restart. A queue lookup can confirm an exact native job by its queue, ID and attempt name when the spooler still exposes it. An operator can record how the outcome was checked. A deliberate reprint gets a new attempt ID and a reason and reuses the same fixture bytes. An OS acceptance receipt establishes spooler submission. The virtual test proves captured output. Real-page confirmation requires separate evidence.

## Security and rollback

Local app capabilities grant a named device command only to the bundled main WebView and its approved development origin. The native payload uses a closed command set, type and length checks, scoped device IDs, bounded workers and no general shell, socket, path or URL action. Built-in simulated and physical modes remain visible. Credentials, customer documents, raw scans, free-text print reasons and device addresses are excluded from the diagnostic export. All configured targets are local OS resources approved in settings. The scheduler may use its own configured network transport.

Test changes in the isolated worktree with fixtures and an explicitly temporary queue. Stop or disable an affected device adapter to recover. Keep the existing app data directory and journal for inspection. Reconcile ambiguous attempts before resubmitting. A build downgrade must use a supported local database schema. Never replace an active journal with an older backup to resume printing. Productive deployment, station enrollment, artifact upload and carrier calls require their own work and approval.

## Platform acceptance

| Path                          | Windows x64                                                                                                                                                              | macOS ARM64                                                                                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keyboard wedge                | WebView and foreground capture. Scans are logical input until the physical scanner is checked.                                                                           | WebKit and the packaged WKWebView fixture.                                                                                                         |
| Serial discovery and protocol | COM adapter compiled for the MSVC target. Native round-trip requires a test COM device.                                                                                  | Native serial adapter reads split and consecutive frames through a real pseudo-terminal.                                                           |
| PDF OS queue                  | WinRT PDF rasterizer and GDI to an installed virtual IPP queue. Captured pages matched A4 and 100 × 150 mm stock, with the expected frame, test marker and barcode bars. | System CUPS to a local virtual IPP queue. One 210 × 297 mm page and one 100 × 150 mm page were captured byte-for-byte, with distinct CUPS job IDs. |
| ZPL                           | Simulation.                                                                                                                                                              | Simulation.                                                                                                                                        |
| Raw HID and TCP               | Adapter extension boundaries. Physical protocol and compatibility to be established in AP02.H if needed.                                                                 | Same.                                                                                                                                              |
| Linux and other architectures | No AP02 acceptance evidence. Shared contracts leave room for future adapters.                                                                                            | Same.                                                                                                                                              |

On December 27, 2026, the Windows x64 runner verified captured pages measuring 209.97 × 297.01 mm and 99.99 × 150.03 mm. Both matched the original test artwork after rendering. The Windows native WebView smoke and the Web/Core and Analytics container builds also passed on `dccd575d`. The macOS ARM64 queue proof was repeated locally with matching job titles and byte-identical PDFs. [Windows job log](https://github.com/eds-labs/eds-orbit/actions/runs/52126678729/job/161183803595) · [Container job log](https://github.com/eds-labs/eds-orbit/actions/runs/52126678729/job/161183803304)

Both platforms need the [virtual queue test](../../native/desktop-core/tests/virtual_queue.rs) to pass with observed captured output. Run it on an isolated workstation or in the manually triggered **Orbit Packtisch** workflow with `virtual_print=true`. The fixture binds loopback and captures only synthetic documents in a temporary directory. The workstation runner creates and removes a unique test queue. It may need permission to install the test queue. The app itself uses the standard signed-in OS account.

```sh
cargo test --locked --workspace
pnpm --filter @orbit/desktop-packtisch lint
pnpm --filter @orbit/desktop-packtisch test
pnpm --filter @orbit/desktop-packtisch build
pnpm --filter @orbit/desktop-packtisch test:browser
python3 apps/desktop-packtisch/tests/run-virtual-print.py
```

On Windows use `python` for the last command and run from a native x64 MSVC environment. Windows proof additionally needs the Windows Print Spooler and the inbox IPP driver. The capture matches the spool job title to the local attempt ID. On macOS it verifies the submitted PDF's bytes and media box. On Windows it renders the driver-generated PDF and checks page dimensions and artwork against the fixture. The app excludes known interactive file and fax queues. Driver-specific behavior, actual label readability and physical dimensions belong in AP02.H. Until then, record device profiles as conceptual, implemented, simulated or OS-tested based on their actual evidence.

## Follow-up to packing

AP PACK 01 owns enrollment, entitlement and the server lease, claim, acknowledgment and immutable label binding. It receives the local job, attempt, printer, artifact and spooler evidence contracts from AP02. A future Print Agent can use the same job envelope and adapter responsibilities. AP PACK 02 owns the complete pack workflow and consumes independent hardware status and observations. AP PACK 03 owns inventory rules for lot, serial number and best-before date. AP02.H adds real hardware and drivers, physical evidence and the decision about direct TCP ZPL.

Windows uses the existing `windows` bindings for PDF, WinRT imaging and GDI. macOS links the public system CUPS APIs. Native serial uses the disclosed MPL-2.0 `serialport` dependency. The settings and print journal use MIT `rusqlite` with bundled SQLite on both native architectures. No added runtime is required in the Web, Core or Analytics containers.
