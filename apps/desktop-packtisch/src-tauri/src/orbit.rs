use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use orbit_desktop_core::profile::{Appearance, ProfileStore, WorkstationProfile};
use reqwest::{Method, blocking::Client, redirect::Policy};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, SocketAddrV4, TcpListener};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{Manager, Runtime, State, Url};
use uuid::Uuid;

type Result<T> = std::result::Result<T, String>;
const CLIENT_ID: &str = "orbit-packtisch";
const TOKEN_PATH: &str = "/api/packtisch-auth/oauth2/token";
const REVOKE_PATH: &str = "/api/packtisch-auth/oauth2/revoke";
const CALLBACK_PATH: &str = "/packtisch/callback";

pub(crate) struct OrbitState(Arc<Mutex<Result<RuntimeState>>>);

struct RuntimeState {
    store: ProfileStore,
    session: Option<Session>,
    bundle_id: String,
}

struct Session {
    origin: Url,
    profile_id: Uuid,
    project: Option<Uuid>,
    bundle_id: String,
    client: Client,
    access: String,
    expires_at: Instant,
    compatible_until: Instant,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Compatibility {
    product: String,
    server_version: String,
    protocol: Protocol,
    min_desktop_version: String,
}

#[derive(Deserialize, Serialize)]
struct Protocol {
    min: u32,
    max: u32,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ScanRecovery {
    id: Uuid,
    request_id: Uuid,
    revision: u32,
    generation: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    unsent: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    operation: Option<RecoveryOperation>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
enum RecoveryOperation {
    Move,
}

#[derive(Deserialize)]
struct Tokens {
    access_token: String,
    refresh_token: String,
    expires_in: u64,
}

#[derive(Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum Request {
    Profile,
    Probe {
        server: String,
    },
    SignIn {
        server: String,
    },
    Resume,
    SignOut,
    ClearProfile,
    Projects {
        cursor: Option<Uuid>,
    },
    SelectProject {
        project_id: Uuid,
    },
    FinishHardware,
    Appearance {
        mode: Appearance,
    },
    ScanRecoveries,
    SaveScanRecovery {
        session_id: Uuid,
        entry: Option<ScanRecovery>,
    },
    Enroll {
        station_id: Uuid,
        activation: String,
    },
    Context,
    Heartbeat,
    Recoveries,
    Orders {
        cursor: Option<String>,
        query: Option<String>,
    },
    Order {
        id: Uuid,
    },
    Image {
        task_id: Uuid,
        article_id: Uuid,
    },
    Packaging,
    PackagingMaterial {
        id: Uuid,
        item_id: Option<Uuid>,
    },
    Claim {
        task_id: Uuid,
    },
    ClaimBarcode {
        barcode: String,
    },
    Session {
        id: Uuid,
        observation_id: Option<Uuid>,
    },
    Action {
        id: Uuid,
        input: Value,
    },
    Resolve {
        id: Uuid,
        input: Value,
    },
    Shipments {
        id: Uuid,
    },
    PrepareShipment {
        id: Uuid,
        piece_id: Uuid,
        packaging_reviewed: bool,
    },
    Handover {
        id: Uuid,
        input: Value,
    },
    QueuePrint {
        input: Value,
    },
    Print {
        id: Uuid,
        request_id: Uuid,
    },
    Reprint {
        id: Uuid,
        input: Value,
    },
}

fn origin(server: &str) -> Result<Url> {
    let url = Url::parse(server).map_err(|_| "PACKTISCH_ORIGIN_INVALID".to_owned())?;
    let local = cfg!(all(debug_assertions, not(feature = "distribution")))
        && url.scheme() == "http"
        && url.host_str() == Some("127.0.0.1");
    if (url.scheme() != "https" && !local)
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != "/"
    {
        return fail("PACKTISCH_ORIGIN_INVALID");
    }
    Ok(url)
}

fn fail<T>(code: &str) -> Result<T> {
    Err(code.to_owned())
}

fn client() -> Result<Client> {
    Client::builder()
        .redirect(Policy::none())
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| "PACKTISCH_TRANSPORT_UNAVAILABLE".into())
}

fn credential(bundle: &str, profile: Uuid, origin: &Url, account: &str) -> Result<keyring::Entry> {
    let identity = format!(
        "{}:{profile}:{account}",
        origin.origin().ascii_serialization()
    );
    keyring::Entry::new(bundle, &identity).map_err(|_| "PACKTISCH_KEYCHAIN_UNAVAILABLE".into())
}

fn transport_error(error: reqwest::Error) -> String {
    use std::error::Error;
    if error.is_timeout() {
        return "PACKTISCH_NETWORK_TIMEOUT".into();
    }
    let mut cause = error.source();
    while let Some(source) = cause {
        let detail = source.to_string().to_ascii_lowercase();
        if ["certificate", "handshake", "secure transport", "schannel"]
            .iter()
            .any(|key| detail.contains(key))
        {
            return "PACKTISCH_TLS_FAILED".into();
        }
        if [
            "dns",
            "name resolution",
            "no such host",
            "name or service not known",
        ]
        .iter()
        .any(|key| detail.contains(key))
        {
            return "PACKTISCH_DNS_FAILED".into();
        }
        cause = source.source();
    }
    "PACKTISCH_CONNECTION_LOST".into()
}

fn probe(client: &Client, url: &Url) -> Result<Compatibility> {
    let response = client
        .get(url.join("/api/desktop/v1/packtisch/compatibility").unwrap())
        .send()
        .map_err(transport_error)?;
    if response.status().as_u16() == 404 {
        return fail("PACKTISCH_SERVER_UPGRADE_REQUIRED");
    }
    let data: Compatibility = serde_json::from_slice(&fetch_response(response, 4096)?)
        .map_err(|_| "PACKTISCH_RESPONSE_INVALID".to_owned())?;
    if data.product != "Orbit ERP" || data.protocol.min > 1 || data.protocol.max < 1 {
        return fail("PACKTISCH_SERVER_UPGRADE_REQUIRED");
    }
    let minimum = semver::Version::parse(&data.min_desktop_version)
        .map_err(|_| "PACKTISCH_RESPONSE_INVALID".to_owned())?;
    let installed =
        semver::Version::parse(env!("CARGO_PKG_VERSION")).expect("Cargo version is SemVer");
    if installed < minimum && cfg!(feature = "distribution") {
        return fail("PACKTISCH_CLIENT_UPGRADE_REQUIRED");
    }
    Ok(data)
}

fn random_parameter() -> Result<String> {
    let mut random = [0; 32];
    getrandom::fill(&mut random).map_err(|_| "PACKTISCH_AUTH_UNAVAILABLE".to_owned())?;
    Ok(URL_SAFE_NO_PAD.encode(random))
}

fn fetch_response(response: reqwest::blocking::Response, limit: u64) -> Result<Vec<u8>> {
    let status = response.status();
    if response.content_length().is_some_and(|size| size > limit) {
        return fail("PACKTISCH_RESPONSE_TOO_LARGE");
    }
    let mut data = Vec::new();
    response
        .take(limit + 1)
        .read_to_end(&mut data)
        .map_err(|_| "PACKTISCH_CONNECTION_LOST".to_owned())?;
    if data.len() as u64 > limit {
        return fail("PACKTISCH_RESPONSE_TOO_LARGE");
    }
    if status.is_success() {
        return Ok(data);
    }
    let payload: Value = serde_json::from_slice(&data).unwrap_or_default();
    if let Some(code) = payload["error"]["code"].as_str().filter(|code| {
        code.len() <= 100
            && code
                .bytes()
                .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == b'_')
    }) {
        return fail(code);
    }
    if status.as_u16() == 401 {
        return fail("UNAUTHENTICATED");
    }
    fail("PACKTISCH_REQUEST_REFUSED")
}

