use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::ErrorKind;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use reqwest::header::{HeaderMap, AUTHORIZATION, RETRY_AFTER};
use reqwest::{RequestBuilder, StatusCode, Url};
use serde::de::{DeserializeOwned, IgnoredAny};
use serde::{Deserialize, Serialize};

use crate::error::CommandError;
use crate::fsutil::{replace_file, swap_file};
use crate::net::{innermost, token_client_builder};

const HOST: &str = "webboard.rokass.org";
const FILE: &str = "sync.json";
pub(crate) const TIMEOUT: Duration = Duration::from_secs(10);

const BAD_ADDRESS: &str = "The server address must start with https://";
const OTHER_HOST: &str = "This build syncs only with webboard.rokass.org.";
const NOT_JOINED: &str = "This device is not in a space yet. Set up sync or join with a code.";
const MISSING: &str = "This device has no sync key. Join the space again with a pairing code.";
const REVOKED: &str = "This device was removed from the space.";
const NOT_CONFIGURED: &str =
    "Sync is not set up on the server: its owner runs wrangler secret put SETUP_SECRET.";
pub(crate) const SYNC_OFF: &str = "Sync is not turned on on this device.";
const ORIGINAL_SPACE: &str = "space";
const APP: &str = "webboard";
const ACCOUNT_ID_LEN: usize = 11;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SyncError {
    pub code: &'static str,
    pub message: String,
}

impl SyncError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

impl From<SyncError> for CommandError {
    fn from(e: SyncError) -> Self {
        CommandError::new(e.code, e.message)
    }
}

pub trait TokenStore: Send + Sync {
    fn probe(&self) -> Result<(), SyncError>;
    fn get(&self, space: &str) -> Result<Option<String>, SyncError>;
    fn put(&self, space: &str, token: &str) -> Result<(), SyncError>;
    fn delete(&self, space: &str) -> Result<(), SyncError>;
}

#[derive(Default)]
pub struct MemoryTokens {
    tokens: Mutex<HashMap<String, String>>,
}

impl MemoryTokens {
    pub fn new() -> Self {
        Self::default()
    }

    fn with<T>(&self, f: impl FnOnce(&mut HashMap<String, String>) -> T) -> Result<T, SyncError> {
        let mut tokens = self.tokens.lock().map_err(|_| {
            SyncError::new(
                "keychain.io",
                "The in-memory token store is unusable after an earlier panic.",
            )
        })?;
        Ok(f(&mut tokens))
    }
}

impl TokenStore for MemoryTokens {
    fn probe(&self) -> Result<(), SyncError> {
        self.with(|_| ())
    }

    fn get(&self, space: &str) -> Result<Option<String>, SyncError> {
        self.with(|t| t.get(space).cloned())
    }

    fn put(&self, space: &str, token: &str) -> Result<(), SyncError> {
        self.with(|t| {
            t.insert(space.to_string(), token.to_string());
        })
    }

