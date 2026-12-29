use orbit_desktop_core::hardware::*;
use std::time::{Duration, Instant};

#[test]
#[ignore = "requires an isolated OS queue that captures only synthetic PDFs"]
fn virtual_queue_accepts_a4_and_label() {
    let queue =
        std::env::var("ORBIT_AP02_TEST_QUEUE").expect("set the name of the isolated virtual queue");
    assert!(
        queue.starts_with("OrbitAP02-")
            && queue
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
    );
    let root = std::env::temp_dir().join(format!("orbit-ap02-test-{}", uuid::Uuid::new_v4()));
    let manager = DeviceManager::open(&root).expect("open an isolated print journal");
    let target = manager
        .discover()
        .expect("enumerate OS queues")
        .into_iter()
        .find(|candidate| candidate.transport == Transport::OsQueue && candidate.name == queue)
        .expect("the exact virtual OS queue must exist and allow dialog-free submission");
    let config = manager.snapshot(None).unwrap().config;
    manager
        .configure(
            config.revision,
            ConfigChange::Device {
                device: InstalledDevice {
                    id: "virtual-queue".into(),
                    name: queue.clone(),
                    profile_id: "builtin-os-pdf".into(),
                    profile_version: 1,
                    target_id: Some(target.id),
                    enabled: true,
                },
            },
        )
        .unwrap();

    let capture_dir = std::env::var_os("ORBIT_AP02_CAPTURE_DIR").map(std::path::PathBuf::from);
    for (index, kind) in [DocumentType::OtherA4, DocumentType::ShippingLabel]
        .into_iter()
        .enumerate()
    {
        let request_id = uuid::Uuid::new_v4().simple().to_string();
        let initial = manager
            .test_print(request_id.clone(), kind, Some("virtual-queue".into()), None)
            .unwrap();
        let deadline = Instant::now() + Duration::from_secs(30);
        loop {
            let snapshot = manager.snapshot(None).unwrap();
            let attempt = snapshot
                .attempts
                .iter()
                .find(|attempt| attempt.id == initial.id)
                .unwrap();
            if !matches!(
                attempt.state,
                PrintOutcome::Waiting | PrintOutcome::Submitting | PrintOutcome::Submitted
            ) {
                assert_eq!(
                    attempt.state,
                    PrintOutcome::Accepted,
                    "{kind:?}: {attempt:?}"
                );
                assert!(
                    attempt.spool_id.is_some(),
                    "an OS queue receipt is required"
                );
                assert_eq!(
                    manager
                        .test_print(request_id, kind, Some("virtual-queue".into()), None)
                        .unwrap()
                        .id,
                    initial.id
                );
                if let Some(directory) = &capture_dir {
                    std::fs::write(
                        directory.join(format!("receipt-{}.json", index + 1)),
                        serde_json::to_vec(attempt).unwrap(),
                    )
                    .expect("save the attempt receipt for the isolated capture comparison");
                }
                println!(
                    "{kind:?} accepted with OS job {} and artifact {}",
                    attempt.spool_id.as_deref().unwrap(),
                    attempt.artifact_sha256
                );
                break;
            }
            assert!(
                Instant::now() < deadline,
                "timed out waiting for {kind:?}: {attempt:?}"
            );
            std::thread::sleep(Duration::from_millis(100));
        }
    }

    if let Some(directory) = capture_dir {
        use sha2::{Digest, Sha256};
        let deadline = Instant::now() + Duration::from_secs(10);
        let path = directory.join("job-1.spool");
        while !path.exists() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(100));
        }
        let bytes = std::fs::read(path)
            .expect("capture a synthetic PDF before testing the authorized path");
        let digest = Sha256::digest(&bytes)
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>();
        let params = PrintParameters::for_document(DocumentType::DeliveryNote);
        let revision = manager.snapshot(None).unwrap().config.revision;
        manager
            .configure(
                revision,
                ConfigChange::Route {
                    route: PrintRoute {
                        document_type: DocumentType::DeliveryNote,
                        device_id: "virtual-queue".into(),
                        parameters: params.clone(),
                    },
                },
            )
            .unwrap();
        let request_id = uuid::Uuid::new_v4().simple().to_string();
        let receipt = manager
            .submit_approved_pdf(
                request_id.clone(),
                &queue,
                DocumentType::DeliveryNote,
                params.clone(),
                &bytes,
                &digest,
            )
            .unwrap();
        assert_eq!(receipt.state, PrintOutcome::Accepted);
        assert!(receipt.spool_id.is_some());
        let replay = manager
            .submit_approved_pdf(
                request_id,
                &queue,
                DocumentType::DeliveryNote,
                params,
                &bytes,
                &digest,
            )
            .unwrap();
        assert_eq!(receipt, replay);
        assert_eq!(
            manager.reprint(
                &receipt.id,
                uuid::Uuid::new_v4().simple().to_string(),
                "Fixture".into()
            ),
            Err(HardwareError::ReconciliationRequired),
        );
        println!("Authorized PDF submitted and replayed as one OS job.");
    }

    drop(manager);
    for _ in 0..10 {
        if std::fs::remove_dir_all(&root).is_ok() {
            break;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}