fn callback(listener: &TcpListener, expected_state: &str, port: u16) -> Result<String> {
    let deadline = Instant::now() + Duration::from_secs(120);
    listener
        .set_nonblocking(true)
        .map_err(|_| "PACKTISCH_CALLBACK_UNAVAILABLE".to_owned())?;
    while Instant::now() < deadline {
        let (mut stream, _) = match listener.accept() {
            Ok(pair) => pair,
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(50));
                continue;
            }
            Err(_) => return fail("PACKTISCH_CALLBACK_UNAVAILABLE"),
        };
        let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
        let mut line = Vec::new();
        if BufReader::new(&stream)
            .take(8192)
            .read_until(b'\n', &mut line)
            .is_err()
        {
            continue;
        }
        let target = std::str::from_utf8(&line).ok().and_then(|line| {
            let mut fields = line.split_ascii_whitespace();
            if fields.next()? == "GET" {
                fields.next()
            } else {
                None
            }
        });
        let Some(url) = target
            .filter(|path| path.starts_with(CALLBACK_PATH))
            .and_then(|path| Url::parse(&format!("http://127.0.0.1:{port}{path}")).ok())
            .filter(|url| url.path() == CALLBACK_PATH)
        else {
            continue;
        };
        let pairs = url.query_pairs().collect::<Vec<_>>();
        let single = |key| {
            let mut matching = pairs.iter().filter(|(k, _)| k == key);
            let value = matching.next().map(|(_, v)| v.as_ref());
            if matching.next().is_some() {
                None
            } else {
                value
            }
        };
        if single("state") != Some(expected_state) {
            continue;
        }
        let message = "Orbit Packtisch. You can close this tab.";
        let _ = write!(
            stream,
            "HTTP/1.1 200 OK\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            message.len(),
            message
        );
        return single("code")
            .filter(|code| !code.is_empty() && code.len() <= 1024)
            .map(str::to_owned)
            .ok_or_else(|| "PACKTISCH_AUTH_CANCELLED".into());
    }
    fail("PACKTISCH_AUTH_TIMEOUT")
}