    fn delete(&self, space: &str) -> Result<(), SyncError> {
        self.with(|t| {
            t.remove(space);
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpaceInfo {
    pub server: String,
    pub space_id: String,
    pub device_id: String,
    pub device_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link_id: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub sync_off: bool,
}

impl SpaceInfo {
    fn original(server: String, space_id: String, device_id: String, device_name: String) -> Self {
        Self {
            server,
            space_id,
            device_id,
            device_name,
            account: None,
            link_id: None,
            sync_off: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Device {
    pub id: String,
    pub name: String,
    pub app: &'static str,
    pub platform: &'static str,
    pub channel: &'static str,
}

impl Device {
    pub fn webboard(
        id: impl Into<String>,
        name: impl Into<String>,
        platform: &'static str,
        channel: &'static str,
    ) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            app: APP,
            platform,
            channel,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Product {
    Webboard,
    Webhub,
    Websync,
    #[serde(other)]
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Apple,
    Paddle,
    Manual,
    Owner,
    #[serde(other)]
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProductState {
    Active,
    Grace,
    Ending,
    #[serde(other)]
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SourceState {
    Active,
    Grace,
    Lapsed,
    Revoked,
    #[serde(other)]
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductAccess {
    pub state: ProductState,
    pub until: Option<i64>,
    pub renews: bool,
    pub via: Provider,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PurchaseSource {
    pub provider: Provider,
    pub plan: String,
    pub state: SourceState,
    pub until: Option<i64>,
    pub renews: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entitlement {
    pub products: BTreeMap<Product, ProductAccess>,
    pub sources: Vec<PurchaseSource>,
    pub devices: u32,
    pub device_limit: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub erase_at: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Held {
    #[serde(flatten)]
    entitlement: Entitlement,
    #[serde(default)]
    link_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatus {
    pub space: Option<SpaceInfo>,
    pub revoked: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairCode {
    pub code: String,
    pub expires_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ticket {
    pub ticket: String,
    pub expires_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceEntry {
    pub id: String,
    pub name: String,
    pub created_at: i64,
    pub last_seen_at: i64,
    pub current: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Stored {
    #[serde(flatten)]
    space: SpaceInfo,
    revoked: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Enrolled {
    space_id: String,
    device_id: String,
    token: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Joined {
    account: String,
    link_id: Option<String>,
    device_id: String,
    token: String,
    #[serde(default)]
    space_id: Option<String>,
}

#[derive(Deserialize)]
struct Devices {
    devices: Vec<DeviceEntry>,
}

#[derive(Deserialize)]
struct ErrorBody {
    error: String,
    message: String,
}

#[derive(Clone, Copy)]
enum Caller<'a> {
    Setup,
    Claim,
    Member(&'a Member),
}

#[derive(Clone)]
pub(crate) struct Member {
    pub(crate) server: Url,
    pub(crate) space_id: String,
    pub(crate) token: String,
    account: Option<String>,
    pub(crate) sync_off: bool,
}

impl Member {
    fn room(&self, doc: &str) -> Result<String, SyncError> {
        match &self.account {
            None => Ok(doc.to_string()),
            Some(_) if doc.contains('.') => Err(SyncError::new(
                "sync.bad_doc",
                format!("{doc} already names a room; pass the plan id, the account adds its own prefix."),
            )),
            Some(account) => Ok(format!("{account}.{doc}")),
        }
    }
}

fn is_account_id(id: &str) -> bool {
    id.len() == ACCOUNT_ID_LEN
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn joined_space(
    server: &Url,
    joined: Joined,
    device: &Device,
    sync_off: bool,
) -> Result<(SpaceInfo, String), SyncError> {
    if joined.device_id != device.id {
        return Err(http(format!(
            "The server enrolled device {} instead of {}.",
            joined.device_id, device.id
        )));
    }
    let server = server.origin().ascii_serialization();
    if joined.account == ORIGINAL_SPACE {
        let space_id = joined.space_id.ok_or_else(|| {
            http("The server joined this device to the original space without naming the space.")
        })?;
        if joined.token.contains('.') {
            return Err(http(
                "The server gave a device of the original space an account token.",
            ));
        }
        let space = SpaceInfo::original(server, space_id, device.id.clone(), device.name.clone());
        return Ok((space, joined.token));
    }
    if !is_account_id(&joined.account) {
        return Err(http(format!(
            "The server named an account id that is not valid: {}.",
            joined.account
        )));
    }
    let prefix = format!("{}.", joined.account);
    if !joined.token.starts_with(&prefix) {
        return Err(http(format!(
            "The server gave a token that does not belong to account {}.",
            joined.account
        )));
    }
    if let Some(named) = joined
        .space_id
        .as_deref()
        .filter(|id| *id != joined.account)
    {
        return Err(http(format!(
            "The server named space {named} for account {}.",
            joined.account
        )));
    }
    let space = SpaceInfo {
        server,
        space_id: joined.account.clone(),
        device_id: device.id.clone(),
        device_name: device.name.clone(),
        account: Some(joined.account),
        link_id: joined.link_id,
        sync_off,
    };
    Ok((space, joined.token))
}

pub fn http_client() -> Result<reqwest::Client, SyncError> {
    token_client_builder().build().map_err(|e| {
        SyncError::new(
            "sync.http",
            format!("Could not start the HTTP client: {}.", innermost(&e)),
        )
    })
}

fn http(message: impl Into<String>) -> SyncError {
    SyncError::new("sync.http", message)
}

fn answered_fault(e: SyncError) -> SyncError {
    match e.code {
        "sync.http" => SyncError::new("sync.server_error", e.message),
        _ => e,
    }
}

fn refused(message: impl Into<String>) -> SyncError {
    SyncError::new("sync.refused", message)
}

fn not_joined() -> SyncError {
    SyncError::new("sync.not_joined", NOT_JOINED)
}

fn save_failed(e: impl std::fmt::Display) -> SyncError {
    SyncError::new("sync.io", format!("Could not save the sync state: {e}"))
}

fn unsynced(e: impl std::fmt::Display) -> SyncError {
    SyncError::new(
        "sync.unsynced",
        format!("This device has joined the sync space, but WebBoard could not make sure the disk keeps that: {e}. If sync is off after the next start of WebBoard, set it up again."),
    )
}

fn read_failed(detail: impl std::fmt::Display) -> SyncError {
    SyncError::new(
        "sync.io",
        format!("Could not read the sync state: {detail}"),
    )
}

fn aside_failed(detail: impl std::fmt::Display) -> SyncError {
    SyncError::new(
        "sync.io",
        format!("Could not set the sync state aside: {detail}"),
    )
}

fn test_server(url: &Url) -> bool {
    cfg!(test)
        && url.scheme() == "http"
        && url.host_str() == Some("127.0.0.1")
        && url.port().is_some()
}

pub(crate) fn server_url(server: &str) -> Result<Url, SyncError> {
    let url = Url::parse(server).map_err(|_| http(BAD_ADDRESS))?;
    let plain = url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
        && url.path() == "/";
    if !plain {
        return Err(http(BAD_ADDRESS));
    }
    if test_server(&url) {
        return Ok(url);
    }
    if url.scheme() != "https" {
        return Err(http(BAD_ADDRESS));
    }
    if url.host_str() != Some(HOST) || url.port().is_some() {
        return Err(SyncError::new("sync.host", OTHER_HOST));
    }
    Ok(url)
}

pub(crate) fn endpoint(server: &Url, segments: &[&str]) -> Result<Url, SyncError> {
    let mut url = server.clone();
    url.path_segments_mut()
        .map_err(|()| http(BAD_ADDRESS))?
        .clear()
        .extend(segments);
    Ok(url)
}

fn host_of(url: &Url) -> String {
    url.host_str()
        .map_or_else(|| url.to_string(), ToString::to_string)
}

fn timed_out(host: &str, timeout: Duration) -> SyncError {
    http(format!(
        "{host} did not answer within {} s.",
        timeout.as_secs_f64()
    ))
}

pub(crate) fn transport(url: &Url, timeout: Duration, e: &reqwest::Error) -> SyncError {
    let host = host_of(url);
    if e.is_timeout() {
        timed_out(&host, timeout)
    } else if e.is_connect() {
        http(format!("Could not reach {host}: {}.", innermost(e)))
    } else {
        http(format!(
            "The exchange with {host} failed: {}.",
            innermost(e)
        ))
    }
}

pub(crate) fn unexpected(status: StatusCode) -> SyncError {
    http(format!(
        "Server answered {} with an unexpected response.",
        status.as_u16()
    ))
}

const SHOWN_BODY_CHARS: usize = 300;

fn forbidden(message: impl Into<String>) -> SyncError {
    SyncError::new("sync.forbidden", message)
}

pub(crate) fn forbidden_text(bytes: &[u8]) -> SyncError {
    let text = String::from_utf8_lossy(bytes);
    let text = text.trim();
    if text.is_empty() {
        return forbidden("Server answered 403 with an unexpected response.");
    }
    let shown = match text.char_indices().nth(SHOWN_BODY_CHARS) {
        Some((cut, _)) => format!("{}…", &text[..cut]),
        None => text.to_string(),
    };
    forbidden(format!("Server answered 403: {shown}"))
}

pub(crate) fn retry_after(headers: &HeaderMap) -> Option<u64> {
    headers
        .get(RETRY_AFTER)?
        .to_str()
        .ok()?
        .trim()
        .parse::<u64>()
        .ok()
}

pub(crate) fn rate_limited(message: Option<String>, retry: Option<u64>) -> SyncError {
    let wait = match retry.map(|secs| secs.div_ceil(60).max(1)) {
        Some(1) => "Try again in 1 minute.".to_string(),
        Some(n) => format!("Try again in {n} minutes."),
        None => "Try again later.".to_string(),
    };
    SyncError::new(
        "sync.rate_limited",
        match message.filter(|m| !m.trim().is_empty()) {
            Some(m) => format!("{m} {wait}"),
            None => wait,
        },
    )
}

fn unix_secs() -> Result<u64, SyncError> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .map_err(|e| aside_failed(format!("the clock is before 1970: {e}")))
}

struct Local {
    dir: PathBuf,
    tokens: Arc<dyn TokenStore>,
    writing: Mutex<()>,
}

impl Local {
    fn guard(&self) -> Result<std::sync::MutexGuard<'_, ()>, SyncError> {
        self.writing.lock().map_err(|_| {
            SyncError::new(
                "sync.io",
                "The sync state is unusable after an earlier panic; restart WebBoard.",
            )
        })
    }

    fn read(&self) -> Result<Option<Stored>, SyncError> {
        let bytes = match fs::read(self.dir.join(FILE)) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(read_failed(e)),
        };
        serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(read_failed)
    }

    fn write(&self, stored: &Stored) -> Result<(), SyncError> {
        let json = serde_json::to_vec(stored).map_err(save_failed)?;
        replace_file(&self.dir, FILE, &json).map_err(save_failed)
    }

    fn swap(&self, stored: &Stored) -> Result<Option<std::io::Error>, SyncError> {
        let json = serde_json::to_vec(stored).map_err(save_failed)?;
        swap_file(&self.dir, FILE, &json).map_err(save_failed)
    }

    fn status(&self) -> Result<SyncStatus, SyncError> {
        Ok(match self.read()? {
            Some(stored) => SyncStatus {
                space: Some(stored.space),
                revoked: stored.revoked,
            },
            None => SyncStatus {
                space: None,
                revoked: false,
            },
        })
    }

    fn vacant(&self, secs: u64) -> Result<PathBuf, SyncError> {
        let names = std::iter::once(format!("sync.bad-{secs}.json"))
            .chain((1_u64..).map(|n| format!("sync.bad-{secs}-{n}.json")));
        names
            .map(|name| self.dir.join(name))
            .find_map(|path| match fs::symlink_metadata(&path) {
                Ok(_) => None,
                Err(e) if e.kind() == ErrorKind::NotFound => Some(Ok(path)),
                Err(e) => Some(Err(aside_failed(e))),
            })
            .unwrap_or_else(|| Err(aside_failed("no free name is left")))
    }

    fn reset(&self) -> Result<(), SyncError> {
        let _guard = self.guard()?;
        self.set_aside()
    }

    fn set_aside(&self) -> Result<(), SyncError> {
        let current = self.dir.join(FILE);
        match fs::symlink_metadata(&current) {
            Ok(_) => {}
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(aside_failed(e)),
        }
        let aside = self.vacant(unix_secs()?)?;
        fs::rename(current, aside).map_err(aside_failed)
    }

    fn revoke(&self, only: Option<&Member>) -> Result<bool, SyncError> {
        let _guard = self.guard()?;
        let mut stored = match (self.read()?, only) {
            (Some(stored), Some(m)) if stored.space.space_id != m.space_id => return Ok(false),
            (Some(stored), Some(_)) if stored.revoked => return Ok(true),
            (None, Some(_)) => return Ok(false),
            (None, None) => return Err(not_joined()),
            (Some(stored), _) => stored,
        };
        if let Some(m) = only {
            if self.tokens.get(&m.space_id)?.as_deref() != Some(m.token.as_str()) {
                return Ok(false);
            }
        }
        stored.revoked = true;
        self.write(&stored)?;
        self.tokens.delete(&stored.space.space_id)?;
        Ok(true)
    }

    fn member(&self) -> Result<Member, SyncError> {
        let stored = self.read()?.ok_or_else(not_joined)?;
        if stored.revoked {
            return Err(SyncError::new("sync.revoked", REVOKED));
        }
        let server = server_url(&stored.space.server).map_err(|e| {
            read_failed(format!(
                "its server address {} is refused: {}",
                stored.space.server, e.message
            ))
        })?;
        let token = self
            .tokens
            .get(&stored.space.space_id)?
            .ok_or_else(|| SyncError::new("keychain.missing", MISSING))?;
        Ok(Member {
            server,
            space_id: stored.space.space_id,
            token,
            account: stored.space.account,
            sync_off: stored.space.sync_off,
        })
    }

    fn turn_on(&self) -> Result<SpaceInfo, SyncError> {
        let _guard = self.guard()?;
        let mut stored = self.read()?.ok_or_else(not_joined)?;
        if stored.revoked {
            return Err(SyncError::new("sync.revoked", REVOKED));
        }
        if stored.space.sync_off {
            stored.space.sync_off = false;
            self.write(&stored)?;
        }
        Ok(stored.space)
    }

    fn learn_link(&self, space_id: &str, link_id: String) -> Result<(), SyncError> {
        let _guard = self.guard()?;
        match self.read()? {
            Some(mut stored)
                if !stored.revoked
                    && stored.space.space_id == space_id
                    && stored.space.account.is_some()
                    && stored.space.link_id.as_ref() != Some(&link_id) =>
            {
                stored.space.link_id = Some(link_id);
                self.write(&stored)
            }
            _ => Ok(()),
        }
    }

    fn forget(&self, space_id: &str) -> Result<bool, SyncError> {
        let _guard = self.guard()?;
        if self.read()?.map(|s| s.space.space_id).as_deref() != Some(space_id) {
            return Ok(false);
        }
        self.tokens.delete(space_id)?;
        self.set_aside()?;
        Ok(true)
    }

    fn enrol(&self, space: SpaceInfo, token: &str) -> Result<SpaceInfo, SyncError> {
        let _guard = self.guard()?;
        let previous = self.read()?.map(|s| s.space.space_id);
        self.tokens.put(&space.space_id, token)?;
        let saved = self.swap(&Stored {
            space: space.clone(),
            revoked: false,
        });
        match saved {
            Ok(None) => {}
            Ok(Some(e)) => return Err(unsynced(e)),
            Err(e) => {
                return Err(match self.tokens.delete(&space.space_id) {
                    Ok(()) => e,
                    Err(d) => SyncError::new(
                        e.code,
                        format!(
                            "{} The device token could not be removed: {}",
                            e.message, d.message
                        ),
                    ),
                })
            }
        }
        if let Some(old) = previous.filter(|old| *old != space.space_id) {
            self.tokens.delete(&old).map_err(|d| {
                SyncError::new(
                    "keychain.io",
                    format!(
                        "Joined space {}, but the device token of space {old} could not be removed: {}",
                        space.space_id, d.message
                    ),
                )
            })?;
        }
        Ok(space)
    }
}

struct Answered {
    status: StatusCode,
    retry: Option<u64>,
    bytes: Vec<u8>,
}

pub struct SyncClient {
    local: Arc<Local>,
    http: reqwest::Client,
    timeout: Duration,
}

impl SyncClient {
    pub fn new(dir: PathBuf, tokens: Arc<dyn TokenStore>, http: reqwest::Client) -> Self {
        Self {
            local: Arc::new(Local {
                dir,
                tokens,
                writing: Mutex::new(()),
            }),
            http,
            timeout: TIMEOUT,
        }
    }

    #[cfg(test)]
    fn with_timeout(self, timeout: Duration) -> Self {
        Self { timeout, ..self }
    }

    async fn off<T: Send + 'static>(
        &self,
        work: impl FnOnce(&Local) -> Result<T, SyncError> + Send + 'static,
    ) -> Result<T, SyncError> {
        let local = Arc::clone(&self.local);
        tokio::task::spawn_blocking(move || work(&local))
            .await
            .map_err(|e| SyncError::new("sync.io", format!("The sync state task stopped: {e}")))?
    }

    pub async fn status(&self) -> Result<SyncStatus, SyncError> {
        self.off(Local::status).await
    }

    pub async fn reset(&self) -> Result<(), SyncError> {
        self.off(Local::reset).await
    }

    pub async fn mark_revoked(&self) -> Result<(), SyncError> {
        self.off(|l| l.revoke(None).map(|_| ())).await
    }

    async fn send(&self, url: &Url, request: RequestBuilder) -> Result<Answered, SyncError> {
        let lost = |e: reqwest::Error| transport(url, self.timeout, &e);
        let response = request.timeout(self.timeout).send().await.map_err(lost)?;
        Ok(Answered {
            status: response.status(),
            retry: retry_after(response.headers()),
            bytes: response.bytes().await.map_err(lost)?.to_vec(),
        })
    }

    async fn accept<T: DeserializeOwned>(
        &self,
        answered: Answered,
        caller: Caller<'_>,
    ) -> Result<T, SyncError> {
        if !answered.status.is_success() {
            return Err(self.refusal(answered, caller).await);
        }
        serde_json::from_slice(&answered.bytes).map_err(|e| {
            http(format!(
                "Server answered {} with an unexpected response: {e}",
                answered.status.as_u16()
            ))
        })
    }

    async fn exchange<T: DeserializeOwned>(
        &self,
        url: &Url,
        request: RequestBuilder,
        caller: Caller<'_>,
    ) -> Result<T, SyncError> {
        let answered = self.send(url, request).await?;
        self.accept(answered, caller).await
    }

    async fn exchange_purchase<T: DeserializeOwned>(
        &self,
        url: &Url,
        request: RequestBuilder,
        caller: Caller<'_>,
    ) -> Result<T, SyncError> {
        let answered = self.send(url, request).await?;
        self.accept(answered, caller).await.map_err(answered_fault)
    }

    async fn held(&self, member: &Member, held: Held) -> Result<Entitlement, SyncError> {
        if let Some(link_id) = held.link_id {
            let space_id = member.space_id.clone();
            self.off(move |l| l.learn_link(&space_id, link_id)).await?;
        }
        Ok(held.entitlement)
    }

    async fn refusal(&self, answered: Answered, caller: Caller<'_>) -> SyncError {
        let Answered {
            status,
            retry,
            bytes,
        } = answered;
        let body = serde_json::from_slice::<ErrorBody>(&bytes).ok();
        if status == StatusCode::TOO_MANY_REQUESTS {
            return rate_limited(body.map(|b| b.message), retry);
        }
        let Some(body) = body else {
            return match status {
                StatusCode::FORBIDDEN => forbidden_text(&bytes),
                _ => unexpected(status),
            };
        };
        let answered = |b: &ErrorBody| {
            format!(
                "Server answered {} {}: {}",
                status.as_u16(),
                b.error,
                b.message
            )
        };
        match (status.as_u16(), caller) {
            (401, Caller::Member(member)) if member.account.is_some() => {
                SyncError::new("sync.unknown_account", body.message)
            }
            (401, _) => SyncError::new("sync.unauthorized", body.message),
            (402, _) if body.error == "lapsed" => SyncError::new("sync.lapsed", body.message),
            (403, _) if body.error == "update_required" => {
                SyncError::new("sync.update_required", body.message)
            }
            (403, Caller::Member(member)) if body.error == "revoked" => {
                let member = member.clone();
                match self.off(move |l| l.revoke(Some(&member))).await {
                    Ok(true) => SyncError::new("sync.revoked", body.message),
                    Ok(false) => http(answered(&body)),
                    Err(e) => e,
                }
            }
            (403, _) if body.error == "wrong_account" => {
                SyncError::new("sync.wrong_account", body.message)
            }
            (403, _) if body.error == "device_removed" => {
                SyncError::new("sync.device_removed", body.message)
            }
            (403, _) => forbidden(format!(
                "Server answered 403 {}: {}",
                body.error, body.message
            )),
            (404, Caller::Claim) => SyncError::new("sync.bad_code", body.message),
            (404, _) if body.error == "unknown_plan" => {
                SyncError::new("sync.unknown_plan", body.message)
            }
            (409, _) if body.error == "too_many_plans" => {
                SyncError::new("sync.too_many_plans", body.message)
            }
            (409, _) if body.error == "device_limit" => {
                SyncError::new("sync.device_limit", body.message)
            }
            (409, _) if body.error == "held_elsewhere" => {
                SyncError::new("sync.held_elsewhere", body.message)
            }
            (409, _) if body.error == "stale_proof" => {
                SyncError::new("sync.stale_proof", body.message)
            }
            (409, _) if body.error == "link_needed" => {
                SyncError::new("sync.link_needed", body.message)
            }
            (409, _) if body.error == "link_choice" => {
                SyncError::new("sync.link_choice", body.message)
            }
            (400, _) if body.error == "bad_proof" => SyncError::new("sync.bad_proof", body.message),
            (500, _) if body.error == "apple_not_configured" => {
                SyncError::new("sync.apple_not_configured", body.message)
            }
            (500, _) if body.error == "apple_key_refused" => {
                SyncError::new("sync.apple_key_refused", body.message)
            }
            (410, _) if body.error == "gone" => SyncError::new("sync.gone", body.message),
            (500, _) if body.error == "purge_pending" => {
                SyncError::new("sync.purge_pending", body.message)
            }
            (503, _) if body.error == "not_configured" => {
                SyncError::new("sync.not_configured", NOT_CONFIGURED)
            }
            (400..=499, _) => refused(answered(&body)),
            _ => http(answered(&body)),
        }
    }

    async fn enrol(
        &self,
        server: &Url,
        enrolled: Enrolled,
        device_id: &str,
        device_name: &str,
    ) -> Result<SpaceInfo, SyncError> {
        if enrolled.device_id != device_id {
            return Err(http(format!(
                "The server enrolled device {} instead of {device_id}.",
                enrolled.device_id
            )));
        }
        let space = SpaceInfo::original(
            server.origin().ascii_serialization(),
            enrolled.space_id,
            device_id.to_string(),
            device_name.to_string(),
        );
        self.store(space, enrolled.token).await
    }

    async fn store(&self, space: SpaceInfo, token: String) -> Result<SpaceInfo, SyncError> {
        self.off(move |l| l.enrol(space, &token)).await
    }

    async fn probe(&self) -> Result<(), SyncError> {
        self.off(|l| l.tokens.probe()).await
    }

    async fn readable(&self) -> Result<(), SyncError> {
        self.off(|l| l.read().map(|_| ())).await
    }

    pub async fn setup(
        &self,
        server: &str,
        secret: &str,
        device_id: &str,
        device_name: &str,
    ) -> Result<SpaceInfo, SyncError> {
        let server = server_url(server)?;
        self.readable().await?;
        self.probe().await?;
        let url = endpoint(&server, &["space"])?;
        let request = self
            .http
            .post(url.clone())
            .header(AUTHORIZATION, format!("Bearer {secret}"))
            .json(&serde_json::json!({ "deviceId": device_id, "deviceName": device_name }));
        let enrolled: Enrolled = self.exchange(&url, request, Caller::Setup).await?;
        self.enrol(&server, enrolled, device_id, device_name).await
    }

    pub async fn pair_join(
        &self,
        server: &str,
        code: &str,
        device_id: &str,
        device_name: &str,
    ) -> Result<SpaceInfo, SyncError> {
        let server = server_url(server)?;
        self.readable().await?;
        self.probe().await?;
        let url = endpoint(&server, &["pair", "claim"])?;
        let request = self.http.post(url.clone()).json(&serde_json::json!({
            "code": code,
            "deviceId": device_id,
            "deviceName": device_name
        }));
        let enrolled: Enrolled = self.exchange(&url, request, Caller::Claim).await?;
        self.enrol(&server, enrolled, device_id, device_name).await
    }

    pub(crate) async fn member(&self) -> Result<Member, SyncError> {
        self.off(Local::member).await
    }

    fn authorised(&self, member: &Member, method: reqwest::Method, url: &Url) -> RequestBuilder {
        self.http
            .request(method, url.clone())
            .header(AUTHORIZATION, format!("Bearer {}", member.token))
    }

    pub async fn pair_code(&self) -> Result<PairCode, SyncError> {
        let member = self.member().await?;
        let url = endpoint(&member.server, &["pair"])?;
        let request = self.authorised(&member, reqwest::Method::POST, &url);
        self.exchange(&url, request, Caller::Member(&member)).await
    }

    pub async fn ticket(&self, doc: &str) -> Result<Ticket, SyncError> {
        let member = self.member().await?;
        if member.sync_off {
            return Err(SyncError::new("sync.off", SYNC_OFF));
        }
        let room = member.room(doc)?;
        let url = endpoint(&member.server, &["ticket"])?;
        let request = self
            .authorised(&member, reqwest::Method::POST, &url)
            .json(&serde_json::json!({ "doc": room }));
        self.exchange(&url, request, Caller::Member(&member)).await
    }

    pub async fn devices(&self) -> Result<Vec<DeviceEntry>, SyncError> {
        let member = self.member().await?;
        let url = endpoint(&member.server, &["devices"])?;
        let request = self.authorised(&member, reqwest::Method::GET, &url);
        let list: Devices = self
            .exchange(&url, request, Caller::Member(&member))
            .await?;
        Ok(list.devices)
    }

    pub async fn remove_device(&self, id: &str) -> Result<(), SyncError> {
        let member = self.member().await?;
        let url = endpoint(&member.server, &["devices", id])?;
        let request = self.authorised(&member, reqwest::Method::DELETE, &url);
        let _: IgnoredAny = self
            .exchange(&url, request, Caller::Member(&member))
            .await?;
        Ok(())
    }

    pub async fn purge_plan(&self, doc: &str) -> Result<(), SyncError> {
        let member = self.member().await?;
        let room = member.room(doc)?;
        let url = endpoint(&member.server, &["plans", &room])?;
        let request = self.authorised(&member, reqwest::Method::DELETE, &url);
        let _: IgnoredAny = self
            .exchange(&url, request, Caller::Member(&member))
            .await?;
        Ok(())
    }

    async fn exchange_empty(
        &self,
        url: &Url,
        request: RequestBuilder,
        caller: Caller<'_>,
    ) -> Result<(), SyncError> {
        let answered = self.send(url, request).await?;
        if answered.status == StatusCode::NO_CONTENT {
            return Ok(());
        }
        Err(self.refusal(answered, caller).await)
    }

    async fn ready(&self, server: &str) -> Result<Url, SyncError> {
        let server = server_url(server)?;
        self.readable().await?;
        self.probe().await?;
        Ok(server)
    }

    pub async fn create_account(
        &self,
        server: &str,
        device: &Device,
    ) -> Result<SpaceInfo, SyncError> {
        let server = self.ready(server).await?;
        let url = endpoint(&server, &["v1", "accounts"])?;
        let request = self
            .http
            .post(url.clone())
            .json(&serde_json::json!({ "device": device }));
        let joined: Joined = self.exchange(&url, request, Caller::Setup).await?;
        if joined.account == ORIGINAL_SPACE {
            return Err(http(
                "The server answered a new account with the original space.",
            ));
        }
        let (space, token) = joined_space(&server, joined, device, true)?;
        self.store(space, token).await
    }

    pub async fn link_claim(
        &self,
        server: &str,
        code: &str,
        device: &Device,
    ) -> Result<SpaceInfo, SyncError> {
        let server = self.ready(server).await?;
        let url = endpoint(&server, &["v1", "link", "claim"])?;
        let request = self
            .http
            .post(url.clone())
            .json(&serde_json::json!({ "code": code, "device": device }));
        let joined: Joined = self.exchange(&url, request, Caller::Claim).await?;
        let (space, token) = joined_space(&server, joined, device, false)?;
        self.store(space, token).await
    }

    pub async fn link_code(&self) -> Result<PairCode, SyncError> {
        let member = self.member().await?;
        let url = endpoint(&member.server, &["v1", "link", "code"])?;
        let request = self.authorised(&member, reqwest::Method::POST, &url);
        self.exchange(&url, request, Caller::Member(&member)).await
    }

    pub async fn entitlement(&self) -> Result<Entitlement, SyncError> {
        let member = self.member().await?;
        let url = endpoint(&member.server, &["v1", "entitlement"])?;
        let request = self.authorised(&member, reqwest::Method::GET, &url);
        let held = self
            .exchange(&url, request, Caller::Member(&member))
            .await?;
        self.held(&member, held).await
    }

    pub async fn delete_account(&self) -> Result<(), SyncError> {
        let member = self.member().await?;
        let url = endpoint(&member.server, &["v1", "account"])?;
        let request = self.authorised(&member, reqwest::Method::DELETE, &url);
        self.exchange_empty(&url, request, Caller::Member(&member))
            .await?;
        let space_id = member.space_id.clone();
        self.off(move |l| l.forget(&space_id).map(|_| ())).await
    }

    pub async fn turn_on(&self) -> Result<SpaceInfo, SyncError> {
        self.off(Local::turn_on).await
    }

    pub async fn apple_transaction(&self, jws: &str) -> Result<Entitlement, SyncError> {
        let member = self.member().await?;
        let url = endpoint(&member.server, &["v1", "apple", "transactions"])?;
        let request = self
            .authorised(&member, reqwest::Method::POST, &url)
            .json(&serde_json::json!({ "jws": jws }));
        let held = self
            .exchange_purchase(&url, request, Caller::Member(&member))
            .await?;
        self.held(&member, held).await
    }

    pub async fn apple_claim(
        &self,
        server: &str,
        jws: &str,
        device: &Device,
        new_account: bool,
    ) -> Result<SpaceInfo, SyncError> {
        let server = self.ready(server).await?;
        let url = endpoint(&server, &["v1", "apple", "claim"])?;
        let request = self
            .http
            .post(url.clone())
            .json(&serde_json::json!({ "jws": jws, "device": device, "newAccount": new_account }));
        let joined: Joined = self.exchange_purchase(&url, request, Caller::Setup).await?;
        if joined.account == ORIGINAL_SPACE {
            return Err(answered_fault(http(
                "The server answered a restored purchase with the original space.",
            )));
        }
        let (space, token) =
            joined_space(&server, joined, device, false).map_err(answered_fault)?;
        self.store(space, token).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use mockito::{Matcher, Mock, Server, ServerGuard};
    use serde_json::{json, Value};
    use std::fs;
    use std::path::Path;
    use std::sync::Arc;
    use tempfile::TempDir;

    const SPACE: &str = "sp000000000";
    const DEVICE: &str = "devA0000000";
    const TOKEN: &str = "tok_SECRET_123";
    const NOT_JOINED: &str = "This device is not in a space yet. Set up sync or join with a code.";
    const MISSING: &str = "This device has no sync key. Join the space again with a pairing code.";
    const NOT_CONFIGURED: &str =
        "Sync is not set up on the server: its owner runs wrangler secret put SETUP_SECRET.";
    const SERVER_NOT_CONFIGURED: &str =
        "The server has no setup secret. Run wrangler secret put SETUP_SECRET.";
    const REVOKED: &str = "This device was removed from the space.";
    const UNKNOWN: &str = "This device is not known to the space. Set up sync again.";

    struct Fixture {
        dir: TempDir,
        tokens: Arc<MemoryTokens>,
        server: ServerGuard,
    }

    impl Fixture {
        async fn new() -> Self {
            Self {
                dir: TempDir::new().expect("temp dir"),
                tokens: Arc::new(MemoryTokens::new()),
                server: Server::new_async().await,
            }
        }

        fn client(&self) -> SyncClient {
            SyncClient::new(
                self.dir.path().to_path_buf(),
                self.tokens.clone(),
                http_client().expect("http client"),
            )
        }

        fn url(&self) -> String {
            self.server.url()
        }

        fn space(&self) -> SpaceInfo {
            SpaceInfo::original(self.url(), SPACE.into(), DEVICE.into(), "Mac".into())
        }

        fn join(&self) {
            fs::write(
                self.dir.path().join("sync.json"),
                json!({
                    "server": self.url(),
                    "spaceId": SPACE,
                    "deviceId": DEVICE,
                    "deviceName": "Mac",
                    "revoked": false
                })
                .to_string(),
            )
            .expect("write sync.json");
        }

        fn join_with_token(&self) {
            self.join();
            self.tokens.put(SPACE, TOKEN).expect("store the token");
        }

        fn sync_json(&self) -> Option<Vec<u8>> {
            match fs::read(self.dir.path().join("sync.json")) {
                Ok(bytes) => Some(bytes),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
                Err(e) => panic!("read sync.json: {e}"),
            }
        }

        fn token(&self) -> Option<String> {
            self.tokens.get(SPACE).expect("read the memory token")
        }

        async fn nothing(&mut self) -> Vec<Mock> {
            let mut mocks = Vec::new();
            for method in ["GET", "POST", "DELETE"] {
                mocks.push(
                    self.server
                        .mock(method, Matcher::Any)
                        .expect(0)
                        .create_async()
                        .await,
                );
            }
            mocks
        }

        async fn answer(&mut self, method: &str, path: &str, status: usize, body: Value) -> Mock {
            self.server
                .mock(method, path)
                .with_status(status)
                .with_header("content-type", "application/json")
                .with_body(body.to_string())
                .create_async()
                .await
        }
    }

    async fn assert_all(mocks: Vec<Mock>) {
        for m in mocks {
            m.assert_async().await;
        }
    }

    fn err(code: &'static str, message: &str) -> SyncError {
        SyncError {
            code,
            message: message.to_string(),
        }
    }

    fn enrolled(token: &str) -> Value {
        json!({ "spaceId": SPACE, "deviceId": DEVICE, "token": token })
    }

    #[cfg(unix)]
    struct ReadOnly<'a>(&'a Path);

    #[cfg(unix)]
    impl<'a> ReadOnly<'a> {
        fn new(dir: &'a Path) -> Self {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(dir, fs::Permissions::from_mode(0o555)).expect("chmod 555");
            Self(dir)
        }
    }

    #[cfg(unix)]
    impl Drop for ReadOnly<'_> {
        fn drop(&mut self) {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(self.0, fs::Permissions::from_mode(0o755)).expect("chmod 755");
        }
    }

    struct BrokenKeychain;

    impl TokenStore for BrokenKeychain {
        fn probe(&self) -> Result<(), SyncError> {
            Err(err("keychain.unavailable", "no keychain here"))
        }
        fn get(&self, _space: &str) -> Result<Option<String>, SyncError> {
            Err(err("keychain.unavailable", "no keychain here"))
        }
        fn put(&self, _space: &str, _token: &str) -> Result<(), SyncError> {
            Err(err("keychain.unavailable", "no keychain here"))
        }
        fn delete(&self, _space: &str) -> Result<(), SyncError> {
            Err(err("keychain.unavailable", "no keychain here"))
        }
    }

    fn bad_files(dir: &Path) -> Vec<String> {
        fs::read_dir(dir)
            .expect("read the dir")
            .map(|e| {
                e.expect("dir entry")
                    .file_name()
                    .to_string_lossy()
                    .into_owned()
            })
            .filter(|name| {
                name.strip_prefix("sync.bad-")
                    .and_then(|rest| rest.strip_suffix(".json"))
                    .is_some_and(|rest| {
                        let digits =
                            |d: &str| !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit());
                        match rest.split_once('-') {
                            Some((secs, n)) => digits(secs) && digits(n),
                            None => digits(rest),
                        }
                    })
            })
            .collect()
    }

    #[tokio::test]
    async fn the_secret_goes_only_as_bearer() {
        let mut f = Fixture::new().await;
        let m = f
            .server
            .mock("POST", "/space")
            .match_header("authorization", "Bearer s3cr3t")
            .match_body(Matcher::Json(
                json!({ "deviceId": DEVICE, "deviceName": "Mac" }),
            ))
            .with_status(200)
            .with_body(enrolled(TOKEN).to_string())
            .expect(1)
            .create_async()
            .await;
        let space = f
            .client()
            .setup(&f.url(), "s3cr3t", DEVICE, "Mac")
            .await
            .expect("setup");
        m.assert_async().await;
        assert_eq!(space, f.space());
        let stored = String::from_utf8(f.sync_json().expect("sync.json")).expect("utf-8");
        assert!(!stored.contains("s3cr3t"), "{stored}");
        assert_eq!(
            f.client().status().await.expect("status"),
            SyncStatus {
                space: Some(f.space()),
                revoked: false
            }
        );
    }

    #[tokio::test]
    async fn the_claim_carries_this_devices_id() {
        let mut f = Fixture::new().await;
        let m = f
            .server
            .mock("POST", "/pair/claim")
            .match_header("authorization", Matcher::Missing)
            .match_body(Matcher::Json(
                json!({ "code": "ABCD2345", "deviceId": DEVICE, "deviceName": "Mac" }),
            ))
            .with_status(200)
            .with_body(enrolled(TOKEN).to_string())
            .expect(1)
            .create_async()
            .await;
        let space = f
            .client()
            .pair_join(&f.url(), "ABCD2345", DEVICE, "Mac")
            .await
            .expect("pair_join");
        m.assert_async().await;
        assert_eq!(space, f.space());
        assert_eq!(f.token().as_deref(), Some(TOKEN));
    }

    #[tokio::test]
    async fn the_token_stays_in_the_keychain() {
        let mut f = Fixture::new().await;
        f.answer("POST", "/space", 200, enrolled(TOKEN)).await;
        let space = f
            .client()
            .setup(&f.url(), "s3cr3t", DEVICE, "Mac")
            .await
            .expect("setup");
        f.answer(
            "POST",
            "/pair",
            200,
            json!({ "code": "ABCD2345", "expiresAt": 1_700_000_600_000_i64 }),
        )
        .await;
        f.answer(
            "POST",
            "/ticket",
            200,
            json!({ "ticket": "tk_1", "expiresAt": 1_700_000_060_000_i64 }),
        )
        .await;
        f.answer(
            "GET",
            "/devices",
            200,
            json!({ "devices": [{ "id": DEVICE, "name": "Mac", "createdAt": 1, "lastSeenAt": 2, "current": true }] }),
        )
        .await;
        let client = f.client();
        let code = client.pair_code().await.expect("pair_code");
        let ticket = client.ticket("ix-sp000000000").await.expect("ticket");
        let devices = client.devices().await.expect("devices");
        let status = client.status().await.expect("status");
        assert_eq!(
            code,
            PairCode {
                code: "ABCD2345".into(),
                expires_at: 1_700_000_600_000
            }
        );
        assert_eq!(
            ticket,
            Ticket {
                ticket: "tk_1".into(),
                expires_at: 1_700_000_060_000
            }
        );
        assert_eq!(
            devices,
            vec![DeviceEntry {
                id: DEVICE.into(),
                name: "Mac".into(),
                created_at: 1,
                last_seen_at: 2,
                current: true
            }]
        );
        let jsons = [
            serde_json::to_string(&space).expect("json"),
            serde_json::to_string(&code).expect("json"),
            serde_json::to_string(&ticket).expect("json"),
            serde_json::to_string(&devices).expect("json"),
            serde_json::to_string(&status).expect("json"),
            String::from_utf8(f.sync_json().expect("sync.json")).expect("utf-8"),
        ];
        jsons
            .iter()
            .for_each(|j| assert!(!j.contains(TOKEN), "the token leaked into {j}"));
        assert_eq!(
            serde_json::to_value(&space).expect("json"),
            json!({ "server": f.url(), "spaceId": SPACE, "deviceId": DEVICE, "deviceName": "Mac" })
        );
        assert_eq!(
            serde_json::to_value(&status).expect("json"),
            json!({ "space": { "server": f.url(), "spaceId": SPACE, "deviceId": DEVICE, "deviceName": "Mac" }, "revoked": false })
        );
        assert_eq!(
            serde_json::to_value(&code).expect("json"),
            json!({ "code": "ABCD2345", "expiresAt": 1_700_000_600_000_i64 })
        );
        assert_eq!(
            serde_json::to_value(&devices).expect("json"),
            json!([{ "id": DEVICE, "name": "Mac", "createdAt": 1, "lastSeenAt": 2, "current": true }])
        );
        assert_eq!(f.token().as_deref(), Some(TOKEN));
    }

    #[tokio::test]
    async fn token_using_commands_send_the_token_as_bearer() {
        let mut f = Fixture::new().await;
        f.join_with_token();
        let bearer = format!("Bearer {TOKEN}");
        let ticket = f
            .server
            .mock("POST", "/ticket")
            .match_header("authorization", bearer.as_str())
            .match_body(Matcher::Json(json!({ "doc": "ix-sp000000000" })))
            .with_status(200)
            .with_body(json!({ "ticket": "tk_1", "expiresAt": 5 }).to_string())
            .expect(1)
            .create_async()
            .await;
        let remove = f
            .server
            .mock("DELETE", "/devices/dev00000000")
            .match_header("authorization", bearer.as_str())
            .with_status(200)
            .with_body(json!({ "closed": 1 }).to_string())
            .expect(1)
            .create_async()
            .await;
        let client = f.client();
        client.ticket("ix-sp000000000").await.expect("ticket");
        client
            .remove_device("dev00000000")
            .await
            .expect("remove_device");
        ticket.assert_async().await;
        remove.assert_async().await;
    }

    #[tokio::test]
    async fn the_probe_runs_before_any_request() {
        let mut f = Fixture::new().await;
        let mocks = f.nothing().await;
        let client = SyncClient::new(
            f.dir.path().to_path_buf(),
            Arc::new(BrokenKeychain),
            reqwest::Client::new(),
        );
        assert_eq!(
            client.setup(&f.url(), "s3cr3t", DEVICE, "Mac").await,
            Err(err("keychain.unavailable", "no keychain here"))
        );
        assert_eq!(
            client.pair_join(&f.url(), "ABCD2345", DEVICE, "Mac").await,
            Err(err("keychain.unavailable", "no keychain here"))
        );
        assert_all(mocks).await;
        assert_eq!(f.sync_json(), None);
    }

    #[tokio::test]
    async fn a_missing_token_is_keychain_missing() {
        let mut f = Fixture::new().await;
        f.join();
        let mocks = f.nothing().await;
        let client = f.client();
        let missing = Err(err("keychain.missing", MISSING));
        assert_eq!(
            client.ticket("ix-sp000000000").await.map(|_| ()),
            missing.clone()
        );
        assert_eq!(client.pair_code().await.map(|_| ()), missing.clone());
        assert_eq!(client.devices().await.map(|_| ()), missing.clone());
        assert_eq!(client.remove_device("dev00000000").await, missing);
        assert_all(mocks).await;
        assert_eq!(
            client.status().await,
            Ok(SyncStatus {
                space: Some(f.space()),
                revoked: false
            })
        );
    }

    #[tokio::test]
    async fn a_device_not_in_a_space_is_sync_not_joined() {
        let mut f = Fixture::new().await;
        let mocks = f.nothing().await;
        let client = f.client();
        let not_joined = Err(err("sync.not_joined", NOT_JOINED));
        assert_eq!(client.pair_code().await.map(|_| ()), not_joined.clone());
        assert_eq!(
            client.ticket("ix-sp000000000").await.map(|_| ()),
            not_joined.clone()
        );
        assert_eq!(client.devices().await.map(|_| ()), not_joined.clone());
        assert_eq!(
            client.remove_device("dev00000000").await,
            not_joined.clone()
        );
        assert_eq!(client.mark_revoked().await, not_joined);
        assert_all(mocks).await;
        assert_eq!(
            client.status().await,
            Ok(SyncStatus {
                space: None,
                revoked: false
            })
        );
    }

    #[tokio::test]
    async fn mark_revoked_persists_and_deletes_the_token() {
        let f = Fixture::new().await;
        f.join_with_token();
        let client = f.client();
        client.mark_revoked().await.expect("mark_revoked");
        let revoked = SyncStatus {
            space: Some(f.space()),
            revoked: true,
        };
        assert_eq!(client.status().await, Ok(revoked.clone()));
        assert_eq!(f.token(), None);
        assert_eq!(f.client().status().await, Ok(revoked));
    }

    #[tokio::test]
    async fn a_revoked_device_makes_no_request() {
        let mut f = Fixture::new().await;
        f.join_with_token();
        f.client().mark_revoked().await.expect("mark_revoked");
        let mocks = f.nothing().await;
        assert_eq!(
            f.client().ticket("ix-sp000000000").await.map(|_| ()),
            Err(err("sync.revoked", REVOKED))
        );
        assert_all(mocks).await;
    }

    #[tokio::test]
    async fn a_corrupt_sync_json_is_sync_io() {
        let mut f = Fixture::new().await;
        fs::write(f.dir.path().join("sync.json"), "{").expect("write");
        let mocks = f.nothing().await;
        let e = f.client().status().await.expect_err("a corrupt sync.json");
        assert_eq!(e.code, "sync.io");
        assert!(
            e.message.starts_with("Could not read the sync state: "),
            "{}",
            e.message
        );
        assert_all(mocks).await;
    }

    #[tokio::test]
    async fn reset_sets_the_sync_state_aside() {
        let mut f = Fixture::new().await;
        fs::write(f.dir.path().join("sync.json"), "{").expect("write");
        f.tokens.put(SPACE, TOKEN).expect("put");
        let mocks = f.nothing().await;
        let client = f.client();
        assert_eq!(client.reset().await, Ok(()));
        assert_eq!(f.sync_json(), None);
        let bad = bad_files(f.dir.path());
        assert_eq!(bad.len(), 1, "{bad:?}");
        assert_eq!(
            fs::read(f.dir.path().join(&bad[0])).expect("read"),
            b"{".to_vec()
        );
        assert_eq!(
            client.status().await,
            Ok(SyncStatus {
                space: None,
                revoked: false
            })
        );
        assert_eq!(f.token().as_deref(), Some(TOKEN));
        assert_eq!(client.reset().await, Ok(()));
        assert_eq!(bad_files(f.dir.path()).len(), 1);
        assert_all(mocks).await;
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_failed_reset_is_sync_io() {
        let f = Fixture::new().await;
        fs::write(f.dir.path().join("sync.json"), "{").expect("write");
        let e = {
            let _ro = ReadOnly::new(f.dir.path());
            f.client().reset().await.expect_err("a read-only dir")
        };
        assert_eq!(e.code, "sync.io");
        assert!(
            e.message
                .starts_with("Could not set the sync state aside: "),
            "{}",
            e.message
        );
        assert_eq!(f.sync_json(), Some(b"{".to_vec()));
        assert!(bad_files(f.dir.path()).is_empty());
    }

    #[tokio::test]
    async fn a_403_marks_the_device_revoked() {
        let mut f = Fixture::new().await;
        f.join_with_token();
        f.answer(
            "POST",
            "/ticket",
            403,
            json!({ "error": "revoked", "message": REVOKED }),
        )
        .await;
        let client = f.client();
        assert_eq!(
            client.ticket("ix-sp000000000").await.map(|_| ()),
            Err(err("sync.revoked", REVOKED))
        );
        assert_eq!(
            client.status().await,
            Ok(SyncStatus {
                space: Some(f.space()),
                revoked: true
            })
        );
        assert_eq!(f.token(), None);
    }

    #[tokio::test]
    async fn only_a_revoked_403_unpairs_the_device() {
        let mut f = Fixture::new().await;
        f.join_with_token();
        f.answer(
            "POST",
            "/ticket",
            403,
            json!({ "error": "forbidden", "message": "Not for you." }),
        )
        .await;
        let client = f.client();
        assert_eq!(
            client.ticket("ix-sp000000000").await.map(|_| ()),
            Err(err(
                "sync.forbidden",
                "Server answered 403 forbidden: Not for you."
            ))
        );
        assert_eq!(
            client.status().await,
            Ok(SyncStatus {
                space: Some(f.space()),
                revoked: false
            })
        );
        assert_eq!(f.token().as_deref(), Some(TOKEN));
    }

    #[tokio::test]
    async fn a_403_that_is_not_json_is_an_error_with_its_body() {
        let mut f = Fixture::new().await;
        f.join_with_token();
        f.server
            .mock("POST", "/ticket")
            .with_status(403)
            .with_body("  <h1>Blocked by the proxy</h1>\n")
            .create_async()
            .await;
        let client = f.client();
        assert_eq!(
            client.ticket("ix-sp000000000").await.map(|_| ()),
            Err(err(
                "sync.forbidden",
                "Server answered 403: <h1>Blocked by the proxy</h1>"
            ))
        );
        assert_eq!(client.status().await.map(|s| s.revoked), Ok(false));
        assert_eq!(f.token().as_deref(), Some(TOKEN));
    }

    #[test]
    fn a_long_or_empty_403_body_is_cut_or_called_unexpected() {
        let long = "é".repeat(SHOWN_BODY_CHARS + 50);
        assert_eq!(
            forbidden_text(long.as_bytes()),
            err(
                "sync.forbidden",
                &format!("Server answered 403: {}…", "é".repeat(SHOWN_BODY_CHARS))
            )
        );
        assert_eq!(
            forbidden_text(b" \n"),
            err(
                "sync.forbidden",
                "Server answered 403 with an unexpected response."
            )
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_403_whose_revoked_save_fails_is_sync_io() {
        let mut f = Fixture::new().await;
        f.join_with_token();
        let before = f.sync_json();
        let m = f
            .server
            .mock("POST", "/ticket")
            .with_status(403)
            .with_body(json!({ "error": "revoked", "message": REVOKED }).to_string())
            .expect(1)
            .create_async()
            .await;
        let e = {
            let _ro = ReadOnly::new(f.dir.path());
            f.client()
                .ticket("ix-sp000000000")
                .await
                .expect_err("a read-only dir")
        };
        assert_eq!(e.code, "sync.io");
        assert!(
            e.message.starts_with("Could not save the sync state: "),
            "{}",
            e.message
        );
        assert_eq!(f.sync_json(), before);
        assert_eq!(
            f.client().status().await,
            Ok(SyncStatus {
                space: Some(f.space()),
                revoked: false
            })
        );
        assert_eq!(f.token().as_deref(), Some(TOKEN));
        m.assert_async().await;
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_failed_sync_json_write_is_sync_io() {
        let mut f = Fixture::new().await;
        f.join_with_token();
        let e = {
            let _ro = ReadOnly::new(f.dir.path());
            f.client()
                .mark_revoked()
                .await
                .expect_err("a read-only dir")
        };
        assert_eq!(e.code, "sync.io");
        assert!(
            e.message.starts_with("Could not save the sync state: "),
            "{}",
            e.message
        );
        fs::remove_file(f.dir.path().join("sync.json")).expect("remove");
        f.answer("POST", "/space", 200, enrolled(TOKEN)).await;
        f.answer("POST", "/pair/claim", 200, enrolled(TOKEN)).await;
        let (setup, join) = {
            let _ro = ReadOnly::new(f.dir.path());
            let client = f.client();
            (
                client.setup(&f.url(), "s3cr3t", DEVICE, "Mac").await,
                client.pair_join(&f.url(), "ABCD2345", DEVICE, "Mac").await,
            )
        };
        [setup, join].into_iter().for_each(|r| {
            let e = r.expect_err("a read-only dir");
            assert_eq!(e.code, "sync.io");
            assert!(
                e.message.starts_with("Could not save the sync state: "),
                "{}",
                e.message
            );
        });
        assert_eq!(f.sync_json(), None);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn joining_keeps_the_tokens_when_only_the_folder_sync_failed() {
        use std::os::unix::fs::PermissionsExt;
        let mut f = Fixture::new().await;
        f.join_with_token();
        f.answer(
            "POST",
            "/space",
            200,
            json!({ "spaceId": OTHER, "deviceId": DEVICE, "token": "tok_NEW_456" }),
        )
        .await;
        let mode = |m: u32| {
            fs::set_permissions(f.dir.path(), fs::Permissions::from_mode(m)).expect("chmod")
        };
        mode(0o333);
        let synced = crate::fsutil::sync_dir(f.dir.path());
        let joined = f.client().setup(&f.url(), "s3cr3t", DEVICE, "Mac").await;
        mode(0o755);
        let cause = synced.expect_err("a folder that cannot be opened");
        assert_eq!(
            joined,
            Err(err(
                "sync.unsynced",
                &format!("This device has joined the sync space, but WebBoard could not make sure the disk keeps that: {cause}. If sync is off after the next start of WebBoard, set it up again.")
            ))
        );
        assert_eq!(
            f.tokens.get(OTHER).expect("get").as_deref(),
            Some("tok_NEW_456")
        );
        assert_eq!(f.token().as_deref(), Some(TOKEN));
        let status = f.client().status().await.expect("status");
        assert_eq!(status.space.expect("a space").space_id, OTHER);
        assert!(!status.revoked);
    }

    #[tokio::test]
    async fn a_429_carries_the_servers_message_and_the_wait() {
        let mut f = Fixture::new().await;
        f.join_with_token();
        let client = f.client();
        let pair = f
            .server
            .mock("POST", "/pair")
            .with_status(429)
            .with_header("retry-after", "600")
            .with_body(
                json!({ "error": "rate_limited", "message": "Three pairing codes are already live. Use one or wait until one expires." })
                    .to_string(),
            )
            .create_async()
            .await;
        assert_eq!(
            client.pair_code().await.map(|_| ()),
            Err(err(
                "sync.rate_limited",
                "Three pairing codes are already live. Use one or wait until one expires. Try again in 10 minutes."
            ))
        );
        pair.remove_async().await;
        for (wait, message) in [
            ("61", "Try again in 2 minutes."),
            ("30", "Try again in 1 minute."),
        ] {
            let m = f
                .server
                .mock("POST", "/pair")
                .with_status(429)
                .with_header("retry-after", wait)
                .create_async()
                .await;
            assert_eq!(
                client.pair_code().await.map(|_| ()),
                Err(err("sync.rate_limited", message))
            );
            m.remove_async().await;
        }
        f.server
            .mock("GET", "/devices")
            .with_status(429)
            .with_header("retry-after", "600")
            .create_async()
            .await;
        f.server
            .mock("DELETE", "/devices/dev00000000")
            .with_status(429)
            .with_header("retry-after", "600")
            .create_async()
            .await;
        let ten = Err(err("sync.rate_limited", "Try again in 10 minutes."));
        assert_eq!(client.devices().await.map(|_| ()), ten.clone());
        assert_eq!(client.remove_device("dev00000000").await, ten);
    }

    #[tokio::test]
    async fn a_429_without_a_usable_retry_after_says_later() {
        let mut f = Fixture::new().await;
        f.join_with_token();
        let client = f.client();
        let daily =
            json!({ "error": "rate_limited", "message": "Daily limit reached." }).to_string();
        for wait in [None, Some("soon")] {
            let mut m = f
                .server
                .mock("POST", "/pair")
                .with_status(429)
                .with_body(&daily);
            if let Some(w) = wait {
                m = m.with_header("retry-after", w);
            }
            let m = m.create_async().await;
            assert_eq!(
                client.pair_code().await.map(|_| ()),
                Err(err(
                    "sync.rate_limited",
                    "Daily limit reached. Try again later."
                ))
            );
            m.remove_async().await;
        }
        let html = f
            .server
            .mock("POST", "/pair")
            .with_status(429)
            .with_header("content-type", "text/html")
            .with_body("<html>Error 1015</html>")
            .create_async()
            .await;
        assert_eq!(
            client.pair_code().await.map(|_| ()),
            Err(err("sync.rate_limited", "Try again later."))
        );
        html.remove_async().await;
        let empty = f
            .server
            .mock("POST", "/pair")
            .with_status(429)
            .expect(1)
            .create_async()
            .await;
        assert_eq!(
            client.pair_code().await.map(|_| ()),
            Err(err("sync.rate_limited", "Try again later."))
        );
        empty.assert_async().await;
    }

    #[tokio::test]
    async fn only_webboard_rokass_org_is_accepted() {
        let mut f = Fixture::new().await;
        let mocks = f.nothing().await;
        let client = f.client();
        let host = Err(err(
            "sync.host",
            "This build syncs only with webboard.rokass.org.",
        ));
        assert_eq!(
            client
                .setup("https://example.org", "s3cr3t", DEVICE, "Mac")
                .await,
            host.clone()
        );
        assert_eq!(
            client
                .pair_join("https://example.org", "ABCD2345", DEVICE, "Mac")
                .await,
            host
        );
        let address = Err(err(
            "sync.http",
            "The server address must start with https://",
        ));
        for bad in [
            "http://webboard.rokass.org",
            "https://webboard.rokass.org/space",
            "webboard.rokass.org",
            "https://webboard.rokass.org?x=1",
            "",
        ] {
            assert_eq!(
                client.setup(bad, "s3cr3t", DEVICE, "Mac").await,
                address.clone(),
                "{bad}"
            );
        }
        assert_eq!(
            client
                .pair_join(
                    "https://webboard.rokass.org:8443",
                    "ABCD2345",
                    DEVICE,
                    "Mac"
                )
                .await,
            Err(err(
                "sync.host",
                "This build syncs only with webboard.rokass.org."
            ))
        );
        assert_all(mocks).await;
        assert_eq!(f.sync_json(), None);
    }

    #[tokio::test]
    async fn a_503_not_configured_is_sync_not_configured() {
        let mut f = Fixture::new().await;
        f.join_with_token();
        let before = f.sync_json();
        let body = json!({ "error": "not_configured", "message": SERVER_NOT_CONFIGURED });
        for (method, path) in [
            ("POST", "/space"),
            ("POST", "/pair/claim"),
            ("POST", "/pair"),
            ("POST", "/ticket"),
            ("GET", "/devices"),
            ("DELETE", "/devices/dev00000000"),
        ] {
            f.answer(method, path, 503, body.clone()).await;
        }
        let client = f.client();
        let nc = Err(err("sync.not_configured", NOT_CONFIGURED));
        assert_eq!(
            client
                .setup(&f.url(), "s3cr3t", DEVICE, "Mac")
                .await
                .map(|_| ()),
            nc.clone()
        );
        assert_eq!(
            client
                .pair_join(&f.url(), "ABCD2345", DEVICE, "Mac")
                .await
                .map(|_| ()),
            nc.clone()
        );
        assert_eq!(client.pair_code().await.map(|_| ()), nc.clone());
        assert_eq!(
            client.ticket("ix-sp000000000").await.map(|_| ()),
            nc.clone()
        );
        assert_eq!(client.devices().await.map(|_| ()), nc.clone());
        assert_eq!(client.remove_device("dev00000000").await, nc);
        assert_eq!(f.sync_json(), before);
    }

    #[tokio::test]
    async fn an_unreadable_refusal_or_a_json_5xx_is_sync_http_and_a_json_4xx_is_sync_refused() {
        let mut f = Fixture::new().await;
        f.join_with_token();
        let client = f.client();
        let html = f
            .server
            .mock("POST", "/ticket")
            .with_status(502)
            .with_header("content-type", "text/html")
            .with_body("<html>Bad gateway</html>")
            .create_async()
            .await;
        assert_eq!(
            client.ticket("ix-sp000000000").await.map(|_| ()),
            Err(err(
                "sync.http",
                "Server answered 502 with an unexpected response."
            ))
        );
        html.remove_async().await;
        f.answer(
            "POST",
            "/ticket",
            500,
            json!({ "error": "x", "message": "y" }),
        )
        .await;
        assert_eq!(
            client.ticket("ix-sp000000000").await.map(|_| ()),
            Err(err("sync.http", "Server answered 500 x: y"))
        );
        f.answer(
            "DELETE",
            "/devices/dev00000000",
            404,
            json!({ "error": "not_found", "message": "This device is not in the space." }),
        )
        .await;
        assert_eq!(
            client.remove_device("dev00000000").await,
            Err(err(
                "sync.refused",
                "Server answered 404 not_found: This device is not in the space."
            ))
        );
        for (status, error, message, code) in [
            (
                400,
                "bad_request",
                "The document id is not valid. Update WebBoard on this device.",
                "sync.refused",
            ),
            (404, "not_found", "Not found.", "sync.refused"),
            (405, "not_found", "Not found.", "sync.refused"),
            (
                413,
                "too_large",
                "The request is too large.",
                "sync.refused",
            ),
            (499, "closed", "Closed.", "sync.refused"),
            (500, "internal", "boom", "sync.http"),
            (503, "busy", "Try later.", "sync.http"),
        ] {
            let m = f
                .answer(
                    "POST",
                    "/ticket",
                    status,
                    json!({ "error": error, "message": message }),
                )
                .await;
            assert_eq!(
                client.ticket("ix-sp000000000").await.map(|_| ()),
                Err(err(
                    code,
                    &format!("Server answered {status} {error}: {message}")
                ))
            );
            m.remove_async().await;
        }
    }

    #[tokio::test]
    async fn a_404_on_claim_is_sync_bad_code() {
        let mut f = Fixture::new().await;
        let wrong =
            "The pairing code is wrong, used or expired. Show a new code on a device in the space.";
        f.answer(
            "POST",
            "/pair/claim",
            404,
            json!({ "error": "bad_code", "message": wrong }),
        )
        .await;
        assert_eq!(
            f.client()
                .pair_join(&f.url(), "ABCD2345", DEVICE, "Mac")
                .await,
            Err(err("sync.bad_code", wrong))
        );
        assert_eq!(f.sync_json(), None);
        assert_eq!(f.token(), None);
    }

    #[tokio::test]
    async fn a_401_carries_the_servers_message() {
        let mut f = Fixture::new().await;
        f.answer(
            "POST",
            "/space",
            401,
            json!({ "error": "unauthorized", "message": "The setup secret is not correct." }),
        )
        .await;
        assert_eq!(
            f.client().setup(&f.url(), "s3cr3t", DEVICE, "Mac").await,
            Err(err("sync.unauthorized", "The setup secret is not correct."))
        );
        assert_eq!(f.sync_json(), None);
        assert_eq!(f.token(), None);
        f.join_with_token();
        f.answer(
            "GET",
            "/devices",
            401,
            json!({ "error": "unauthorized", "message": UNKNOWN }),
        )
        .await;
        assert_eq!(
            f.client().devices().await.map(|_| ()),
            Err(err("sync.unauthorized", UNKNOWN))
        );
    }

    #[tokio::test]
    async fn joining_again_readmits_a_removed_device() {
        let mut f = Fixture::new().await;
        f.join_with_token();
        f.client().mark_revoked().await.expect("mark_revoked");
        f.answer("POST", "/pair/claim", 200, enrolled("tok_NEW_456"))
            .await;
        let client = f.client();
        let space = client
            .pair_join(&f.url(), "ABCD2345", DEVICE, "Mac")
            .await
            .expect("pair_join");
        assert_eq!(space, f.space());
        assert_eq!(
            client.status().await,
            Ok(SyncStatus {
                space: Some(f.space()),
                revoked: false
            })
        );
        assert_eq!(f.token().as_deref(), Some("tok_NEW_456"));
    }

    #[tokio::test]
    async fn a_connect_error_is_sync_http_naming_the_cause() {
        let f = Fixture::new().await;
        let port = {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
            listener.local_addr().expect("addr").port()
        };
        let e = f
            .client()
            .setup(&format!("http://127.0.0.1:{port}"), "s3cr3t", DEVICE, "Mac")
            .await
            .expect_err("nothing listens");
        assert_eq!(e.code, "sync.http");
        assert!(
            e.message.starts_with("Could not reach 127.0.0.1: "),
            "{}",
            e.message
        );
    }

    #[tokio::test]
    async fn a_silent_server_times_out() {
        let f = Fixture::new().await;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
        let port = listener.local_addr().expect("addr").port();
        let started = std::time::Instant::now();
        let e = f
            .client()
            .with_timeout(Duration::from_millis(200))
            .setup(&format!("http://127.0.0.1:{port}"), "s3cr3t", DEVICE, "Mac")
            .await
            .expect_err("the server never answers");
        let waited = started.elapsed();
        drop(listener);
        assert_eq!(
            e,
            err("sync.http", "127.0.0.1 did not answer within 0.2 s.")
        );
        assert!(waited >= Duration::from_millis(200), "{waited:?}");
        assert!(waited < Duration::from_secs(5), "{waited:?}");
    }

    #[tokio::test]
    async fn requests_time_out_after_10_s_by_default() {
        let f = Fixture::new().await;
        let timeout = f.client().timeout;
        assert_eq!(timeout, Duration::from_secs(10));
        assert_eq!(
            timed_out("webboard.rokass.org", timeout),
            err(
                "sync.http",
                "webboard.rokass.org did not answer within 10 s."
            )
        );
    }

    struct SlowTokens;

    impl TokenStore for SlowTokens {
        fn probe(&self) -> Result<(), SyncError> {
            Ok(())
        }
        fn get(&self, _space: &str) -> Result<Option<String>, SyncError> {
            std::thread::sleep(Duration::from_secs(2));
            Ok(None)
        }
        fn put(&self, _space: &str, _token: &str) -> Result<(), SyncError> {
            Ok(())
        }
        fn delete(&self, _space: &str) -> Result<(), SyncError> {
            Ok(())
        }
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_slow_keychain_does_not_hold_up_other_commands() {
        let f = Fixture::new().await;
        f.join();
        let client = SyncClient::new(
            f.dir.path().to_path_buf(),
            Arc::new(SlowTokens),
            reqwest::Client::new(),
        );
        let started = std::time::Instant::now();
        let (ticket, (status, status_at)) = tokio::join!(client.ticket("ix-sp000000000"), async {
            let status = client.status().await;
            (status, started.elapsed())
        });
        assert_eq!(ticket.map(|_| ()), Err(err("keychain.missing", MISSING)));
        assert_eq!(
            status,
            Ok(SyncStatus {
                space: Some(f.space()),
                revoked: false
            })
        );
        assert!(status_at < Duration::from_millis(500), "{status_at:?}");
        assert!(started.elapsed() >= Duration::from_secs(2));
    }

    #[tokio::test]
    async fn sync_requests_carry_the_webboard_user_agent() {
        let mut f = Fixture::new().await;
        let m = f
            .server
            .mock("POST", "/space")
            .match_header(
                "user-agent",
                format!(
                    "WebBoard/{} (+https://webboard.rokass.org)",
                    env!("CARGO_PKG_VERSION")
                )
                .as_str(),
            )
            .with_status(200)
            .with_body(enrolled(TOKEN).to_string())
            .expect(1)
            .create_async()
            .await;
        let client = SyncClient::new(
            f.dir.path().to_path_buf(),
            f.tokens.clone(),
            http_client().expect("http client"),
        );
        client
            .setup(&f.url(), "s3cr3t", DEVICE, "Mac")
            .await
            .expect("setup");
        m.assert_async().await;
    }

    #[tokio::test]
    async fn a_garbled_success_is_sync_http() {
        let mut f = Fixture::new().await;
        f.server
            .mock("POST", "/space")
            .with_status(200)
            .with_body("not json")
            .create_async()
            .await;
        assert_eq!(
            f.client().setup(&f.url(), "s3cr3t", DEVICE, "Mac").await,
            Err(err(
                "sync.http",
                "Server answered 200 with an unexpected response: expected ident at line 1 column 2"
            ))
        );
        assert_eq!(f.sync_json(), None);
        assert_eq!(f.token(), None);
    }

    const OTHER: &str = "sp111111111";

    #[derive(Default)]
    struct Counting {
        inner: MemoryTokens,
        gets: std::sync::atomic::AtomicUsize,
        broken_delete: bool,
    }

    impl Counting {
        fn breaking_delete() -> Self {
            Self {
                broken_delete: true,
                ..Self::default()
            }
        }

        fn gets(&self) -> usize {
            self.gets.load(std::sync::atomic::Ordering::SeqCst)
        }
    }

    impl TokenStore for Counting {
        fn probe(&self) -> Result<(), SyncError> {
            self.inner.probe()
        }
        fn get(&self, space: &str) -> Result<Option<String>, SyncError> {
            self.gets.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            self.inner.get(space)
        }
        fn put(&self, space: &str, token: &str) -> Result<(), SyncError> {
            self.inner.put(space, token)
        }
        fn delete(&self, space: &str) -> Result<(), SyncError> {
            if self.broken_delete {
                return Err(err("keychain.io", "The keychain failed: delete refused"));
            }
            self.inner.delete(space)
        }
    }

    fn write_space(dir: &Path, server: &str, space: &str) {
        fs::write(
            dir.join("sync.json"),
            json!({ "server": server, "spaceId": space, "deviceId": DEVICE, "deviceName": "Mac", "revoked": false })
                .to_string(),
        )
        .expect("write sync.json");
    }

    #[tokio::test]
    async fn the_four_token_commands_report_an_unreadable_state() {
        let mut f = Fixture::new().await;
        f.tokens.put(SPACE, TOKEN).expect("put");
        let mocks = f.nothing().await;
        let client = f.client();
        for contents in [
            "{".to_string(),
            json!({ "server": "https://example.org", "spaceId": SPACE, "deviceId": DEVICE, "deviceName": "Mac", "revoked": false }).to_string(),
        ] {
            fs::write(f.dir.path().join("sync.json"), &contents).expect("write");
            let results = [
                client.pair_code().await.map(|_| ()),
                client.ticket("ix-sp000000000").await.map(|_| ()),
                client.devices().await.map(|_| ()),
                client.remove_device("dev00000000").await,
            ];
            results.into_iter().for_each(|r| {
                let e = r.expect_err("an unreadable sync state");
                assert_eq!(e.code, "sync.io", "{contents}: {}", e.message);
                assert!(
                    e.message.starts_with("Could not read the sync state: "),
                    "{}",
                    e.message
                );
            });
        }
        assert_all(mocks).await;
    }

    #[tokio::test]
    async fn an_unreadable_state_stops_setup_and_join_before_any_request() {
        let mut f = Fixture::new().await;
        let mocks = f.nothing().await;
        let client = f.client();
        fs::write(f.dir.path().join("sync.json"), "{").expect("write");
        let results = [
            client.setup(&f.url(), "s3cr3t", DEVICE, "Mac").await,
            client.pair_join(&f.url(), "ABCD-EFGH", DEVICE, "Mac").await,
        ];
        results.into_iter().for_each(|r| {
            let e = r.expect_err("an unreadable sync state");
            assert_eq!(e.code, "sync.io", "{}", e.message);
            assert!(
                e.message.starts_with("Could not read the sync state: "),
                "{}",
                e.message
            );
        });
        assert_eq!(f.sync_json(), Some(b"{".to_vec()));
        assert_eq!(f.token(), None);
        assert_all(mocks).await;
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_failed_enrol_save_removes_the_new_token() {
        let mut f = Fixture::new().await;
        f.answer("POST", "/space", 200, enrolled(TOKEN)).await;
        let e = {
            let _ro = ReadOnly::new(f.dir.path());
            f.client()
                .setup(&f.url(), "s3cr3t", DEVICE, "Mac")
                .await
                .expect_err("a read-only dir")
        };
        assert_eq!(e.code, "sync.io");
        assert!(
            e.message.starts_with("Could not save the sync state: "),
            "{}",
            e.message
        );
        assert!(!e.message.contains("could not be removed"), "{}", e.message);
        assert_eq!(f.token(), None);
        let tokens = Arc::new(Counting::breaking_delete());
        let client = SyncClient::new(
            f.dir.path().to_path_buf(),
            tokens.clone(),
            reqwest::Client::new(),
        );
        let e = {
            let _ro = ReadOnly::new(f.dir.path());
            client
                .setup(&f.url(), "s3cr3t", DEVICE, "Mac")
                .await
                .expect_err("a read-only dir")
        };
        assert_eq!(e.code, "sync.io");
        assert!(
            e.message.starts_with("Could not save the sync state: "),
            "{}",
            e.message
        );
        assert!(
            e.message.ends_with(
                " The device token could not be removed: The keychain failed: delete refused"
            ),
            "{}",
            e.message
        );
        assert_eq!(f.sync_json(), None);
    }

    #[tokio::test]
    async fn enrolling_into_another_space_deletes_the_old_token() {
        let mut f = Fixture::new().await;
        f.join_with_token();
        f.answer(
            "POST",
            "/pair/claim",
            200,
            json!({ "spaceId": OTHER, "deviceId": DEVICE, "token": "tok_NEW_456" }),
        )
        .await;
        let client = f.client();
        let space = client
            .pair_join(&f.url(), "ABCD2345", DEVICE, "Mac")
            .await
            .expect("pair_join");
        assert_eq!(space.space_id, OTHER);
        assert_eq!(f.token(), None);
        assert_eq!(
            f.tokens.get(OTHER).expect("get").as_deref(),
            Some("tok_NEW_456")
        );
        let tokens = Arc::new(Counting::breaking_delete());
        tokens.put(OTHER, "tok_NEW_456").expect("put");
        let client = SyncClient::new(
            f.dir.path().to_path_buf(),
            tokens.clone(),
            reqwest::Client::new(),
        );
        f.answer("POST", "/space", 200, enrolled("tok_THIRD_789"))
            .await;
        assert_eq!(
            client.setup(&f.url(), "s3cr3t", DEVICE, "Mac").await,
            Err(err(
                "keychain.io",
                "Joined space sp000000000, but the device token of space sp111111111 could not be removed: The keychain failed: delete refused"
            ))
        );
        assert_eq!(
            client.status().await,
            Ok(SyncStatus {
                space: Some(f.space()),
                revoked: false
            })
        );
        assert_eq!(
            tokens.get(SPACE).expect("get").as_deref(),
            Some("tok_THIRD_789")
        );
    }

    #[tokio::test]
    async fn a_late_403_leaves_a_newly_joined_space_alone() {
        let mut f = Fixture::new().await;
        f.join_with_token();
        f.tokens.put(OTHER, "tok_OTHER").expect("put");
        let dir = f.dir.path().to_path_buf();
        let server = f.url();
        let m = f
            .server
            .mock("POST", "/ticket")
            .with_status(403)
            .with_body_from_request(move |_| {
                write_space(&dir, &server, OTHER);
                json!({ "error": "revoked", "message": REVOKED })
                    .to_string()
                    .into_bytes()
            })
            .expect(1)
            .create_async()
            .await;
        let client = f.client();
        assert_eq!(
            client.ticket("ix-sp000000000").await.map(|_| ()),
            Err(err(
                "sync.http",
                "Server answered 403 revoked: This device was removed from the space."
            ))
        );
        m.assert_async().await;
        let status = client.status().await.expect("status");
        assert!(!status.revoked);
        assert_eq!(status.space.map(|s| s.space_id).as_deref(), Some(OTHER));
        assert_eq!(f.token().as_deref(), Some(TOKEN));
        assert_eq!(
            f.tokens.get(OTHER).expect("get").as_deref(),
            Some("tok_OTHER")
        );
    }

    #[tokio::test]
    async fn a_second_403_after_the_first_revoked_the_space_is_still_revoked() {
        let mut f = Fixture::new().await;
        f.join_with_token();
        let path = f.dir.path().join("sync.json");
        let server = f.url();
        let tokens = f.tokens.clone();
        let m = f
            .server
            .mock("POST", "/ticket")
            .match_header("authorization", format!("Bearer {TOKEN}").as_str())
            .with_status(403)
            .with_body_from_request(move |_| {
                fs::write(
                    &path,
                    json!({ "server": server, "spaceId": SPACE, "deviceId": DEVICE, "deviceName": "Mac", "revoked": true })
                        .to_string(),
                )
                .expect("write the first 403's revoked state");
                tokens.delete(SPACE).expect("delete the token as the first 403 did");
                json!({ "error": "revoked", "message": REVOKED })
                    .to_string()
                    .into_bytes()
            })
            .expect(1)
            .create_async()
            .await;
        let client = f.client();
        assert_eq!(
            client.ticket("ix-sp000000000").await.map(|_| ()),
            Err(err("sync.revoked", REVOKED))
        );
        m.assert_async().await;
        assert_eq!(
            client.status().await,
            Ok(SyncStatus {
                space: Some(f.space()),
                revoked: true
            })
        );
        assert_eq!(f.token(), None);
    }

    #[tokio::test]
    async fn a_late_403_with_the_old_token_leaves_a_rejoin_of_the_same_space_alone() {
        let mut f = Fixture::new().await;
        f.join_with_token();
        let dir = f.dir.path().to_path_buf();
        let server = f.url();
        let tokens = f.tokens.clone();
        let m = f
            .server
            .mock("POST", "/ticket")
            .match_header("authorization", format!("Bearer {TOKEN}").as_str())
            .with_status(403)
            .with_body_from_request(move |_| {
                write_space(&dir, &server, SPACE);
                tokens.put(SPACE, "tok_NEW_456").expect("put the new token");
                json!({ "error": "revoked", "message": REVOKED })
                    .to_string()
                    .into_bytes()
            })
            .expect(1)
            .create_async()
            .await;
        let client = f.client();
        assert_eq!(
            client.ticket("ix-sp000000000").await.map(|_| ()),
            Err(err(
                "sync.http",
                "Server answered 403 revoked: This device was removed from the space."
            ))
        );
        m.assert_async().await;
        assert_eq!(
            client.status().await,
            Ok(SyncStatus {
                space: Some(f.space()),
                revoked: false
            })
        );
        assert_eq!(f.token().as_deref(), Some("tok_NEW_456"));
    }

    #[tokio::test]
    async fn a_reset_never_overwrites_an_earlier_one() {
        let f = Fixture::new().await;
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock")
            .as_secs();
        (now..now + 5).for_each(|t| {
            fs::write(
                f.dir.path().join(format!("sync.bad-{t}.json")),
                t.to_string(),
            )
            .expect("write");
        });
        let client = f.client();
        fs::write(f.dir.path().join("sync.json"), "{").expect("write");
        assert_eq!(client.reset().await, Ok(()));
        fs::write(f.dir.path().join("sync.json"), "[").expect("write");
        assert_eq!(client.reset().await, Ok(()));
        (now..now + 5).for_each(|t| {
            assert_eq!(
                fs::read_to_string(f.dir.path().join(format!("sync.bad-{t}.json"))).expect("read"),
                t.to_string()
            );
        });
        let mut set_aside = bad_files(f.dir.path())
            .into_iter()
            .filter(|n| n.contains('-') && n.matches('-').count() == 2)
            .map(|n| fs::read_to_string(f.dir.path().join(n)).expect("read"))
            .collect::<Vec<_>>();
        set_aside.sort();
        assert_eq!(set_aside, vec!["[".to_string(), "{".to_string()]);
        assert_eq!(f.sync_json(), None);
    }

    #[tokio::test]
    async fn a_zero_or_blank_rate_limit_still_reads_well() {
        let mut f = Fixture::new().await;
        f.join_with_token();
        let client = f.client();
        for (wait, body, message) in [
            ("0", None, "Try again in 1 minute."),
            (
                "0",
                Some(json!({ "error": "rate_limited", "message": "" })),
                "Try again in 1 minute.",
            ),
            (
                "120",
                Some(json!({ "error": "rate_limited", "message": "  \n" })),
                "Try again in 2 minutes.",
            ),
        ] {
            let mut m = f
                .server
                .mock("POST", "/pair")
                .with_status(429)
                .with_header("retry-after", wait);
            if let Some(b) = body {
                m = m.with_body(b.to_string());
            }
            let m = m.create_async().await;
            assert_eq!(
                client.pair_code().await.map(|_| ()),
                Err(err("sync.rate_limited", message)),
                "{wait}"
            );
            m.remove_async().await;
        }
        let blank = f
            .server
            .mock("POST", "/pair")
            .with_status(429)
            .with_body(json!({ "error": "rate_limited", "message": " " }).to_string())
            .create_async()
            .await;
        assert_eq!(
            client.pair_code().await.map(|_| ()),
            Err(err("sync.rate_limited", "Try again later."))
        );
        blank.assert_async().await;
    }

    #[tokio::test]
    async fn a_tampered_server_is_refused_before_the_keychain() {
        let mut f = Fixture::new().await;
        let tokens = Arc::new(Counting::default());
        tokens.put(SPACE, TOKEN).expect("put");
        write_space(f.dir.path(), "https://example.org", SPACE);
        let mocks = f.nothing().await;
        let client = SyncClient::new(
            f.dir.path().to_path_buf(),
            tokens.clone(),
            reqwest::Client::new(),
        );
        let e = client
            .ticket("ix-sp000000000")
            .await
            .expect_err("a tampered server");
        assert_eq!(e.code, "sync.io");
        assert_eq!(
            e.message,
            "Could not read the sync state: its server address https://example.org is refused: This build syncs only with webboard.rokass.org."
        );
        assert_eq!(tokens.gets(), 0);
        assert_all(mocks).await;
    }

    #[tokio::test]
    async fn a_server_enrolling_another_device_is_sync_http() {
        let mut f = Fixture::new().await;
        f.answer(
            "POST",
            "/space",
            200,
            json!({ "spaceId": SPACE, "deviceId": "devB0000000", "token": TOKEN }),
        )
        .await;
        assert_eq!(
            f.client().setup(&f.url(), "s3cr3t", DEVICE, "Mac").await,
            Err(err(
                "sync.http",
                "The server enrolled device devB0000000 instead of devA0000000."
            ))
        );
        assert_eq!(f.sync_json(), None);
        assert_eq!(f.token(), None);
    }

    #[tokio::test]
    #[should_panic(expected = "read sync.json")]
    async fn the_sync_json_helper_panics_on_a_real_read_error() {
        let f = Fixture::new().await;
        fs::create_dir(f.dir.path().join("sync.json")).expect("mkdir");
        f.sync_json();
    }

    const GONE: &str = "This plan was deleted forever on another device.";
    const PURGE_PENDING: &str = "The plan is deleted, but the server has not erased its history yet. It tries again every minute.";

    #[tokio::test]
    async fn purge_plan_sends_a_delete_with_the_token_as_bearer() {
        let mut f = Fixture::new().await;
        f.join_with_token();
        let purge = f
            .server
            .mock("DELETE", "/plans/pl0000000001")
            .match_header("authorization", format!("Bearer {TOKEN}").as_str())
            .with_status(200)
            .with_header("content-type", "application/json")
            .with_body(json!({ "closed": 2 }).to_string())
            .expect(2)
            .create_async()
            .await;
        let client = f.client();
        assert_eq!(client.purge_plan("pl0000000001").await, Ok(()));
        assert_eq!(client.purge_plan("pl0000000001").await, Ok(()));
        purge.assert_async().await;
    }

    #[tokio::test]
    async fn purge_plan_needs_a_space_and_makes_no_request_without_one() {
        let mut f = Fixture::new().await;
        let mocks = f.nothing().await;
        assert_eq!(
            f.client().purge_plan("pl0000000001").await,
            Err(err("sync.not_joined", NOT_JOINED))
        );
        assert_all(mocks).await;
    }

    #[tokio::test]
    async fn a_410_gone_is_sync_gone_with_the_servers_message() {
        let mut f = Fixture::new().await;
        f.join_with_token();
        let body = json!({ "error": "gone", "message": GONE });
        f.answer("DELETE", "/plans/pl0000000001", 410, body.clone())
            .await;
        f.answer("POST", "/ticket", 410, body).await;
        let client = f.client();
        assert_eq!(
            client.purge_plan("pl0000000001").await,
            Err(err("sync.gone", GONE))
        );
        assert_eq!(
            client.ticket("pl0000000001").await.map(|_| ()),
            Err(err("sync.gone", GONE))
        );
    }

    #[tokio::test]
    async fn a_500_purge_pending_is_sync_purge_pending_with_the_servers_message() {
        let mut f = Fixture::new().await;
        f.join_with_token();
        f.answer(
            "DELETE",
            "/plans/pl0000000001",
            500,
            json!({ "error": "purge_pending", "message": PURGE_PENDING }),
        )
        .await;
        assert_eq!(
            f.client().purge_plan("pl0000000001").await,
            Err(err("sync.purge_pending", PURGE_PENDING))
        );
    }

    #[tokio::test]
    async fn a_410_with_another_error_is_sync_refused_and_a_500_is_sync_http() {
        let mut f = Fixture::new().await;
        f.join_with_token();
        f.answer(
            "DELETE",
            "/plans/pl0000000001",
            500,
            json!({ "error": "internal", "message": "boom" }),
        )
        .await;
        f.answer(
            "POST",
            "/ticket",
            410,
            json!({ "error": "other", "message": "elsewhere" }),
        )
        .await;
        let client = f.client();
        assert_eq!(
            client.purge_plan("pl0000000001").await,
            Err(err("sync.http", "Server answered 500 internal: boom"))
        );
        assert_eq!(
            client.ticket("pl0000000001").await.map(|_| ()),
            Err(err("sync.refused", "Server answered 410 other: elsewhere"))
        );
    }

    #[tokio::test]
    async fn a_409_too_many_plans_is_its_own_code_with_the_servers_message() {
        let mut f = Fixture::new().await;
        f.join_with_token();
        let cap = "This device has joined 500 plans, the most one device may join. Delete a plan forever from the Trash to free a place.";
        let ticket = f
            .server
            .mock("POST", "/ticket")
            .with_status(409)
            .with_header("content-type", "application/json")
            .with_body(json!({ "error": "too_many_plans", "message": cap }).to_string())
            .expect(1)
            .create_async()
            .await;
        assert_eq!(
            f.client().ticket("pl0000000501").await.map(|_| ()),
            Err(err("sync.too_many_plans", cap))
        );
        ticket.assert_async().await;
        f.answer(
            "POST",
            "/ticket",
            409,
            json!({ "error": "conflict", "message": "other" }),
        )
        .await;
        assert_eq!(
            f.client().ticket("pl0000000501").await.map(|_| ()),
            Err(err("sync.refused", "Server answered 409 conflict: other"))
        );
    }

    #[tokio::test]
    async fn a_404_unknown_plan_is_its_own_code_with_the_servers_message() {
        let mut f = Fixture::new().await;
        f.join_with_token();
        let unknown = "The server does not know this plan yet. Let it sync, then delete it again.";
        let purge = f
            .server
            .mock("DELETE", "/plans/pl0000000001")
            .with_status(404)
            .with_header("content-type", "application/json")
            .with_body(json!({ "error": "unknown_plan", "message": unknown }).to_string())
            .expect(1)
            .create_async()
            .await;
        assert_eq!(
            f.client().purge_plan("pl0000000001").await,
            Err(err("sync.unknown_plan", unknown))
        );
        purge.assert_async().await;
        f.answer(
            "DELETE",
            "/plans/pl0000000001",
            404,
            json!({ "error": "not_found", "message": "other" }),
        )
        .await;
        assert_eq!(
            f.client().purge_plan("pl0000000001").await,
            Err(err("sync.refused", "Server answered 404 not_found: other"))
        );
    }

    #[test]
    fn a_sync_error_becomes_a_command_error() {
        assert_eq!(
            CommandError::from(err("sync.revoked", REVOKED)),
            CommandError::new("sync.revoked", REVOKED)
        );
    }

    const ACCT: &str = "acc00000001";
    const ACCT_TOKEN: &str = "acc00000001.tok_ACCOUNT_SECRET";
    const LINK: &str = "link-0001";
    const LAPSED: &str =
        "This account does not hold WebBoard Sync. Subscribe or restore a purchase to sync again.";

    fn device() -> Device {
        Device::webboard(DEVICE, "Mac", "macos", "direct")
    }

    fn device_json() -> Value {
        json!({ "id": DEVICE, "name": "Mac", "app": "webboard", "platform": "macos", "channel": "direct" })
    }

    fn account_joined() -> Value {
        json!({ "account": ACCT, "spaceId": ACCT, "linkId": LINK, "deviceId": DEVICE, "token": ACCT_TOKEN })
    }

    impl Fixture {
        fn account_space(&self, sync_off: bool) -> SpaceInfo {
            SpaceInfo {
                server: self.url(),
                space_id: ACCT.into(),
                device_id: DEVICE.into(),
                device_name: "Mac".into(),
                account: Some(ACCT.into()),
                link_id: Some(LINK.into()),
                sync_off,
            }
        }

        fn join_account(&self, sync_off: bool) {
            let mut stored = json!({
                "server": self.url(),
                "spaceId": ACCT,
                "deviceId": DEVICE,
                "deviceName": "Mac",
                "account": ACCT,
                "linkId": LINK,
                "revoked": false
            });
            if sync_off {
                stored["syncOff"] = json!(true);
            }
            fs::write(self.dir.path().join("sync.json"), stored.to_string())
                .expect("write sync.json");
            self.tokens.put(ACCT, ACCT_TOKEN).expect("store the token");
        }

        fn account_token(&self) -> Option<String> {
            self.tokens.get(ACCT).expect("read the memory token")
        }

        fn stored(&self) -> Value {
            serde_json::from_slice(&self.sync_json().expect("sync.json")).expect("json")
        }
    }

    fn keys(v: &Value) -> Vec<String> {
        let mut keys: Vec<String> = v.as_object().expect("an object").keys().cloned().collect();
        keys.sort();
        keys
    }

    #[tokio::test]
    async fn a_device_of_the_first_space_keeps_its_requests_rooms_and_stored_state() {
        let mut f = Fixture::new().await;
        let claim = f
            .server
            .mock("POST", "/pair/claim")
            .match_body(Matcher::Exact(
                r#"{"code":"ABCD2345","deviceId":"devA0000000","deviceName":"Mac"}"#.into(),
            ))
            .with_status(200)
            .with_body(enrolled(TOKEN).to_string())
            .expect(1)
            .create_async()
            .await;
        f.client()
            .pair_join(&f.url(), "ABCD2345", DEVICE, "Mac")
            .await
            .expect("pair_join");
        claim.assert_async().await;
        let stored = String::from_utf8(f.sync_json().expect("sync.json")).expect("utf-8");
        assert_eq!(
            stored,
            format!(
                r#"{{"server":"{}","spaceId":"sp000000000","deviceId":"devA0000000","deviceName":"Mac","revoked":false}}"#,
                f.url()
            )
        );
        let status =
            serde_json::to_value(f.client().status().await.expect("status")).expect("json");
        assert_eq!(
            keys(&status["space"]),
            ["deviceId", "deviceName", "server", "spaceId"]
        );
        let bearer = format!("Bearer {TOKEN}");
        let tickets = [
            ("ix-sp000000000", r#"{"doc":"ix-sp000000000"}"#),
            ("pl000000001", r#"{"doc":"pl000000001"}"#),
        ];
        for (doc, body) in tickets {
            let m = f
                .server
                .mock("POST", "/ticket")
                .match_header("authorization", bearer.as_str())
                .match_body(Matcher::Exact(body.into()))
                .with_status(200)
                .with_body(json!({ "ticket": "tk_1", "expiresAt": 5 }).to_string())
                .expect(1)
                .create_async()
                .await;
            f.client().ticket(doc).await.expect("ticket");
            m.assert_async().await;
        }
        let purge = f
            .server
            .mock("DELETE", "/plans/pl000000001")
            .match_header("authorization", bearer.as_str())
            .with_status(200)
            .with_body(json!({ "purged": true }).to_string())
            .expect(1)
            .create_async()
            .await;
        f.client().purge_plan("pl000000001").await.expect("purge");
        purge.assert_async().await;
    }

    #[tokio::test]
    async fn an_account_names_its_rooms_with_its_prefix() {
        let mut f = Fixture::new().await;
        f.join_account(false);
        let bearer = format!("Bearer {ACCT_TOKEN}");
        let tickets = [
            ("ix-acc00000001", r#"{"doc":"acc00000001.ix-acc00000001"}"#),
            ("pl000000001", r#"{"doc":"acc00000001.pl000000001"}"#),
        ];
        for (doc, body) in tickets {
            let m = f
                .server
                .mock("POST", "/ticket")
                .match_header("authorization", bearer.as_str())
                .match_body(Matcher::Exact(body.into()))
                .with_status(200)
                .with_body(json!({ "ticket": "tk_1", "expiresAt": 5 }).to_string())
                .expect(1)
                .create_async()
                .await;
            f.client().ticket(doc).await.expect("ticket");
            m.assert_async().await;
        }
        let purge = f
            .server
            .mock("DELETE", "/plans/acc00000001.pl000000001")
            .match_header("authorization", bearer.as_str())
            .with_status(200)
            .with_body(json!({ "purged": true }).to_string())
            .expect(1)
            .create_async()
            .await;
        f.client().purge_plan("pl000000001").await.expect("purge");
        purge.assert_async().await;
        let status = f.client().status().await.expect("status");
        assert_eq!(status.space, Some(f.account_space(false)));
    }

    #[tokio::test]
    async fn an_account_refuses_a_doc_that_already_names_a_room() {
        let mut f = Fixture::new().await;
        f.join_account(false);
        let mocks = f.nothing().await;
        for doc in ["acc00000001.pl000000001", "other.ix-x"] {
            assert_eq!(
                f.client().ticket(doc).await.map_err(|e| e.code),
                Err("sync.bad_doc")
            );
            assert_eq!(
                f.client().purge_plan(doc).await.map_err(|e| e.code),
                Err("sync.bad_doc")
            );
        }
        assert_all(mocks).await;
    }

    #[tokio::test]
    async fn a_new_account_is_stored_with_sync_off_and_takes_no_ticket_until_turned_on() {
        let mut f = Fixture::new().await;
        let create = f
            .server
            .mock("POST", "/v1/accounts")
            .match_header("authorization", Matcher::Missing)
            .match_body(Matcher::Json(json!({ "device": device_json() })))
            .with_status(200)
            .with_body(account_joined().to_string())
            .expect(1)
            .create_async()
            .await;
        let space = f
            .client()
            .create_account(&f.url(), &device())
            .await
            .expect("create_account");
        create.assert_async().await;
        assert_eq!(space, f.account_space(true));
        assert_eq!(f.account_token().as_deref(), Some(ACCT_TOKEN));
        assert_eq!(f.stored()["syncOff"], json!(true));
        assert_eq!(f.stored()["account"], json!(ACCT));
        assert_eq!(f.stored()["linkId"], json!(LINK));
        let status =
            serde_json::to_value(f.client().status().await.expect("status")).expect("json");
        assert_eq!(status["space"]["syncOff"], json!(true));
        let none = f.nothing().await;
        assert_eq!(
            f.client().ticket("ix-acc00000001").await,
            Err(err("sync.off", SYNC_OFF))
        );
        assert_all(none).await;
        f.server.reset();
        let on = f.client().turn_on().await.expect("turn_on");
        assert_eq!(on, f.account_space(false));
        assert_eq!(f.stored().get("syncOff"), None);
        let ticket = f
            .server
            .mock("POST", "/ticket")
            .match_body(Matcher::Json(
                json!({ "doc": "acc00000001.ix-acc00000001" }),
            ))
            .with_status(200)
            .with_body(json!({ "ticket": "tk_1", "expiresAt": 5 }).to_string())
            .expect(1)
            .create_async()
            .await;
        f.client().ticket("ix-acc00000001").await.expect("ticket");
        ticket.assert_async().await;
    }

    #[tokio::test]
    async fn turning_on_needs_a_space_that_is_not_revoked() {
        let f = Fixture::new().await;
        assert_eq!(f.client().turn_on().await, Err(not_joined()));
        f.join_account(true);
        f.client().mark_revoked().await.expect("mark_revoked");
        assert_eq!(
            f.client().turn_on().await,
            Err(err("sync.revoked", REVOKED))
        );
    }

    #[tokio::test]
    async fn a_new_account_carries_the_servers_refusals() {
        let cases = [
            (
                429,
                json!({ "error": "rate_limited", "message": "Too many new accounts." }),
                err(
                    "sync.rate_limited",
                    "Too many new accounts. Try again later.",
                ),
            ),
            (
                400,
                json!({ "error": "bad_request", "message": "The device id is not valid." }),
                err(
                    "sync.refused",
                    "Server answered 400 bad_request: The device id is not valid.",
                ),
            ),
            (
                500,
                json!({ "error": "internal", "message": "Directory failed." }),
                err(
                    "sync.http",
                    "Server answered 500 internal: Directory failed.",
                ),
            ),
        ];
        for (status, body, expected) in cases {
            let mut f = Fixture::new().await;
            f.answer("POST", "/v1/accounts", status, body).await;
            assert_eq!(
                f.client().create_account(&f.url(), &device()).await,
                Err(expected)
            );
            assert_eq!(f.sync_json(), None);
            assert_eq!(f.account_token(), None);
        }
    }

    #[tokio::test]
    async fn a_new_account_answer_that_does_not_fit_is_refused_and_nothing_is_stored() {
        let answers = [
            json!({ "account": "space", "linkId": null, "deviceId": DEVICE, "token": TOKEN, "spaceId": SPACE }),
            json!({ "account": ACCT, "linkId": LINK, "deviceId": DEVICE, "token": "other000001.tok" }),
            json!({ "account": ACCT, "linkId": LINK, "deviceId": "devB0000000", "token": ACCT_TOKEN }),
            json!({ "account": "acc.0000001", "linkId": LINK, "deviceId": DEVICE, "token": "acc.0000001.tok" }),
            json!({ "account": ACCT, "linkId": LINK, "deviceId": DEVICE, "token": ACCT_TOKEN, "spaceId": SPACE }),
        ];
        for answer in answers {
            let mut f = Fixture::new().await;
            f.answer("POST", "/v1/accounts", 200, answer.clone()).await;
            let e = f
                .client()
                .create_account(&f.url(), &device())
                .await
                .expect_err("a refused answer");
            assert_eq!(e.code, "sync.http", "{answer}: {e:?}");
            assert_eq!(f.sync_json(), None, "{answer}");
            assert_eq!(f.account_token(), None, "{answer}");
        }
    }

    #[tokio::test]
    async fn a_link_claim_joins_the_account_with_sync_on() {
        let mut f = Fixture::new().await;
        let claim = f
            .server
            .mock("POST", "/v1/link/claim")
            .match_header("authorization", Matcher::Missing)
            .match_body(Matcher::Json(
                json!({ "code": "K7M2Q-9QXD4", "device": device_json() }),
            ))
            .with_status(200)
            .with_body(account_joined().to_string())
            .expect(1)
            .create_async()
            .await;
        let space = f
            .client()
            .link_claim(&f.url(), "K7M2Q-9QXD4", &device())
            .await
            .expect("link_claim");
        claim.assert_async().await;
        assert_eq!(space, f.account_space(false));
        assert_eq!(f.account_token().as_deref(), Some(ACCT_TOKEN));
        assert_eq!(f.stored().get("syncOff"), None);
    }

    #[tokio::test]
    async fn a_link_claim_into_the_first_space_stores_it_as_the_first_space() {
        let mut f = Fixture::new().await;
        f.answer(
            "POST",
            "/v1/link/claim",
            200,
            json!({ "account": "space", "linkId": null, "deviceId": DEVICE, "token": TOKEN, "spaceId": SPACE }),
        )
        .await;
        let space = f
            .client()
            .link_claim(&f.url(), "K7M2Q-9QXD4", &device())
            .await
            .expect("link_claim");
        assert_eq!(space, f.space());
        assert_eq!(f.token().as_deref(), Some(TOKEN));
        assert_eq!(
            keys(&f.stored()),
            ["deviceId", "deviceName", "revoked", "server", "spaceId"]
        );
        let bearer = format!("Bearer {TOKEN}");
        for (doc, body) in [
            ("ix-sp000000000", r#"{"doc":"ix-sp000000000"}"#),
            ("pl000000001", r#"{"doc":"pl000000001"}"#),
        ] {
            let m = f
                .server
                .mock("POST", "/ticket")
                .match_header("authorization", bearer.as_str())
                .match_body(Matcher::Exact(body.into()))
                .with_status(200)
                .with_body(json!({ "ticket": "tk_1", "expiresAt": 5 }).to_string())
                .expect(1)
                .create_async()
                .await;
            f.client().ticket(doc).await.expect("ticket");
            m.assert_async().await;
        }
    }

    #[tokio::test]
    async fn a_link_claim_into_the_first_space_that_does_not_name_it_is_refused() {
        let answers = [
            json!({ "account": "space", "linkId": null, "deviceId": DEVICE, "token": TOKEN }),
            json!({ "account": "space", "linkId": null, "deviceId": DEVICE, "token": ACCT_TOKEN, "spaceId": SPACE }),
        ];
        for answer in answers {
            let mut f = Fixture::new().await;
            f.answer("POST", "/v1/link/claim", 200, answer.clone())
                .await;
            let e = f
                .client()
                .link_claim(&f.url(), "K7M2Q-9QXD4", &device())
                .await
                .expect_err("a refused answer");
            assert_eq!(e.code, "sync.http", "{answer}: {e:?}");
            assert_eq!(f.sync_json(), None);
            assert_eq!(f.token(), None);
        }
    }

    #[tokio::test]
    async fn a_link_claim_carries_the_servers_refusals() {
        let cases = [
            (
                404,
                json!({ "error": "bad_code", "message": "This code is wrong, used or expired." }),
                err("sync.bad_code", "This code is wrong, used or expired."),
            ),
            (
                409,
                json!({ "error": "device_limit", "message": "This account already has 10 devices. Remove one first." }),
                err(
                    "sync.device_limit",
                    "This account already has 10 devices. Remove one first.",
                ),
            ),
            (
                429,
                json!({ "error": "rate_limited", "message": "Too many wrong codes." }),
                err(
                    "sync.rate_limited",
                    "Too many wrong codes. Try again later.",
                ),
            ),
            (
                400,
                json!({ "error": "bad_request", "message": "Moving is not available yet." }),
                err(
                    "sync.refused",
                    "Server answered 400 bad_request: Moving is not available yet.",
                ),
            ),
        ];
        for (status, body, expected) in cases {
            let mut f = Fixture::new().await;
            f.answer("POST", "/v1/link/claim", status, body).await;
            assert_eq!(
                f.client()
                    .link_claim(&f.url(), "K7M2Q-9QXD4", &device())
                    .await,
                Err(expected)
            );
            assert_eq!(f.sync_json(), None);
        }
    }

    #[tokio::test]
    async fn a_link_code_is_asked_with_the_token() {
        let mut f = Fixture::new().await;
        f.join_account(true);
        let m = f
            .server
            .mock("POST", "/v1/link/code")
            .match_header("authorization", format!("Bearer {ACCT_TOKEN}").as_str())
            .with_status(200)
            .with_body(json!({ "code": "K7M2Q-9QXD4", "expiresAt": 600 }).to_string())
            .expect(1)
            .create_async()
            .await;
        assert_eq!(
            f.client().link_code().await,
            Ok(PairCode {
                code: "K7M2Q-9QXD4".into(),
                expires_at: 600
            })
        );
        m.assert_async().await;
    }

    #[tokio::test]
    async fn a_link_code_carries_the_servers_refusals() {
        let unknown = "This device is not known to the space. Set up sync again.";
        let cases = [
            (
                401,
                json!({ "error": "unauthorized", "message": unknown }),
                err("sync.unknown_account", unknown),
            ),
            (
                429,
                json!({ "error": "rate_limited", "message": "Three codes are live." }),
                err(
                    "sync.rate_limited",
                    "Three codes are live. Try again later.",
                ),
            ),
            (
                410,
                json!({ "error": "gone", "message": "This account is being deleted." }),
                err("sync.gone", "This account is being deleted."),
            ),
        ];
        for (status, body, expected) in cases {
            let mut f = Fixture::new().await;
            f.join_account(false);
            f.answer("POST", "/v1/link/code", status, body).await;
            assert_eq!(f.client().link_code().await, Err(expected));
            assert_eq!(f.account_token().as_deref(), Some(ACCT_TOKEN));
        }
    }

    #[tokio::test]
    async fn the_entitlement_is_read_into_its_types() {
        let mut f = Fixture::new().await;
        f.join_account(false);
        let body = json!({
            "products": { "webboard": { "state": "grace", "until": 1_800_000_000_000_i64, "renews": true, "via": "apple" } },
            "sources": [{ "provider": "apple", "plan": "webboard.yearly", "state": "grace", "until": 1_800_000_000_000_i64, "renews": true }],
            "devices": 2,
            "deviceLimit": 10
        });
        let m = f
            .server
            .mock("GET", "/v1/entitlement")
            .match_header("authorization", format!("Bearer {ACCT_TOKEN}").as_str())
            .with_status(200)
            .with_body(body.to_string())
            .expect(1)
            .create_async()
            .await;
        let got = f.client().entitlement().await.expect("entitlement");
        m.assert_async().await;
        assert_eq!(
            got,
            Entitlement {
                products: BTreeMap::from([(
                    Product::Webboard,
                    ProductAccess {
                        state: ProductState::Grace,
                        until: Some(1_800_000_000_000),
                        renews: true,
                        via: Provider::Apple
                    }
                )]),
                sources: vec![PurchaseSource {
                    provider: Provider::Apple,
                    plan: "webboard.yearly".into(),
                    state: SourceState::Grace,
                    until: Some(1_800_000_000_000),
                    renews: true
                }],
                devices: 2,
                device_limit: 10,
                erase_at: None
            }
        );
        assert_eq!(serde_json::to_value(&got).expect("json"), body);
    }

    #[test]
    fn values_a_later_server_adds_are_read_as_unknown() {
        let got: Entitlement = serde_json::from_value(json!({
            "products": {
                "webboard": {"state": "paused", "until": null, "renews": false, "via": "google"},
                "webnotes": {"state": "active", "until": null, "renews": true, "via": "apple"}
            },
            "sources": [{"provider": "google", "plan": "webboard.yearly", "state": "on-hold", "until": null, "renews": true}],
            "devices": 1,
            "deviceLimit": 10
        }))
        .expect("an entitlement with later values");
        assert_eq!(
            got.products.get(&Product::Webboard),
            Some(&ProductAccess {
                state: ProductState::Unknown,
                until: None,
                renews: false,
                via: Provider::Unknown
            })
        );
        assert_eq!(got.products.get(&Product::Unknown).map(|a| a.via), Some(Provider::Apple));
        assert_eq!(got.sources[0].provider, Provider::Unknown);
        assert_eq!(got.sources[0].state, SourceState::Unknown);
        assert_eq!(got.sources[0].plan, "webboard.yearly");
    }

    #[tokio::test]
    async fn the_first_space_reads_its_owner_entitlement() {
        let mut f = Fixture::new().await;
        f.join_with_token();
        let owned = json!({ "state": "active", "until": null, "renews": false, "via": "owner" });
        let body = json!({
            "products": { "webboard": owned, "webhub": owned, "websync": owned },
            "sources": [{ "provider": "owner", "plan": "owner", "state": "active", "until": null, "renews": false }],
            "devices": 3,
            "deviceLimit": 10
        });
        f.answer("GET", "/v1/entitlement", 200, body).await;
        let got = f.client().entitlement().await.expect("entitlement");
        assert_eq!(got.products.len(), 3);
        assert!(got
            .products
            .values()
            .all(|p| p.via == Provider::Owner && p.until.is_none()));
    }

    #[tokio::test]
    async fn an_entitlement_carries_the_erase_date_only_when_the_server_sent_one() {
        let mut f = Fixture::new().await;
        f.join_account(false);
        let body = json!({ "products": {}, "sources": [], "devices": 1, "deviceLimit": 10, "eraseAt": 1_800_000_000_000i64 });
        f.answer("GET", "/v1/entitlement", 200, body.clone()).await;
        let got = f.client().entitlement().await.expect("entitlement");
        assert_eq!(got.erase_at, Some(1_800_000_000_000));
        assert_eq!(serde_json::to_value(got).expect("json"), body);
    }

    #[tokio::test]
    async fn a_ticket_names_the_version_and_a_refused_version_is_its_own_code() {
        let mut f = Fixture::new().await;
        f.join_with_token();
        let old = "This WebBoard is too old for the sync server. Update WebBoard on this device.";
        let ticket = f
            .server
            .mock("POST", "/ticket")
            .match_header(
                crate::net::CLIENT_HEADER,
                format!("{}; protocol=1", env!("CARGO_PKG_VERSION")).as_str(),
            )
            .with_status(403)
            .with_header("content-type", "application/json")
            .with_body(json!({ "error": "update_required", "message": old }).to_string())
            .expect(1)
            .create_async()
            .await;
        assert_eq!(
            f.client().ticket("pl0000000001").await.map(|_| ()),
            Err(err("sync.update_required", old))
        );
        ticket.assert_async().await;
        assert!(!f.client().status().await.expect("status").revoked);
    }

    #[tokio::test]
    async fn an_entitlement_that_does_not_fit_or_is_refused_is_an_error() {
        let unknown = "This device is not known to the space. Set up sync again.";
        let cases = [
            (
                200,
                json!({ "products": { "webboard": { "state": "active", "until": "soon", "renews": false, "via": "apple" } }, "sources": [], "devices": 1, "deviceLimit": 10 }),
                "sync.http",
            ),
            (
                200,
                json!({ "products": {}, "sources": [], "devices": 1 }),
                "sync.http",
            ),
            (
                401,
                json!({ "error": "unauthorized", "message": unknown }),
                "sync.unknown_account",
            ),
        ];
        for (status, body, code) in cases {
            let mut f = Fixture::new().await;
            f.join_account(false);
            f.answer("GET", "/v1/entitlement", status, body.clone())
                .await;
            let e = f.client().entitlement().await.expect_err("an error");
            assert_eq!(e.code, code, "{body}: {e:?}");
        }
    }

    #[tokio::test]
    async fn deleting_the_account_forgets_it_on_this_device() {
        let mut f = Fixture::new().await;
        f.join_account(false);
        let m = f
            .server
            .mock("DELETE", "/v1/account")
            .match_header("authorization", format!("Bearer {ACCT_TOKEN}").as_str())
            .with_status(204)
            .expect(1)
            .create_async()
            .await;
        f.client().delete_account().await.expect("delete_account");
        m.assert_async().await;
        assert_eq!(f.account_token(), None);
        assert_eq!(f.sync_json(), None);
        assert_eq!(bad_files(f.dir.path()).len(), 1);
        assert_eq!(
            f.client().status().await.expect("status"),
            SyncStatus {
                space: None,
                revoked: false
            }
        );
    }

    #[tokio::test]
    async fn a_refused_or_odd_delete_keeps_the_account_on_this_device() {
        let cases = [
            (400, json!({ "error": "bad_request", "message": "The original sync space cannot be deleted." }).to_string(), err("sync.refused", "Server answered 400 bad_request: The original sync space cannot be deleted.")),
            (500, json!({ "error": "internal", "message": "A room could not be erased." }).to_string(), err("sync.http", "Server answered 500 internal: A room could not be erased.")),
            (200, json!({ "deleted": true }).to_string(), err("sync.http", "Server answered 200 with an unexpected response.")),
        ];
        for (status, body, expected) in cases {
            let mut f = Fixture::new().await;
            f.join_account(false);
            f.server
                .mock("DELETE", "/v1/account")
                .with_status(status)
                .with_header("content-type", "application/json")
                .with_body(body)
                .create_async()
                .await;
            assert_eq!(f.client().delete_account().await, Err(expected));
            assert_eq!(f.account_token().as_deref(), Some(ACCT_TOKEN));
            assert_eq!(f.stored()["account"], json!(ACCT));
        }
    }

    #[tokio::test]
    async fn a_402_lapsed_is_sync_lapsed_and_keeps_the_device() {
        let mut f = Fixture::new().await;
        f.join_account(false);
        f.answer(
            "POST",
            "/ticket",
            402,
            json!({ "error": "lapsed", "message": LAPSED }),
        )
        .await;
        assert_eq!(
            f.client().ticket("ix-acc00000001").await,
            Err(err("sync.lapsed", LAPSED))
        );
        assert_eq!(f.account_token().as_deref(), Some(ACCT_TOKEN));
        assert_eq!(f.stored()["revoked"], json!(false));
        assert_eq!(
            f.client().status().await.expect("status").space,
            Some(f.account_space(false))
        );
    }

    #[tokio::test]
    async fn a_402_that_is_not_lapsed_is_sync_refused() {
        let mut f = Fixture::new().await;
        f.join_account(false);
        f.answer(
            "POST",
            "/ticket",
            402,
            json!({ "error": "other", "message": "pay" }),
        )
        .await;
        assert_eq!(
            f.client().ticket("ix-acc00000001").await,
            Err(err("sync.refused", "Server answered 402 other: pay"))
        );
    }

    #[tokio::test]
    async fn an_unknown_account_is_its_own_error_and_the_first_space_keeps_unauthorized() {
        let unknown = "This device is not known to the space. Set up sync again.";
        let mut f = Fixture::new().await;
        f.join_account(false);
        f.answer(
            "POST",
            "/ticket",
            401,
            json!({ "error": "unauthorized", "message": unknown }),
        )
        .await;
        assert_eq!(
            f.client().ticket("ix-acc00000001").await,
            Err(err("sync.unknown_account", unknown))
        );
        let mut g = Fixture::new().await;
        g.join_with_token();
        g.answer(
            "POST",
            "/ticket",
            401,
            json!({ "error": "unauthorized", "message": unknown }),
        )
        .await;
        assert_eq!(
            g.client().ticket("ix-sp000000000").await,
            Err(err("sync.unauthorized", unknown))
        );
    }

    #[tokio::test]
    async fn the_new_refusal_codes_have_their_own_names() {
        let mut f = Fixture::new().await;
        f.join_account(false);
        f.answer(
            "POST",
            "/ticket",
            403,
            json!({ "error": "wrong_account", "message": "This plan belongs to another sync account." }),
        )
        .await;
        assert_eq!(
            f.client().ticket("pl000000001").await,
            Err(err(
                "sync.wrong_account",
                "This plan belongs to another sync account."
            ))
        );
        assert_eq!(f.account_token().as_deref(), Some(ACCT_TOKEN));
    }

    const JWS: &str = "eyJhbGciOiJFUzI1NiJ9.eyJ0cmFuc2FjdGlvbklkIjoiMSJ9.c2ln";
    const HELD: &str =
        "Another account holds this purchase. Use Restore Purchases on a device of that account.";

    fn entitlement_body() -> Value {
        json!({
            "products": { "webboard": { "state": "active", "until": 1_800_000_000_000_i64, "renews": true, "via": "apple" } },
            "sources": [{ "provider": "apple", "plan": "webboard.month", "state": "active", "until": 1_800_000_000_000_i64, "renews": true }],
            "devices": 1,
            "deviceLimit": 10
        })
    }

    #[tokio::test]
    async fn a_transaction_is_posted_with_the_token_and_answers_the_entitlement() {
        let mut f = Fixture::new().await;
        f.join_account(true);
        let m = f
            .server
            .mock("POST", "/v1/apple/transactions")
            .match_header("authorization", format!("Bearer {ACCT_TOKEN}").as_str())
            .match_body(Matcher::Json(json!({ "jws": JWS })))
            .with_status(200)
            .with_body(entitlement_body().to_string())
            .expect(1)
            .create_async()
            .await;
        let got = f.client().apple_transaction(JWS).await.expect("posted");
        m.assert_async().await;
        assert_eq!(
            serde_json::to_value(&got).expect("json"),
            entitlement_body()
        );
        assert_eq!(f.stored()["syncOff"], json!(true));
    }

    #[tokio::test]
    async fn a_transaction_needs_a_space_and_makes_no_request_without_one() {
        let mut f = Fixture::new().await;
        let none = f.nothing().await;
        assert_eq!(
            f.client().apple_transaction(JWS).await,
            Err(err("sync.not_joined", NOT_JOINED))
        );
        assert_all(none).await;
    }

    #[tokio::test]
    async fn a_transaction_carries_the_servers_refusals_by_code() {
        let unknown = "This device is not known to the space. Set up sync again.";
        let cases = [
            (
                409,
                json!({ "error": "held_elsewhere", "message": HELD }),
                err("sync.held_elsewhere", HELD),
            ),
            (
                400,
                json!({ "error": "bad_proof", "message": "The App Store does not confirm this purchase: expired." }),
                err(
                    "sync.bad_proof",
                    "The App Store does not confirm this purchase: expired.",
                ),
            ),
            (
                500,
                json!({ "error": "apple_not_configured", "message": "The server cannot ask the App Store: APPLE_IAP_KEY is not set." }),
                err(
                    "sync.apple_not_configured",
                    "The server cannot ask the App Store: APPLE_IAP_KEY is not set.",
                ),
            ),
            (
                500,
                json!({ "error": "apple_key_refused", "message": "The App Store refused the server's In-App Purchase key (401)." }),
                err(
                    "sync.apple_key_refused",
                    "The App Store refused the server's In-App Purchase key (401).",
                ),
            ),
            (
                403,
                json!({ "error": "wrong_account", "message": "This purchase names another account." }),
                err("sync.wrong_account", "This purchase names another account."),
            ),
            (
                401,
                json!({ "error": "unauthorized", "message": unknown }),
                err("sync.unknown_account", unknown),
            ),
            (
                400,
                json!({ "error": "bad_request", "message": "The original space has no account." }),
                err(
                    "sync.refused",
                    "Server answered 400 bad_request: The original space has no account.",
                ),
            ),
            (
                503,
                json!({ "error": "internal", "message": "Down." }),
                err("sync.server_error", "Server answered 503 internal: Down."),
            ),
        ];
        for (status, body, expected) in cases {
            let mut f = Fixture::new().await;
            f.join_account(false);
            f.answer("POST", "/v1/apple/transactions", status, body)
                .await;
            assert_eq!(f.client().apple_transaction(JWS).await, Err(expected));
            assert_eq!(f.account_token().as_deref(), Some(ACCT_TOKEN));
        }
    }

    #[tokio::test]
    async fn an_unreachable_server_is_sync_http_for_a_transaction() {
        let f = Fixture::new().await;
        f.join_account(false);
        let dead = {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
            let port = listener.local_addr().expect("addr").port();
            drop(listener);
            format!("http://127.0.0.1:{port}")
        };
        let mut stored = f.stored();
        stored["server"] = json!(dead);
        fs::write(f.dir.path().join("sync.json"), stored.to_string()).expect("write");
        let e = f
            .client()
            .apple_transaction(JWS)
            .await
            .expect_err("no server");
        assert_eq!(e.code, "sync.http", "{e:?}");
        assert!(e.message.starts_with("Could not reach 127.0.0.1"), "{e:?}");
    }

    #[tokio::test]
    async fn a_claim_joins_the_account_with_sync_on_and_sends_the_choice_but_no_token() {
        for new_account in [false, true] {
            let mut f = Fixture::new().await;
            let claim = f
                .server
                .mock("POST", "/v1/apple/claim")
                .match_header("authorization", Matcher::Missing)
                .match_body(Matcher::Json(
                    json!({ "jws": JWS, "device": device_json(), "newAccount": new_account }),
                ))
                .with_status(200)
                .with_body(account_joined().to_string())
                .expect(1)
                .create_async()
                .await;
            let space = f
                .client()
                .apple_claim(&f.url(), JWS, &device(), new_account)
                .await
                .expect("claimed");
            claim.assert_async().await;
            assert_eq!(space, f.account_space(false));
            assert_eq!(f.account_token().as_deref(), Some(ACCT_TOKEN));
            assert_eq!(f.stored().get("syncOff"), None);
        }
    }

    #[tokio::test]
    async fn a_claim_answered_with_the_first_space_or_another_device_is_refused() {
        let answers = [
            json!({ "account": "space", "linkId": null, "deviceId": DEVICE, "token": TOKEN, "spaceId": SPACE }),
            json!({ "account": ACCT, "linkId": LINK, "deviceId": "devB0000000", "token": ACCT_TOKEN }),
        ];
        for answer in answers {
            let mut f = Fixture::new().await;
            f.answer("POST", "/v1/apple/claim", 200, answer.clone())
                .await;
            let e = f
                .client()
                .apple_claim(&f.url(), JWS, &device(), false)
                .await
                .expect_err("a refused answer");
            assert_eq!(e.code, "sync.server_error", "{answer}: {e:?}");
            assert_eq!(f.sync_json(), None);
            assert_eq!(f.account_token(), None);
        }
    }

    #[tokio::test]
    async fn an_answer_that_is_not_an_entitlement_is_the_servers_fault() {
        let mut f = Fixture::new().await;
        f.join_account(false);
        f.answer("POST", "/v1/apple/transactions", 200, json!({ "ok": true }))
            .await;
        let e = f
            .client()
            .apple_transaction(JWS)
            .await
            .expect_err("no entitlement");
        assert_eq!(e.code, "sync.server_error", "{e:?}");
    }

    #[tokio::test]
    async fn the_link_id_the_server_answers_is_kept_for_the_next_purchase() {
        const RENEWED: &str = "0b7f1d2e-3c4a-4b5d-8e6f-7a8b9c0d1e2f";
        let mut body = entitlement_body();
        body["linkId"] = json!(RENEWED);
        for path in ["/v1/entitlement", "/v1/apple/transactions"] {
            let mut f = Fixture::new().await;
            f.join_account(true);
            let method = if path == "/v1/entitlement" {
                "GET"
            } else {
                "POST"
            };
            f.answer(method, path, 200, body.clone()).await;
            let got = if method == "GET" {
                f.client().entitlement().await
            } else {
                f.client().apple_transaction(JWS).await
            };
            assert_eq!(
                serde_json::to_value(got.expect("held")).expect("json"),
                entitlement_body()
            );
            let mut expected = f.account_space(true);
            expected.link_id = Some(RENEWED.into());
            assert_eq!(
                f.client().status().await.expect("status").space,
                Some(expected)
            );
            assert_eq!(f.account_token().as_deref(), Some(ACCT_TOKEN));
        }
    }

    #[tokio::test]
    async fn an_answer_without_a_link_id_changes_nothing_on_disk() {
        let mut f = Fixture::new().await;
        f.join_account(true);
        let before = f.sync_json();
        f.answer("GET", "/v1/entitlement", 200, entitlement_body())
            .await;
        f.client().entitlement().await.expect("held");
        assert_eq!(f.sync_json(), before);
        let mut null = entitlement_body();
        null["linkId"] = json!(null);
        let mut f = Fixture::new().await;
        f.join_with_token();
        let before = f.sync_json();
        f.answer("GET", "/v1/entitlement", 200, null).await;
        f.client().entitlement().await.expect("held");
        assert_eq!(f.sync_json(), before);
    }

    #[tokio::test]
    async fn a_claim_carries_the_servers_refusals_and_stores_nothing() {
        let cases = [
            (
                400,
                json!({ "error": "bad_proof", "message": "The signed transaction does not chain to Apple's root certificate." }),
                err(
                    "sync.bad_proof",
                    "The signed transaction does not chain to Apple's root certificate.",
                ),
            ),
            (
                500,
                json!({ "error": "apple_not_configured", "message": "The server cannot ask the App Store." }),
                err(
                    "sync.apple_not_configured",
                    "The server cannot ask the App Store.",
                ),
            ),
            (
                500,
                json!({ "error": "apple_key_refused", "message": "The App Store refused the key (403)." }),
                err(
                    "sync.apple_key_refused",
                    "The App Store refused the key (403).",
                ),
            ),
            (
                429,
                json!({ "error": "rate_limited", "message": "Too many new accounts." }),
                err(
                    "sync.rate_limited",
                    "Too many new accounts. Try again later.",
                ),
            ),
            (
                409,
                json!({ "error": "stale_proof", "message": "An earlier period." }),
                err("sync.stale_proof", "An earlier period."),
            ),
            (
                409,
                json!({ "error": "link_needed", "message": "In use on another device." }),
                err("sync.link_needed", "In use on another device."),
            ),
            (
                409,
                json!({ "error": "link_choice", "message": "Named, in use." }),
                err("sync.link_choice", "Named, in use."),
            ),
            (
                403,
                json!({ "error": "device_removed", "message": "This device was removed." }),
                err("sync.device_removed", "This device was removed."),
            ),
            (
                500,
                json!({ "error": "internal", "message": "Try again later." }),
                err(
                    "sync.server_error",
                    "Server answered 500 internal: Try again later.",
                ),
            ),
        ];
        for (status, body, expected) in cases {
            let mut f = Fixture::new().await;
            f.answer("POST", "/v1/apple/claim", status, body).await;
            assert_eq!(
                f.client()
                    .apple_claim(&f.url(), JWS, &device(), false)
                    .await,
                Err(expected)
            );
            assert_eq!(f.sync_json(), None);
        }
    }

    #[tokio::test]
    async fn a_claim_is_refused_for_another_host_before_any_request() {
        let mut f = Fixture::new().await;
        let none = f.nothing().await;
        assert_eq!(
            f.client()
                .apple_claim("https://example.org", JWS, &device(), false)
                .await,
            Err(err(
                "sync.host",
                "This build syncs only with webboard.rokass.org."
            ))
        );
        assert_all(none).await;
    }

    #[test]
    fn an_older_sync_json_without_the_account_fields_still_loads() {
        let stored: Stored = serde_json::from_value(json!({
            "server": "https://webboard.rokass.org",
            "spaceId": SPACE,
            "deviceId": DEVICE,
            "deviceName": "Mac",
            "revoked": false
        }))
        .expect("an older sync.json");
        assert_eq!(stored.space.account, None);
        assert_eq!(stored.space.link_id, None);
        assert!(!stored.space.sync_off);
    }

    #[tokio::test]
    async fn a_redirect_is_not_followed() {
        let mut f = Fixture::new().await;
        let target = f
            .server
            .mock("POST", "/elsewhere")
            .expect(0)
            .create_async()
            .await;
        f.server
            .mock("POST", "/space")
            .with_status(307)
            .with_header("location", "/elsewhere")
            .create_async()
            .await;
        let client = SyncClient::new(
            f.dir.path().to_path_buf(),
            f.tokens.clone(),
            http_client().expect("http client"),
        );
        let e = client
            .setup(&f.server.url(), "secret", "devA0000000", "Mac")
            .await
            .expect_err("a redirect");
        assert_eq!(
            e,
            SyncError::new(
                "sync.http",
                "Server answered 307 with an unexpected response."
            )
        );
        target.assert_async().await;
    }
}
