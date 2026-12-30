use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use reqwest::{Method, blocking::Client, redirect::Policy};
use serde::Deserialize;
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

#[derive(Default)]
pub(crate) struct OrbitState(Arc<Mutex<Option<Session>>>);

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Profile {
    server: String,
    project_id: Uuid,
}

struct Session {
    origin: Url,
    project: Uuid,
    client: Client,
    access: String,
    expires_at: Instant,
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
    SignIn {
        profile: Profile,
    },
    Resume {
        profile: Profile,
    },
    SignOut,
    Enroll {
        device_id: Uuid,
        code: String,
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

fn origin(profile: &Profile) -> Result<Url> {
    let url = Url::parse(&profile.server).map_err(|_| "PACKTISCH_ORIGIN_INVALID".to_owned())?;
    let local =
        cfg!(debug_assertions) && url.scheme() == "http" && url.host_str() == Some("127.0.0.1");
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

fn credential(origin: &Url, account: &str) -> Result<keyring::Entry> {
    let profile = format!("{}:{account}", origin.origin().ascii_serialization());
    keyring::Entry::new("com.edslabs.orbit-packtisch", &profile)
        .map_err(|_| "PACKTISCH_KEYCHAIN_UNAVAILABLE".into())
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
    fn open(profile: Profile, authenticate: bool) -> Result<Self> {
        let origin = origin(&profile)?;
        let mut session = Self {
            origin,
            project: profile.project_id,
            client: client()?,
            access: String::new(),
            expires_at: Instant::now(),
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
            .map_err(|_| "PACKTISCH_CONNECTION_LOST".to_owned())?;
        let tokens: Tokens = serde_json::from_slice(&fetch_response(response, 16_384)?)
            .map_err(|_| "PACKTISCH_TOKEN_INVALID".to_owned())?;
        if !tokens.access_token.starts_with("orbit_pack_at_")
            || !tokens.refresh_token.starts_with("orbit_pack_rt_")
            || tokens.expires_in == 0
            || tokens.expires_in > 300
        {
            return fail("PACKTISCH_TOKEN_INVALID");
        }
        credential(&self.origin, "refresh")?
            .set_password(&tokens.refresh_token)
            .map_err(|_| "PACKTISCH_KEYCHAIN_UNAVAILABLE".to_owned())?;
        self.access = tokens.access_token;
        self.expires_at = Instant::now() + Duration::from_secs(tokens.expires_in);
        Ok(())
    }

    fn refresh(&mut self) -> Result<()> {
        let refresh = credential(&self.origin, "refresh")?
            .get_password()
            .map_err(|_| "PACKTISCH_SIGN_IN_REQUIRED".to_owned())?;
        self.exchange(&[("grant_type", "refresh_token"), ("refresh_token", &refresh)])
    }

    fn sign_out(self) -> Result<()> {
        let refresh = credential(&self.origin, "refresh")?;
        if let Ok(value) = refresh.get_password() {
            let _ = self
                .client
                .post(self.origin.join(REVOKE_PATH).unwrap())
                .form(&[("client_id", CLIENT_ID), ("token", &value)])
                .send();
        }
        match refresh.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => fail("PACKTISCH_KEYCHAIN_UNAVAILABLE"),
        }
    }

    fn device(&self) -> Result<keyring::Entry> {
        credential(&self.origin, &format!("device:{}", self.project))
    }

    fn bytes(
        &mut self,
        method: Method,
        path: &str,
        input: Option<Value>,
        device: bool,
        max: u64,
    ) -> Result<Vec<u8>> {
        if self.expires_at <= Instant::now() + Duration::from_secs(5) {
            self.refresh()?;
        }
        let url = self
            .origin
            .join(&format!(
                "/api/desktop/v1/projects/{}/packtisch{path}",
                self.project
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
        fetch_response(
            request
                .send()
                .map_err(|_| "PACKTISCH_CONNECTION_LOST".to_owned())?,
            max,
        )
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
    ) -> Result<Value> {
        match request {
            Request::Enroll { device_id, code } => {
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
                    Some(json!({"deviceId":device_id,"code":code})),
                    false,
                )?;
                let proof = result["credential"]
                    .as_str()
                    .filter(|value| value.len() == 43)
                    .ok_or_else(|| "PACKTISCH_RESPONSE_INVALID".to_owned())?;
                self.device()?
                    .set_password(&format!("{device_id}:{proof}"))
                    .map_err(|_| "PACKTISCH_KEYCHAIN_UNAVAILABLE".to_owned())?;
                Ok(json!({"stationId":result["stationId"]}))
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
            Request::Print { id, request_id } => self.print(id, request_id, hardware),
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
    let hardware = hardware.manager();
    let request: Request =
        serde_json::from_value(request).map_err(|_| "PACKTISCH_REQUEST_INVALID".to_owned())?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut state = state
            .try_lock()
            .map_err(|_| "PACKTISCH_REQUEST_PENDING".to_owned())?;
        match request {
            Request::SignIn { profile } => {
                *state = Some(Session::open(profile, true)?);
                Ok(json!({"signedIn":true}))
            }
            Request::Resume { profile } => {
                *state = Some(Session::open(profile, false)?);
                Ok(json!({"signedIn":true}))
            }
            Request::SignOut => {
                if let Some(session) = state.take() {
                    session.sign_out()?;
                }
                Ok(json!({"signedIn":false}))
            }
            request => state
                .as_mut()
                .ok_or_else(|| "PACKTISCH_SIGN_IN_REQUIRED".to_owned())?
                .execute(request, hardware),
        }
    })
    .await
    .map_err(|_| "PACKTISCH_REQUEST_FAILED".to_owned())?
}

pub(crate) fn install<R: Runtime>(app: &tauri::App<R>) {
    app.manage(OrbitState::default());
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
    ) -> Result<Value> {
        use orbit_desktop_core::hardware::{DocumentType, PrintOutcome, PrintParameters};
        let manager = hardware.ok_or_else(|| "ERP_PRINT_STORAGE_UNAVAILABLE".to_owned())?;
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
            || grant.project_id != self.project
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
        self.api(Method::POST, &format!("/print/{id}/ack"), Some(ack), true)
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