impl Session {
    fn open(profile: &WorkstationProfile, authenticate: bool, bundle_id: &str) -> Result<Self> {
        let origin = origin(&profile.server)?;
        let client = client()?;
        probe(&client, &origin)?;
        let mut session = Self {
            origin,
            profile_id: profile.id,
            project: profile.project_id,
            bundle_id: bundle_id.into(),
            client,
            access: String::new(),
            expires_at: Instant::now(),
            compatible_until: Instant::now() + Duration::from_secs(20),
        };
        if authenticate {
            let listener = TcpListener::bind(SocketAddrV4::new(Ipv4Addr::LOCALHOST, 0))
                .map_err(|_| "PACKTISCH_CALLBACK_UNAVAILABLE".to_owned())?;
            let port = listener
                .local_addr()
                .map_err(|_| "PACKTISCH_CALLBACK_UNAVAILABLE".to_owned())?
                .port();
            let redirect = format!("http://127.0.0.1:{port}{CALLBACK_PATH}");
            let state = random_parameter()?;
            let verifier = random_parameter()?;
            let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
            let mut authorize = session
                .origin
                .join("/api/packtisch-auth/oauth2/authorize")
                .unwrap();
            let resource = session.origin.join("/api/desktop/v1").unwrap();
            authorize.query_pairs_mut().extend_pairs([
                ("response_type", "code"),
                ("client_id", CLIENT_ID),
                ("redirect_uri", &redirect),
                ("scope", "orbit:packtisch offline_access"),
                ("resource", resource.as_str()),
                ("state", &state),
                ("code_challenge", &challenge),
                ("code_challenge_method", "S256"),
            ]);
            open::that(authorize.as_str())
                .map_err(|_| "PACKTISCH_BROWSER_UNAVAILABLE".to_owned())?;
            let code = callback(&listener, &state, port)?;
            session.exchange(&[
                ("grant_type", "authorization_code"),
                ("code", &code),
                ("redirect_uri", &redirect),
                ("code_verifier", &verifier),
                ("resource", resource.as_str()),
            ])?;
        } else {
            session.refresh()?;
        }
        Ok(session)
    }

    fn exchange(&mut self, values: &[(&str, &str)]) -> Result<()> {
        let mut form = values.to_vec();
        form.push(("client_id", CLIENT_ID));
        let response = self
            .client
            .post(self.origin.join(TOKEN_PATH).unwrap())
            .form(&form)
            .send()
            .map_err(transport_error)?;
        let tokens: Tokens = serde_json::from_slice(&fetch_response(response, 16_384)?)
            .map_err(|_| "PACKTISCH_TOKEN_INVALID".to_owned())?;
        if !tokens.access_token.starts_with("orbit_pack_at_")
            || !tokens.refresh_token.starts_with("orbit_pack_rt_")
            || tokens.expires_in == 0
            || tokens.expires_in > 300
        {
            return fail("PACKTISCH_TOKEN_INVALID");
        }
        if self
            .credential("refresh")?
            .set_password(&tokens.refresh_token)
            .is_err()
        {
            let _ = self
                .client
                .post(self.origin.join(REVOKE_PATH).unwrap())
                .form(&[("client_id", CLIENT_ID), ("token", &tokens.refresh_token)])
                .send();
            return fail("PACKTISCH_KEYCHAIN_UNAVAILABLE");
        }
        self.access = tokens.access_token;
        self.expires_at = Instant::now() + Duration::from_secs(tokens.expires_in);
        Ok(())
    }

    fn refresh(&mut self) -> Result<()> {
        let refresh = self
            .credential("refresh")?
            .get_password()
            .map_err(|_| "PACKTISCH_SIGN_IN_REQUIRED".to_owned())?;
        self.exchange(&[("grant_type", "refresh_token"), ("refresh_token", &refresh)])
    }

    fn credential(&self, account: &str) -> Result<keyring::Entry> {
        credential(&self.bundle_id, self.profile_id, &self.origin, account)
    }

    fn device(&self) -> Result<keyring::Entry> {
        self.credential("device")
    }

    fn check_compatibility(&mut self, force: bool) -> Result<()> {
        if force || self.compatible_until <= Instant::now() {
            probe(&self.client, &self.origin)?;
            self.compatible_until = Instant::now() + Duration::from_secs(20);
        }
        Ok(())
    }

    fn platform_get(&mut self, path: &str) -> Result<Value> {
        if self.expires_at <= Instant::now() + Duration::from_secs(5) {
            self.refresh()?;
        }
        let response = self
            .client
            .get(self.origin.join(path).unwrap())
            .bearer_auth(&self.access)
            .send()
            .map_err(transport_error)?;
        serde_json::from_slice(&fetch_response(response, 256 * 1024)?)
            .map_err(|_| "PACKTISCH_RESPONSE_INVALID".into())
    }

