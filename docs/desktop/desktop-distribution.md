# Orbit Desktop distribution

The Packtisch app has distinct development, beta and stable bundle identities. The internal pilot follow-up targets `0.2.0-beta.2`, build 2, for Windows 11 25H2 x64 and macOS 15 Apple Silicon or later. Cargo, the frontend, Tauri, the registered heartbeat version and the release manifest use the same SemVer. macOS additionally records the numeric marketing and build versions.

## Private workflow

Provision the private distribution repository and grant read access only to approved testers. Keep the application and reusable workflow in the Orbit monorepo. Set `ORBIT_DESKTOP_APPROVED_SHA` in the private caller only after reviewing the exact source SHA. Restrict changes to the caller workflow and its approved SHA to the release owners. Copy this dispatcher into the private repository and replace the example ref with the reviewed 40-character workflow SHA:

```yaml
name: Internal Orbit Desktop pilot
on:
  workflow_dispatch:
    inputs:
      application: {type: choice, options: [packtisch], required: true}
      version: {type: string, required: true}
      channel: {type: choice, options: [beta], required: true}
      platform: {type: choice, options: [all, windows-x64, macos-arm64], required: true}
      source: {type: string, required: true}
permissions:
  contents: read
jobs:
  distribution:
    uses: eds-labs/eds-orbit/.github/workflows/orbit-desktop-release.yml@REVIEWED_WORKFLOW_SHA
    with:
      application: ${{ inputs.application }}
      version: ${{ inputs.version }}
      channel: ${{ inputs.channel }}
      platform: ${{ inputs.platform }}
      source: ${{ inputs.source }}
```

The reusable workflow rejects public callers and unapproved source revisions. It builds independently of Orbit Core and Web deployment. Download the two per-platform private Actions artifacts from the same run. Each artifact contains the installer, its final SHA-256, a release manifest and release notes. The workflow retains artifacts for 30 days. Archive approved evidence in the internal release record before expiry. A source build or an automatically produced CI artifact does not authorize distribution.

The first workflow mode is the approved controlled test mode. Its macOS bundle is ad-hoc signed and its Windows package is unsigned. The manifest states the trust level. The native Windows runner launches the production payload. **Install the NSIS package on an actual Windows 11 25H2 machine for acceptance.** The supported Windows version is newer than the build running on the Windows Server runner. The macOS workflow launches the app copied from the exact DMG. An exact-build test on the minimum supported macOS line remains required.

## Installation and data

Verify the SHA-256 against the authenticated artifact manifest. On Windows run the NSIS installer as the approved OS user and start Packtisch Beta from Start. The installer uses the existing WebView2 Evergreen runtime or downloads the Microsoft bootstrapper. Resolve restricted network access through the workstation administrator. On macOS open the DMG and drag Orbit Packtisch Beta to Applications. Use devices whose policies permit the selected trust level. Keep Gatekeeper, SmartScreen, quarantine and managed security policies intact.

For a manual beta upgrade, first complete or safely pause work and reconcile print attempts, close the app and install the higher beta. On macOS replace the existing Beta app in Applications. Recheck profile, access and print readiness before starting a new order. If changing an ad-hoc package causes a Keychain approval or credential failure, sign in again and have the administrator resolve and reissue device access as needed. For a failed upgrade keep journals and contact the release owner. An older client must support both the local schema and current server contract.

Remove the app from Applications on macOS, or use Installed Apps on Windows. The OS-user profile, credential store and print history are preserved. For deliberate cleanup first reconcile work, sign out, and have the administrator revoke the device. Have the workstation administrator remove the beta app data directory and that user's beta credential entries after confirming that no journal needs retention. Leave Development and Stable namespaces intact. Import Development device settings explicitly through the existing configuration export only. Confirm imported bindings and re-pair the Beta installation. Keep old credentials and pending print history in their original namespace.