    fn bytes(
        &mut self,
        method: Method,
        path: &str,
        input: Option<Value>,
        device: bool,
        max: u64,
    ) -> Result<Vec<u8>> {
        self.check_compatibility(method != Method::GET && path != "/heartbeat")?;
        if self.expires_at <= Instant::now() + Duration::from_secs(5) {
            self.refresh()?;
        }
        let url = self
            .origin
            .join(&format!(
                "/api/desktop/v1/projects/{}/packtisch{path}",
                self.project.ok_or("PACKTISCH_PROJECT_REQUIRED")?
            ))
            .map_err(|_| "PACKTISCH_REQUEST_INVALID".to_owned())?;
        let mut request = self.client.request(method, url).bearer_auth(&self.access);
        if device {
            let stored = self
                .device()?
                .get_password()
                .map_err(|_| "PACKTISCH_DEVICE_REQUIRED".to_owned())?;
            let (id, proof) = stored
                .split_once(':')
                .ok_or_else(|| "PACKTISCH_DEVICE_REQUIRED".to_owned())?;
            request = request
                .header("x-orbit-pack-device", id)
                .header("x-orbit-pack-credential", proof);
        }
        if let Some(input) = input {
            request = request.json(&input);
        }
        fetch_response(request.send().map_err(transport_error)?, max)
    }

    fn api(
        &mut self,
        method: Method,
        path: &str,
        input: Option<Value>,
        device: bool,
    ) -> Result<Value> {
        serde_json::from_slice(&self.bytes(method, path, input, device, 2 * 1024 * 1024)?)
            .map_err(|_| "PACKTISCH_RESPONSE_INVALID".into())
    }

    fn execute(
        &mut self,
        request: Request,
        hardware: Option<Arc<orbit_desktop_core::hardware::DeviceManager>>,
        store: &ProfileStore,
    ) -> Result<Value> {
        match request {
            Request::Enroll {
                station_id,
                activation,
            } => {
                let (device_id, code) = parse_activation(&activation)?;
                if code.len() != 43
                    || !code
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
                {
                    return fail("PACKTISCH_REQUEST_INVALID");
                }
                let result = self.api(
                    Method::POST,
                    "/enroll",
                    Some(json!({"deviceId":device_id,"code":code,"expectedStationId":station_id})),
                    false,
                )?;
                let proof = result["credential"]
                    .as_str()
                    .filter(|value| value.len() == 43)
                    .ok_or_else(|| "PACKTISCH_RESPONSE_INVALID".to_owned())?;
                if result["stationId"].as_str() != Some(station_id.to_string().as_str())
                    || result["deviceId"].as_str() != Some(device_id.to_string().as_str())
                {
                    return fail("PACKTISCH_RESPONSE_INVALID");
                }
                self.device()?
                    .set_password(&format!("{device_id}:{proof}"))
                    .map_err(|_| "PACKTISCH_KEYCHAIN_UNAVAILABLE".to_owned())?;
                Ok(json!({"stationId":station_id,"deviceId":device_id}))
            }
            Request::Context => self.api(Method::GET, "/context", None, true),
            Request::Heartbeat => self.api(
                Method::POST,
                "/heartbeat",
                Some(json!({"appVersion":env!("CARGO_PKG_VERSION")})),
                true,
            ),
            Request::Recoveries => self.api(Method::GET, "/recoveries", None, true),
            Request::Orders { cursor, query } => {
                let query = url_query(cursor, query);
                self.api(Method::GET, &format!("/orders?{query}"), None, true)
            }
            Request::Order { id } => self.api(Method::GET, &format!("/orders/{id}"), None, true),
            Request::Image {
                task_id,
                article_id,
            } => self.api(
                Method::GET,
                &format!("/orders/{task_id}/articles/{article_id}/image"),
                None,
                true,
            ),
            Request::Packaging => self.api(Method::GET, "/packaging", None, true),
            Request::PackagingMaterial { id, item_id } => {
                let query = item_id.map_or_else(String::new, |value| format!("?itemId={value}"));
                self.api(
                    Method::GET,
                    &format!("/packaging/{id}/material{query}"),
                    None,
                    true,
                )
            }
            Request::Claim { task_id } => self.api(
                Method::POST,
                "/sessions",
                Some(json!({"taskId":task_id})),
                true,
            ),
            Request::ClaimBarcode { barcode } => self.api(
                Method::POST,
                "/sessions",
                Some(json!({"barcode":barcode})),
                true,
            ),
            Request::Session { id, observation_id } => {
                let query = observation_id
                    .map_or_else(String::new, |value| format!("?observationId={value}"));
                self.api(Method::GET, &format!("/sessions/{id}{query}"), None, true)
            }
            Request::Action { id, input } => self.api(
                Method::POST,
                &format!("/sessions/{id}/actions"),
                Some(input),
                true,
            ),
            Request::Resolve { id, input } => self.api(
                Method::POST,
                &format!("/sessions/{id}/resolve"),
                Some(input),
                true,
            ),
            Request::Shipments { id } => self.api(
                Method::GET,
                &format!("/sessions/{id}/shipments"),
                None,
                true,
            ),
            Request::PrepareShipment {
                id,
                piece_id,
                packaging_reviewed,
            } => self.api(
                Method::POST,
                &format!("/sessions/{id}/shipments"),
                Some(json!({"pieceId":piece_id,"packagingReviewed":packaging_reviewed})),
                true,
            ),
            Request::Handover { id, input } => self.api(
                Method::POST,
                &format!("/sessions/{id}/handover"),
                Some(input),
                true,
            ),
            Request::QueuePrint { input } => self.api(Method::POST, "/print", Some(input), true),
            Request::Print { id, request_id } => self.print(id, request_id, hardware, store),
            Request::Reprint { id, input } => self.api(
                Method::POST,
                &format!("/print/{id}/reprint"),
                Some(input),
                true,
            ),
            _ => fail("PACKTISCH_REQUEST_INVALID"),
        }
    }
}

fn url_query(cursor: Option<String>, query: Option<String>) -> String {
    let mut url = tauri::Url::parse("https://orbit.invalid").unwrap();
    if let Some(value) = cursor {
        url.query_pairs_mut().append_pair("cursor", &value);
    }
    if let Some(value) = query {
        url.query_pairs_mut().append_pair("q", &value);
    }
    url.query().unwrap_or_default().to_owned()
}

fn parse_activation(value: &str) -> Result<(Uuid, &str)> {
    let (device, code) = value
        .trim()
        .strip_prefix("ORBIT-PACK-1:")
        .and_then(|value| value.split_once(':'))
        .ok_or("PACKTISCH_ACTIVATION_INVALID")?;
    let id = Uuid::parse_str(device).map_err(|_| "PACKTISCH_ACTIVATION_INVALID".to_owned())?;
    Ok((id, code))
}

fn revoke_pending(bundle: &str, profile: &WorkstationProfile) -> Result<bool> {
    let url = origin(&profile.server)?;
    let refresh = credential(bundle, profile.id, &url, "refresh")?;
    let token = match refresh.get_password() {
        Ok(value) => value,
        Err(keyring::Error::NoEntry) => return Ok(true),
        Err(_) => return fail("PACKTISCH_KEYCHAIN_UNAVAILABLE"),
    };
    let response = client()?
        .post(url.join(REVOKE_PATH).unwrap())
        .form(&[("client_id", CLIENT_ID), ("token", &token)])
        .send();
    if !response.is_ok_and(|value| value.status().is_success()) {
        return Ok(false);
    }
    refresh
        .delete_credential()
        .map_err(|_| "PACKTISCH_KEYCHAIN_UNAVAILABLE".to_owned())?;
    Ok(true)
}

impl RuntimeState {
    fn request(
        &mut self,
        request: Request,
        hardware: crate::hardware::HardwareState,
    ) -> Result<Value> {
        let mut profile = self.store.load()?;
        match request {
            Request::Profile => {
                return Ok(json!({
                    "profile": profile,
                    "version": env!("CARGO_PKG_VERSION"),
                    "bundleId": self.bundle_id,
                    "channel": option_env!("ORBIT_DESKTOP_CHANNEL").unwrap_or("development"),
                    "commit": option_env!("ORBIT_DESKTOP_COMMIT"),
                    "build": option_env!("ORBIT_DESKTOP_BUILD"),
                    "platform": std::env::consts::OS,
                    "architecture": std::env::consts::ARCH,
                }));
            }
            Request::Probe { server } => {
                return serde_json::to_value(probe(&client()?, &origin(&server)?)?)
                    .map_err(|_| "PACKTISCH_RESPONSE_INVALID".into());
            }
            Request::SignIn { ref server } => {
                let url = origin(server)?;
                if profile.as_ref().is_some_and(|p| p.server != url.as_str()) {
                    return fail("PACKTISCH_PROFILE_CHANGE_REQUIRED");
                }
                if profile.is_none() {
                    let created = WorkstationProfile::new(url.to_string());
                    self.store.save(&created)?;
                    profile = Some(created);
                }
            }
            _ => {}
        }
        let mut profile = profile.ok_or("PACKTISCH_SIGN_IN_REQUIRED")?;
        match request {
            Request::SignIn { .. } | Request::Resume => {
                if profile.revoke_pending {
                    if !revoke_pending(&self.bundle_id, &profile)? {
                        return fail("PACKTISCH_REVOKE_PENDING");
                    }
                    profile.revoke_pending = false;
                    self.store.save(&profile)?;
                }
                let interactive = matches!(request, Request::SignIn { .. });
                let session = Session::open(&profile, interactive, &self.bundle_id)?;
                self.session = Some(session);
                Ok(json!({"signedIn": true}))
            }
            Request::SignOut => {
                self.session = None;
                // Record intent first so a crash cannot resume a grant awaiting revocation.
                profile.revoke_pending = true;
                self.store.save(&profile)?;
                let revoked = revoke_pending(&self.bundle_id, &profile).unwrap_or(false);
                profile.revoke_pending = !revoked;
                self.store.save(&profile)?;
                Ok(json!({"signedIn": false, "revocationPending": !revoked}))
            }
            Request::Appearance { mode } => {
                profile.appearance = mode;
                self.store.save(&profile)?;
                Ok(Value::Null)
            }
            Request::ClearProfile => {
                if !self.store.recoveries(profile.id, "scan")?.is_empty()
                    || !self.store.recoveries(profile.id, "print")?.is_empty()
                {
                    return fail("PACKTISCH_WORK_PENDING");
                }
                if profile.station_id.is_some() {
                    let session = self.session.as_mut().ok_or("PACKTISCH_SIGN_IN_REQUIRED")?;
                    let status = session.api(Method::GET, "/context", None, true)?;
                    if status["hasOpenWork"].as_bool() != Some(false)
                        || status["hasPendingPrint"].as_bool() != Some(false)
                    {
                        return fail("PACKTISCH_WORK_PENDING");
                    }
                }
                hardware
                    .deactivate()
                    .map_err(|_| "PACKTISCH_WORK_PENDING".to_owned())?;
                self.session = None;
                profile.revoke_pending = true;
                self.store.save(&profile)?;
                if !revoke_pending(&self.bundle_id, &profile)? {
                    return fail("PACKTISCH_REVOKE_PENDING");
                }
                self.store.archive()?;
                Ok(json!({"profile":null}))
            }
            request => {
                let session = self.session.as_mut().ok_or("PACKTISCH_SIGN_IN_REQUIRED")?;
                match request {
                    Request::Projects { cursor } => {
                        let query = cursor.map(|id| format!("?cursor={id}")).unwrap_or_default();
                        session.platform_get(&format!("/api/desktop/v1/packtisch/projects{query}"))
                    }
                    Request::SelectProject { project_id } => {
                        if profile.station_id.is_some() && profile.project_id != Some(project_id) {
                            return fail("PACKTISCH_PROFILE_CHANGE_REQUIRED");
                        }
                        let previous = session.project.replace(project_id);
                        let setup = session.api(Method::GET, "/setup", None, false);
                        if setup.is_err() {
                            session.project = previous;
                        }
                        let setup = setup?;
                        profile.project_id = Some(project_id);
                        if let Err(error) = self.store.save(&profile) {
                            session.project = previous;
                            return Err(error.into());
                        }
                        Ok(setup)
                    }
                    Request::FinishHardware => {
                        session.api(Method::GET, "/context", None, true)?;
                        profile.hardware_ready = true;
                        self.store.save(&profile)?;
                        Ok(json!({"ready":true}))
                    }
                    Request::ScanRecoveries => {
                        Ok(json!({ "items": self.store.recoveries(profile.id, "scan")?
                        .into_iter().map(|(_, item)| item).collect::<Vec<_>>() }))
                    }
                    Request::SaveScanRecovery { session_id, entry } => {
                        if profile.station_id.is_none()
                            || entry.as_ref().is_some_and(|value| value.id != session_id)
                        {
                            return fail("PACKTISCH_REQUEST_INVALID");
                        }
                        let entry = entry
                            .map(serde_json::to_value)
                            .transpose()
                            .map_err(|_| "PACKTISCH_REQUEST_INVALID")?;
                        self.store
                            .record(profile.id, "scan", session_id, entry.as_ref())?;
                        Ok(Value::Null)
                    }
                    request => {
                        let enrolled = matches!(request, Request::Enroll { .. });
                        if enrolled && profile.station_id.is_some() {
                            return fail("PACKTISCH_PROFILE_CHANGE_REQUIRED");
                        }
                        let context = matches!(request, Request::Context);
                        let heartbeat = matches!(request, Request::Heartbeat);
                        let mut result =
                            session.execute(request, hardware.manager(), &self.store)?;
                        if enrolled {
                            profile.station_id = result["stationId"]
                                .as_str()
                                .and_then(|id| Uuid::parse_str(id).ok());
                            profile.device_id = result["deviceId"]
                                .as_str()
                                .and_then(|id| Uuid::parse_str(id).ok());
                            self.store.save(&profile)?;
                        }
                        if context {
                            let station_name = result["stationName"]
                                .as_str()
                                .ok_or("PACKTISCH_RESPONSE_INVALID")?;
                            if result["stationId"]
                                .as_str()
                                .and_then(|id| Uuid::parse_str(id).ok())
                                != profile.station_id
                                || result["deviceId"]
                                    .as_str()
                                    .and_then(|id| Uuid::parse_str(id).ok())
                                    != profile.device_id
                            {
                                return fail("PACKTISCH_DEVICE_REQUIRED");
                            }
                            if profile.station_name.as_deref() != Some(station_name) {
                                profile.station_name = Some(station_name.into());
                                self.store.save(&profile)?;
                            }
                            if cfg!(feature = "distribution") {
                                hardware
                                    .activate(&self.store.devices(profile.id))
                                    .map_err(|_| "PACKTISCH_PROFILE_UNAVAILABLE".to_owned())?;
                            }
                        }
                        if context || heartbeat {
                            let pending =
                                session.flush_print_acknowledgements(&self.store).is_err()
                                    || !self.store.recoveries(profile.id, "print")?.is_empty();
                            result["hasPendingPrint"] = json!(
                                pending || result["hasPendingPrint"].as_bool().unwrap_or(false)
                            );
                        }
                        Ok(result)
                    }
                }
            }
        }
    }
}

#[tauri::command]
pub(crate) async fn orbit_request<R: Runtime>(
    window: tauri::WebviewWindow<R>,
    state: State<'_, OrbitState>,
    hardware: State<'_, crate::hardware::HardwareState>,
    request: Value,
) -> Result<Value> {
    if window.label() != "main"
        || serde_json::to_vec(&request).map_or(true, |v| v.len() > 64 * 1024)
    {
        return fail("PACKTISCH_REQUEST_INVALID");
    }
    let state = Arc::clone(&state.0);
    let hardware = hardware.inner().clone();
    let request: Request =
        serde_json::from_value(request).map_err(|_| "PACKTISCH_REQUEST_INVALID".to_owned())?;
    tauri::async_runtime::spawn_blocking(move || {
        state
            .try_lock()
            .map_err(|_| "PACKTISCH_REQUEST_PENDING".to_owned())?
            .as_mut()
            .map_err(|error| error.clone())?
            .request(request, hardware)
    })
    .await
    .map_err(|_| "PACKTISCH_REQUEST_FAILED".to_owned())?
}

pub(crate) fn install<R: Runtime>(app: &tauri::App<R>) -> std::result::Result<(), std::io::Error> {
    #[cfg(feature = "ipc-smoke")]
    let path =
        std::env::temp_dir().join(format!("orbit-packtisch-ipc-smoke-{}", std::process::id()));
    #[cfg(not(feature = "ipc-smoke"))]
    let path = app
        .path()
        .app_local_data_dir()
        .map_err(std::io::Error::other)?;
    let state = ProfileStore::open(&path.join("connection"))
        .map(|store| RuntimeState {
            store,
            session: None,
            bundle_id: app.config().identifier.clone(),
        })
        .map_err(str::to_owned);
    app.manage(OrbitState(Arc::new(Mutex::new(state))));
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Envelope {
    payload: String,
    public_key: String,
    signature: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PrintGrant {
    issuer: String,
    project_id: Uuid,
    station_id: Uuid,
    device_id: Uuid,
    job_id: Uuid,
    attempt_id: Uuid,
    kind: String,
    copies: u8,
    sha256: String,
    format: String,
    printer: String,
    paper: String,
    expires_at: String,
}

impl Envelope {
    fn verify(&self) -> Result<PrintGrant> {
        use ed25519_dalek::{Signature, VerifyingKey, pkcs8::DecodePublicKey};
        let pem = URL_SAFE_NO_PAD
            .decode(&self.public_key)
            .map_err(|_| "ERP_PRINT_GRANT_INVALID".to_owned())?;
        let key = VerifyingKey::from_public_key_der(&pem)
            .map_err(|_| "ERP_PRINT_GRANT_INVALID".to_owned())?;
        let signature = URL_SAFE_NO_PAD
            .decode(&self.signature)
            .and_then(|value| {
                let bytes: [u8; 64] = value
                    .try_into()
                    .map_err(|_| base64::DecodeError::InvalidLength(0))?;
                Ok(Signature::from_bytes(&bytes))
            })
            .map_err(|_| "ERP_PRINT_GRANT_INVALID".to_owned())?;
        key.verify_strict(self.payload.as_bytes(), &signature)
            .map_err(|_| "ERP_PRINT_GRANT_INVALID".to_owned())?;
        let grant: PrintGrant = serde_json::from_str(&self.payload)
            .map_err(|_| "ERP_PRINT_GRANT_INVALID".to_owned())?;
        grant.check_expiry()?;
        Ok(grant)
    }
}

impl PrintGrant {
    fn check_expiry(&self) -> Result<()> {
        let end = time::OffsetDateTime::parse(
            &self.expires_at,
            &time::format_description::well_known::Rfc3339,
        )
        .map_err(|_| "ERP_PRINT_GRANT_INVALID".to_owned())?;
        if end <= time::OffsetDateTime::now_utc() {
            return fail("ERP_PRINT_GRANT_EXPIRED");
        }
        Ok(())
    }
}

impl Session {
    fn print(
        &mut self,
        id: Uuid,
        request_id: Uuid,
        hardware: Option<Arc<orbit_desktop_core::hardware::DeviceManager>>,
        store: &ProfileStore,
    ) -> Result<Value> {
        use orbit_desktop_core::hardware::{DocumentType, PrintOutcome, PrintParameters};
        let manager = hardware.ok_or_else(|| "ERP_PRINT_STORAGE_UNAVAILABLE".to_owned())?;
        if let Some((_, ack)) = store
            .recoveries(self.profile_id, "print")?
            .into_iter()
            .find(|(job, _)| *job == id)
        {
            return self.acknowledge_print(store, id, ack);
        }
        let claim = self.api(
            Method::POST,
            &format!("/print/{id}/claim"),
            Some(json!({"requestId":request_id})),
            true,
        )?;
        if claim["envelope"].is_null() {
            return Ok(claim["job"].clone());
        }
        let envelope: Envelope = serde_json::from_value(claim["envelope"].clone())
            .map_err(|_| "ERP_PRINT_GRANT_INVALID".to_owned())?;
        let grant = envelope.verify()?;
        let context = self.api(Method::GET, "/context", None, true)?;
        if grant.issuer.trim_end_matches('/') != self.origin.as_str().trim_end_matches('/')
            || Some(grant.project_id) != self.project
            || grant.job_id != id
            || grant.format != "pdf"
            || context["deviceId"].as_str() != Some(grant.device_id.to_string().as_str())
            || context["stationId"].as_str() != Some(grant.station_id.to_string().as_str())
        {
            return fail("ERP_PRINT_GRANT_INVALID");
        }
        let kind = match grant.kind.as_str() {
            "label" => DocumentType::ShippingLabel,
            "delivery" => DocumentType::DeliveryNote,
            _ => return fail("ERP_PRINT_FORMAT_UNAVAILABLE"),
        };
        let mut params = PrintParameters::for_document(kind);
        (params.width_mm, params.height_mm) = match grant.paper.as_str() {
            "a4" => (210, 297),
            "letter" => (216, 279),
            "label_100x150" => (100, 150),
            "label_102x152" => (102, 152),
            _ => return fail("ERP_PRINT_FORMAT_UNAVAILABLE"),
        };
        params.copies = grant.copies;
        let bytes = self.bytes(
            Method::GET,
            &format!("/print/{id}/pdf?attemptId={}", grant.attempt_id),
            None,
            true,
            25 * 1024 * 1024,
        )?;
        grant.check_expiry()?;
        let local_key = Sha256::digest(
            format!(
                "{}:{}:{}:{}",
                grant.issuer, grant.project_id, grant.job_id, grant.attempt_id
            )
            .as_bytes(),
        );
        let local_id = Uuid::from_bytes(local_key[..16].try_into().unwrap())
            .simple()
            .to_string();
        // A crash after dispatch must never cause a second OS submission.
        store.record(
            self.profile_id,
            "print",
            id,
            Some(&json!({
                "attemptId": grant.attempt_id, "outcome": "unknown"
            })),
        )?;
        let result = manager.submit_approved_pdf(
            local_id,
            &grant.printer,
            kind,
            params,
            &bytes,
            &grant.sha256,
        );
        let (outcome, receipt) = match result {
            Ok(attempt) => match (attempt.state, attempt.spool_id) {
                (PrintOutcome::Accepted, Some(spool_id)) => ("accepted", Some(spool_id)),
                (PrintOutcome::Failed, _) => ("failed", None),
                _ => ("unknown", None),
            },
            Err(_) => ("unknown", None),
        };
        let mut ack = json!({"attemptId":grant.attempt_id,"outcome":outcome});
        if let Some(receipt) = receipt {
            ack["receipt"] = json!(receipt);
        }
        store.record(self.profile_id, "print", id, Some(&ack))?;
        self.acknowledge_print(store, id, ack)
    }

    fn acknowledge_print(&mut self, store: &ProfileStore, id: Uuid, ack: Value) -> Result<Value> {
        let result = self.api(Method::POST, &format!("/print/{id}/ack"), Some(ack), true)?;
        store.record(self.profile_id, "print", id, None)?;
        Ok(result)
    }

    fn flush_print_acknowledgements(&mut self, store: &ProfileStore) -> Result<()> {
        for (id, ack) in store
            .recoveries(self.profile_id, "print")?
            .into_iter()
            .take(5)
        {
            self.acknowledge_print(store, id, ack)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpStream;

    #[test]
    fn material_selection_accepts_only_scoped_erp_ids() {
        let id = Uuid::from_u128(1);
        let item = Uuid::from_u128(2);
        let request = serde_json::from_value::<Request>(
            json!({"type":"packagingMaterial","id":id,"itemId":item}),
        )
        .unwrap();
        assert!(matches!(
            request,
            Request::PackagingMaterial { id: packaging_id, item_id: Some(item_id) }
                if packaging_id == id && item_id == item
        ));
        assert!(
            serde_json::from_value::<Request>(
                json!({"type":"packagingMaterial","id":id,"path":"/tmp/label.pdf"}),
            )
            .is_err()
        );
    }

    #[test]
    fn loopback_returns_only_the_matching_callback() {
        let listener = TcpListener::bind(SocketAddrV4::new(Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let task = std::thread::spawn(move || callback(&listener, "expected", port));
        for (state, code) in [("other", "ignored"), ("expected", "accepted")] {
            let mut connection =
                TcpStream::connect(SocketAddrV4::new(Ipv4Addr::LOCALHOST, port)).unwrap();
            write!(connection, "GET {CALLBACK_PATH}?state={state}&code={code} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n").unwrap();
        }
        assert_eq!(task.join().unwrap().unwrap(), "accepted");
    }
}
