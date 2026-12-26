use std::collections::HashSet;
use std::fs;
use std::io::ErrorKind;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use reqwest::header::AUTHORIZATION;
use reqwest::{Method, RequestBuilder, Response, StatusCode, Url};
use serde::de::{DeserializeOwned, IgnoredAny};
use serde::{Deserialize, Serialize};

use crate::fsutil::{replace_file, set_aside, swap_file};
use crate::sync::{
    endpoint, forbidden_text, rate_limited, retry_after, server_url, transport, unexpected, Member,
    SyncClient, SyncError, Ticket, TokenStore, SYNC_OFF, TIMEOUT,
};

type Span = (u64, u64, u64);

const STEM: &str = "shares";
const FILE: &str = "shares.json";
const VERSION: u32 = 1;
const NAMES_VERSION: u32 = 1;
const LAST_NUMBER: u64 = (1 << 53) - 1;
const SHARE_PREFIX: &str = "s-";
const ID_LEN: usize = 11;

const UNKNOWN: &str = "This shared plan is not known on this computer.";
const MISSING: &str =
    "This computer has no key for the shared plan. Ask its owner for a new invitation.";
const ACCESS_ENDED: &str = "Your access to this shared plan has ended.";
const DEVICE_REMOVED: &str = "This device was removed from the shared plan.";
const ENDED: &str = "The owner has ended this share.";
const OWN_PLAN: &str = "This plan is already yours.";
const OWNER_VIEW: &str = "The server named this computer the owner of a plan it joined.";
const OLD_SERVER: &str = "The sync server does not send names yet.";
const REPEATED: &str = "The server repeated a page of names.";
const UNFIT: &str = "The server sent names that do not fit together.";
const NOT_OWNED: &str = "This computer does not hold this shared plan as its owner.";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ShareRole {
    Owner,
    Editor,
    Viewer,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ShareState {
    Live,
    Removed,
    DeviceRemoved,
    Ended,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ShareStage {
    Filling,
    Shared,
    Ending,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Holder {
    Guest {
        role: ShareRole,
        #[serde(
            rename = "ownerName",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        owner_name: Option<String>,
    },
    Owner { space: String, stage: ShareStage },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Membership {
    pub server: String,
    pub share_id: String,
    pub plan: String,
    pub member_id: String,
    pub device_id: String,
    #[serde(flatten)]
    pub holder: Holder,
    pub state: ShareState,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareDevice {
    pub id: String,
    pub name: String,
    pub last_seen_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ShareMember {
    pub id: String,
    pub name: String,
    pub role: ShareRole,
    pub devices: Vec<ShareDevice>,
    pub removed: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum InviteKind {
    Person,
    Device,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareInvite {
    pub id: String,
    pub kind: InviteKind,
    pub role: Option<ShareRole>,
    pub name: Option<String>,
    pub member: Option<String>,
    pub expires_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ShareView {
    pub plan: String,
    pub role: ShareRole,
    pub members: Vec<ShareMember>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub invites: Option<Vec<ShareInvite>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum InviteAsk {
    Person { name: String, role: ShareRole },
    Device,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InviteCode {
    pub id: String,
    pub code: String,
    pub expires_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct MemberEdit {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role: Option<ShareRole>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemberState {
    pub member_id: String,
    pub name: String,
    pub role: ShareRole,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuthorName {
    pub id: String,
    pub name: String,
    pub removed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuthorSpans {
    pub member: String,
    pub spans: Vec<Span>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Authors {
    pub members: Vec<AuthorName>,
    pub authors: Vec<AuthorSpans>,
}

#[derive(Deserialize)]
struct AuthorsPage {
    members: Vec<AuthorName>,
    authors: Vec<AuthorSpans>,
    from: u64,
    next: u64,
    more: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct StoredAuthors {
    v: u32,
    next: u64,
    members: Vec<AuthorName>,
    authors: Vec<AuthorSpans>,
}

impl StoredAuthors {
    fn empty() -> Self {
        Self {
            v: NAMES_VERSION,
            next: 0,
            members: Vec::new(),
            authors: Vec::new(),
        }
    }

    fn take(&mut self, page: AuthorsPage) {
        for fresh in page.authors {
            match self.authors.iter_mut().find(|a| a.member == fresh.member) {
                Some(known) => {
                    let spans = std::mem::take(&mut known.spans);
                    known.spans = joined(spans.into_iter().chain(fresh.spans).collect());
                }
                None => self.authors.push(AuthorSpans {
                    spans: joined(fresh.spans),
                    ..fresh
                }),
            }
        }
        let lost: Vec<AuthorName> = self
            .members
            .iter()
            .filter(|m| page.members.iter().all(|now| now.id != m.id))
            .filter(|m| self.authors.iter().any(|a| a.member == m.id))
            .map(|m| AuthorName {
                removed: true,
                ..m.clone()
            })
            .collect();
        self.members = page.members.into_iter().chain(lost).collect();
        self.next = page.next;
    }

    fn told(self) -> Authors {
        Authors {
            members: self.members,
            authors: self.authors,
        }
    }
}

#[derive(Deserialize)]
struct Versioned {
    v: u32,
}

#[derive(Serialize, Deserialize)]
struct Stored {
    v: u32,
    shares: Vec<Membership>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Opened {
    share_id: String,
    member_id: String,
    device_id: String,
    token: String,
}

#[derive(Deserialize)]
struct Joined {
    #[serde(flatten)]
    opened: Opened,
    plan: String,
    role: ShareRole,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ErrorBody {
    error: String,
    message: String,
    #[serde(default)]
    share_id: Option<String>,
}

#[derive(Clone)]
struct Held {
    server: Url,
    share_id: String,
    token: String,
    guest: bool,
}

#[derive(Clone, Copy)]
enum Caller<'a> {
    Claim,
    Space,
    Share(&'a Held),
    Change(&'a Held),
}

struct Refusal {
    error: SyncError,
    shared_as: Option<String>,
}

impl From<SyncError> for Refusal {
    fn from(error: SyncError) -> Self {
        Self {
            error,
            shared_as: None,
        }
    }
}

impl From<Refusal> for SyncError {
    fn from(refusal: Refusal) -> Self {
        refusal.error
    }
}

fn is_id(id: &str) -> bool {
    id.len() == ID_LEN
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn is_share_id(id: &str) -> bool {
    id.strip_prefix(SHARE_PREFIX).is_some_and(is_id)
}

fn http(message: impl Into<String>) -> SyncError {
    SyncError::new("share.http", message)
}

fn unknown() -> SyncError {
    SyncError::new("share.unknown", UNKNOWN)
}

fn save_failed(e: impl std::fmt::Display) -> SyncError {
    SyncError::new("share.io", format!("Could not save the shared plans: {e}"))
}

fn unsynced(holder: &Holder, e: impl std::fmt::Display) -> SyncError {
    SyncError::new(
        "share.unsynced",
        match holder {
            Holder::Guest { .. } => format!("The shared plan was added, but WebBoard could not make sure the disk keeps that: {e}. Restart WebBoard to open it. If it is not listed then, ask the owner for a new code."),
            Holder::Owner { .. } => format!("The plan is shared, but WebBoard could not make sure the disk keeps the key: {e}. Try again."),
        },
    )
}

fn names_failed(did: &str, detail: impl std::fmt::Display) -> SyncError {
    SyncError::new(
        "share.io",
        format!("Could not {did} the saved names: {detail}"),
    )
}

fn names_file(share_id: &str) -> Result<String, SyncError> {
    if !is_share_id(share_id) {
        return Err(unknown());
    }
    Ok(format!("share-authors-{share_id}.json"))
}

fn joined(mut spans: Vec<Span>) -> Vec<Span> {
    spans.sort_unstable();
    spans
        .into_iter()
        .fold(Vec::new(), |mut all: Vec<Span>, (client, clock, length)| {
            match all.last_mut() {
                Some(last) if last.0 == client && clock <= last.1 + last.2 => {
                    last.2 = last.2.max(clock + length - last.1);
                }
                _ => all.push((client, clock, length)),
            }
            all
        })
}

fn fit(members: &[AuthorName], authors: &[AuthorSpans]) -> bool {
    let ids: HashSet<&str> = members.iter().map(|m| m.id.as_str()).collect();
    ids.len() == members.len()
        && authors.iter().all(|a| {
            ids.contains(a.member.as_str())
                && a.spans.iter().all(|(client, clock, length)| {
                    *client <= LAST_NUMBER
                        && *length > 0
                        && clock
                            .checked_add(*length)
                            .is_some_and(|end| end <= LAST_NUMBER)
                })
        })
}

fn read_failed(detail: impl std::fmt::Display) -> SyncError {
    SyncError::new(
        "share.io",
        format!("Could not read the shared plans: {detail}"),
    )
}

fn corrupt(e: serde_json::Error) -> SyncError {
    SyncError::new("share.corrupt", format!("{FILE} is not valid: {e}"))
}

fn as_share(e: SyncError) -> SyncError {
    let code = match e.code {
        "sync.http" => "share.http",
        "sync.host" => "share.host",
        "sync.rate_limited" => "share.rate_limited",
        "sync.forbidden" => "share.refused",
        code => code,
    };
    SyncError::new(code, e.message)
}

fn host_url(server: &str) -> Result<Url, SyncError> {
    server_url(server).map_err(as_share)
}

fn share_url(server: &Url, rest: &[&str]) -> Result<Url, SyncError> {
    let segments: Vec<&str> = ["v1", "shares"]
        .into_iter()
        .chain(rest.iter().copied())
        .collect();
    endpoint(server, &segments).map_err(as_share)
}

fn over(state: ShareState) -> Option<SyncError> {
    match state {
        ShareState::Live => None,
        ShareState::Removed => Some(SyncError::new("share.access_ended", ACCESS_ENDED)),
        ShareState::DeviceRemoved => Some(SyncError::new("share.revoked", DEVICE_REMOVED)),
        ShareState::Ended => Some(SyncError::new("share.ended", ENDED)),
    }
}

fn checked(opened: &Opened, plan: &str) -> Result<(), SyncError> {
    if !is_share_id(&opened.share_id) {
        return Err(http(format!(
            "The server named a share id that is not valid: {}.",
            opened.share_id
        )));
    }
    if !is_id(plan) {
        return Err(http(format!(
            "The server named a plan id that is not valid: {plan}."
        )));
    }
    if !opened.token.starts_with(&format!("{}.", opened.share_id)) {
        return Err(http(format!(
            "The server gave a token that does not belong to share {}.",
            opened.share_id
        )));
    }
    Ok(())
}

struct Local {
    dir: PathBuf,
    tokens: Arc<dyn TokenStore>,
    writing: Mutex<()>,
    drops: AtomicU64,
}

impl Local {
    fn guard(&self) -> Result<MutexGuard<'_, ()>, SyncError> {
        self.writing.lock().map_err(|_| {
            SyncError::new(
                "share.io",
                "The shared plans are unusable after an earlier panic; restart WebBoard.",
            )
        })
    }

    fn set_aside(&self, secs: u64) -> Result<(), SyncError> {
        let _guard = self.guard()?;
        set_aside(&self.dir, STEM, secs)
            .map_err(|e| SyncError::new("share.io", format!("Could not set {FILE} aside: {e}")))
    }

    fn read(&self) -> Result<Vec<Membership>, SyncError> {
        let bytes = match fs::read(self.dir.join(FILE)) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(read_failed(e)),
        };
        let Versioned { v } = serde_json::from_slice(&bytes).map_err(corrupt)?;
        if v != VERSION {
            return Err(read_failed(format!(
                "{FILE} has version {v}, not {VERSION}"
            )));
        }
        let stored: Stored = serde_json::from_slice(&bytes).map_err(corrupt)?;
        Ok(stored.shares)
    }

    fn write(&self, shares: Vec<Membership>) -> Result<(), SyncError> {
        let json = serde_json::to_vec(&Stored { v: VERSION, shares }).map_err(save_failed)?;
        replace_file(&self.dir, FILE, &json).map_err(save_failed)
    }

    fn swap(&self, shares: Vec<Membership>) -> Result<Option<std::io::Error>, SyncError> {
        let json = serde_json::to_vec(&Stored { v: VERSION, shares }).map_err(save_failed)?;
        swap_file(&self.dir, FILE, &json).map_err(save_failed)
    }

    fn held(&self, share_id: &str) -> Result<Held, SyncError> {
        let membership = self
            .read()?
            .into_iter()
            .find(|m| m.share_id == share_id)
            .ok_or_else(unknown)?;
        if let Some(e) = over(membership.state) {
            return Err(e);
        }
        let server = host_url(&membership.server).map_err(|e| {
            read_failed(format!(
                "the server address {} is refused: {}",
                membership.server, e.message
            ))
        })?;
        let token = self
            .tokens
            .get(share_id)?
            .ok_or_else(|| SyncError::new("keychain.missing", MISSING))?;
        Ok(Held {
            server,
            guest: matches!(membership.holder, Holder::Guest { .. }),
            share_id: membership.share_id,
            token,
        })
    }

    fn settle(&self, held: &Held, state: ShareState) -> Result<bool, SyncError> {
        let _guard = self.guard()?;
        let mut shares = self.read()?;
        let Some(membership) = shares.iter_mut().find(|m| m.share_id == held.share_id) else {
            return Ok(false);
        };
        if membership.state != ShareState::Live {
            return Ok(membership.state == state);
        }
        if self.tokens.get(&held.share_id)?.as_deref() != Some(held.token.as_str()) {
            return Ok(false);
        }
        membership.state = state;
        self.write(shares)?;
        self.tokens.delete(&held.share_id)?;
        Ok(true)
    }

    fn enrol(
        &self,
        fresh: Membership,
        token: &str,
        keep_stage: bool,
    ) -> Result<Membership, SyncError> {
        let _guard = self.guard()?;
        let mut shares = self.read()?;
        let at = shares.iter().position(|m| m.share_id == fresh.share_id);
        let earlier = at.map(|i| shares[i].holder.clone());
        let holder = match (earlier, fresh.holder) {
            (Some(Holder::Owner { .. }), Holder::Guest { .. }) => {
                return Err(SyncError::new("share.own_plan", OWN_PLAN));
            }
            (Some(Holder::Owner { stage, .. }), Holder::Owner { space, .. }) if keep_stage => {
                Holder::Owner { space, stage }
            }
            (
                Some(Holder::Guest { owner_name, .. }),
                Holder::Guest {
                    role,
                    owner_name: None,
                },
            ) => Holder::Guest { role, owner_name },
            (_, holder) => holder,
        };
        let membership = Membership { holder, ..fresh };
        match at {
            Some(i) => shares[i] = membership.clone(),
            None => shares.push(membership.clone()),
        }
        let before = self.tokens.get(&membership.share_id)?;
        self.tokens.put(&membership.share_id, token)?;
        let e = match self.swap(shares) {
            Ok(None) => return Ok(membership),
            Ok(Some(e)) => return Err(unsynced(&membership.holder, e)),
            Err(e) => e,
        };
        let restored = match before {
            Some(old) => self.tokens.put(&membership.share_id, &old),
            None => self.tokens.delete(&membership.share_id),
        };
        Err(match restored {
            Ok(()) => e,
            Err(d) => SyncError::new(
                e.code,
                format!(
                    "{} The key of the shared plan could not be removed: {}",
                    e.message, d.message
                ),
            ),
        })
    }

    fn learn(&self, held: &Held, now: ShareRole, owner: Option<String>) -> Result<(), SyncError> {
        let _guard = self.guard()?;
        let mut shares = self.read()?;
        let Some(membership) = shares.iter_mut().find(|m| m.share_id == held.share_id) else {
            return Err(unknown());
        };
        match &mut membership.holder {
            Holder::Guest { role, owner_name } => {
                let named = owner.or_else(|| owner_name.clone());
                if *role == now && *owner_name == named {
                    return Ok(());
                }
                *role = now;
                *owner_name = named;
            }
            Holder::Owner { .. } => return Ok(()),
        }
        self.write(shares)
    }

    fn set_stage(&self, share_id: &str, now: ShareStage) -> Result<(), SyncError> {
        let _guard = self.guard()?;
        let mut shares = self.read()?;
        let membership = shares
            .iter_mut()
            .find(|m| m.share_id == share_id)
            .ok_or_else(unknown)?;
        match &mut membership.holder {
            Holder::Owner { stage, .. } => *stage = now,
            Holder::Guest { .. } => return Err(SyncError::new("share.not_owner", NOT_OWNED)),
        }
        self.write(shares)
    }

    fn forget(&self, share_id: &str) -> Result<(), SyncError> {
        let _guard = self.guard()?;
        let mut shares = self.read()?;
        let at = shares
            .iter()
            .position(|m| m.share_id == share_id)
            .ok_or_else(unknown)?;
        shares.remove(at);
        self.drop_names(share_id)?;
        self.write(shares)?;
        self.tokens.delete(share_id)
    }

    fn drop_names(&self, share_id: &str) -> Result<(), SyncError> {
        match fs::remove_file(self.dir.join(names_file(share_id)?)) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
            Err(e) => Err(names_failed("delete", e)),
        }
    }

    fn names(&self, share_id: &str) -> Result<Option<StoredAuthors>, SyncError> {
        let file = names_file(share_id)?;
        let bytes = match fs::read(self.dir.join(&file)) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(names_failed("read", e)),
        };
        let stored: StoredAuthors =
            serde_json::from_slice(&bytes).map_err(|e| names_failed("read", e))?;
        if stored.v != NAMES_VERSION {
            return Err(names_failed(
                "read",
                format!("{file} has version {}, not {NAMES_VERSION}", stored.v),
            ));
        }
        if !fit(&stored.members, &stored.authors) {
            return Err(names_failed(
                "read",
                format!("the parts of {file} do not fit together"),
            ));
        }
        Ok(Some(stored))
    }

    fn keep_names(&self, held: &Held, drops: u64, names: &StoredAuthors) -> Result<(), SyncError> {
        let _guard = self.guard()?;
        let share_id = &held.share_id;
        let dropped = !held.guest && self.drops.load(Ordering::Acquire) != drops;
        if dropped || self.read()?.iter().all(|m| m.share_id != *share_id) {
            return Err(unknown());
        }
        let json = serde_json::to_vec(names).map_err(|e| names_failed("write", e))?;
        replace_file(&self.dir, &names_file(share_id)?, &json).map_err(|e| names_failed("write", e))
    }

    fn drop_names_outside(&self, joined: Option<&str>) -> Result<(), SyncError> {
        let _guard = self.guard()?;
        let left: Vec<Membership> = self
            .read()?
            .into_iter()
            .filter(|m| matches!(&m.holder, Holder::Owner { space, .. } if Some(space.as_str()) != joined))
            .collect();
        if left.is_empty() {
            return Ok(());
        }
        self.drops.fetch_add(1, Ordering::AcqRel);
        let failed: Vec<SyncError> = left
            .iter()
            .filter_map(|m| self.drop_names(&m.share_id).err())
            .collect();
        failed.into_iter().next().map_or(Ok(()), Err)
    }

    fn clear_tokens(&self) -> Result<(), SyncError> {
        let _guard = self.guard()?;
        let failed: Vec<SyncError> = self
            .read()?
            .iter()
            .filter(|m| m.state != ShareState::Live)
            .filter_map(|m| self.tokens.delete(&m.share_id).err())
            .collect();
        failed.into_iter().next().map_or(Ok(()), Err)
    }
}

pub struct ShareClient {
    local: Arc<Local>,
    http: reqwest::Client,
    timeout: Duration,
    cleared: AtomicBool,
}

impl ShareClient {
    pub fn new(dir: PathBuf, tokens: Arc<dyn TokenStore>, http: reqwest::Client) -> Self {
        Self {
            local: Arc::new(Local {
                dir,
                tokens,
                writing: Mutex::new(()),
                drops: AtomicU64::new(0),
            }),
            http,
            timeout: TIMEOUT,
            cleared: AtomicBool::new(false),
        }
    }

    async fn off<T: Send + 'static>(
        &self,
        work: impl FnOnce(&Local) -> Result<T, SyncError> + Send + 'static,
    ) -> Result<T, SyncError> {
        let local = Arc::clone(&self.local);
        tokio::task::spawn_blocking(move || work(&local))
            .await
            .map_err(|e| {
                SyncError::new("share.io", format!("The shared plans task stopped: {e}"))
            })?
    }

    async fn ready(&self) -> Result<(), SyncError> {
        self.off(|l| {
            l.read()?;
            l.tokens.probe()
        })
        .await
    }

    async fn held(&self, share_id: &str) -> Result<Held, SyncError> {
        let id = share_id.to_string();
        self.off(move |l| l.held(&id)).await
    }

    async fn own_space(&self, own: &SyncClient) -> Result<Member, SyncError> {
        let space = own.member().await?;
        if space.sync_off {
            return Err(SyncError::new("sync.off", SYNC_OFF));
        }
        Ok(space)
    }

    fn bearer(&self, method: Method, url: &Url, token: &str) -> RequestBuilder {
        self.http
            .request(method, url.clone())
            .header(AUTHORIZATION, format!("Bearer {token}"))
    }

    async fn send(
        &self,
        url: &Url,
        request: RequestBuilder,
        caller: Caller<'_>,
    ) -> Result<Response, Refusal> {
        let response = request
            .timeout(self.timeout)
            .send()
            .await
            .map_err(|e| as_share(transport(url, self.timeout, &e)))?;
        if response.status().is_success() {
            return Ok(response);
        }
        Err(self.refusal(url, response, caller).await)
    }

    async fn exchange<T: DeserializeOwned>(
        &self,
        url: &Url,
        request: RequestBuilder,
        caller: Caller<'_>,
    ) -> Result<T, Refusal> {
        let response = self.send(url, request, caller).await?;
        let status = response.status();
        let bytes = response
            .bytes()
            .await
            .map_err(|e| as_share(transport(url, self.timeout, &e)))?;
        serde_json::from_slice(&bytes).map_err(|e| {
            http(format!(
                "Server answered {} with an unexpected response: {e}",
                status.as_u16()
            ))
            .into()
        })
    }

    async fn over(
        &self,
        held: &Held,
        state: ShareState,
        code: &'static str,
        message: String,
        answered: String,
    ) -> SyncError {
        let held = held.clone();
        match self.off(move |l| l.settle(&held, state)).await {
            Ok(true) => SyncError::new(code, message),
            Ok(false) => http(answered),
            Err(e) => e,
        }
    }

    async fn refusal(&self, url: &Url, response: Response, caller: Caller<'_>) -> Refusal {
        let status = response.status();
        let retry = retry_after(response.headers());
        let bytes = match response.bytes().await {
            Ok(bytes) => bytes,
            Err(e) => return as_share(transport(url, self.timeout, &e)).into(),
        };
        let body = serde_json::from_slice::<ErrorBody>(&bytes).ok();
        if status == StatusCode::TOO_MANY_REQUESTS {
            return as_share(rate_limited(body.map(|b| b.message), retry)).into();
        }
        let Some(body) = body else {
            return as_share(match status {
                StatusCode::FORBIDDEN => forbidden_text(&bytes),
                _ => unexpected(status),
            })
            .into();
        };
        let answered = format!(
            "Server answered {} {}: {}",
            status.as_u16(),
            body.error,
            body.message
        );
        let ErrorBody {
            error,
            message,
            share_id,
        } = body;
        if (status.as_u16(), error.as_str()) == (409, "already_shared") {
            return Refusal {
                error: SyncError::new("share.already_shared", message),
                shared_as: share_id,
            };
        }
        match (status.as_u16(), error.as_str(), caller) {
            (401, _, Caller::Space) => SyncError::new("share.space_unauthorized", message),
            (401, _, _) => SyncError::new("share.unauthorized", message),
            (402, "lapsed", _) => SyncError::new("share.lapsed", message),
            (403, "access_ended", Caller::Share(held) | Caller::Change(held)) => {
                self.over(
                    held,
                    ShareState::Removed,
                    "share.access_ended",
                    message,
                    answered,
                )
                .await
            }
            (403, "revoked", Caller::Share(held) | Caller::Change(held)) => {
                self.over(
                    held,
                    ShareState::DeviceRemoved,
                    "share.revoked",
                    message,
                    answered,
                )
                .await
            }
            (410, "share_ended", Caller::Share(held) | Caller::Change(held)) => {
                self.over(held, ShareState::Ended, "share.ended", message, answered)
                    .await
            }
            (403, "revoked", Caller::Space) => SyncError::new("share.space_revoked", message),
            (410, "share_ended", _) => SyncError::new("share.ended", message),
            (403, "update_required", _) => SyncError::new("share.update_required", message),
            (403, "wrong_share", _) => SyncError::new("share.wrong_share", message),
            (403, "not_owner", _) => SyncError::new("share.not_owner", message),
            (403, "owner_device", _) => SyncError::new("share.owner_device", message),
            (404, "bad_code", _) => SyncError::new("share.bad_code", message),
            (404, "not_found", _) => SyncError::new("share.not_found", message),
            (409, "share_limit" | "member_limit" | "device_limit" | "invite_limit", _) => {
                SyncError::new("share.limit", message)
            }
            (409, "account_full", _) => SyncError::new("share.account_full", message),
            (410, "gone", _) => SyncError::new("share.plan_gone", message),
            (503, "share_pending", _) => SyncError::new(
                "share.pending",
                match retry {
                    Some(_) => rate_limited(Some(message), retry).message,
                    None => message,
                },
            ),
            (500, "internal", Caller::Change(_)) => SyncError::new("share.untold", message),
            (500, "purge_pending", _) => SyncError::new("share.purge_pending", message),
            (400, _, _) => SyncError::new("share.refused", message),
            (400..=499, _, _) => SyncError::new("share.refused", answered),
            _ => SyncError::new("share.http", answered),
        }
        .into()
    }

    pub async fn list(&self) -> Result<Vec<Membership>, SyncError> {
        self.off(Local::read).await
    }

    pub async fn set_aside(&self, secs: u64) -> Result<(), SyncError> {
        self.off(move |l| l.set_aside(secs)).await
    }

    pub async fn clear_ended_tokens(&self) -> Result<(), SyncError> {
        if self.cleared.load(Ordering::Acquire) {
            return Ok(());
        }
        self.off(Local::clear_tokens).await?;
        self.cleared.store(true, Ordering::Release);
        Ok(())
    }

    async fn keep_owned(
        &self,
        space: &Member,
        plan: &str,
        opened: Opened,
        stage: ShareStage,
        keep_stage: bool,
    ) -> Result<Membership, SyncError> {
        checked(&opened, plan)?;
        let membership = Membership {
            server: space.server.origin().ascii_serialization(),
            share_id: opened.share_id,
            plan: plan.to_string(),
            member_id: opened.member_id,
            device_id: opened.device_id,
            holder: Holder::Owner {
                space: space.space_id.clone(),
                stage,
            },
            state: ShareState::Live,
        };
        let token = opened.token;
        self.off(move |l| l.enrol(membership, &token, keep_stage))
            .await
    }

    async fn open_device(
        &self,
        space: &Member,
        share_id: &str,
        device_name: &str,
    ) -> Result<Opened, SyncError> {
        let url = share_url(&space.server, &[share_id, "owner-device"])?;
        let request = self
            .bearer(Method::POST, &url, &space.token)
            .json(&serde_json::json!({ "deviceName": device_name }));
        let opened: Opened = self.exchange(&url, request, Caller::Space).await?;
        if opened.share_id != share_id {
            return Err(http(format!(
                "The server opened share {} instead of {share_id}.",
                opened.share_id
            )));
        }
        Ok(opened)
    }

    pub async fn start(
        &self,
        own: &SyncClient,
        plan: &str,
        owner_name: &str,
        device_name: &str,
    ) -> Result<Membership, SyncError> {
        let space = self.own_space(own).await?;
        self.ready().await?;
        let url = share_url(&space.server, &[])?;
        let request = self
            .bearer(Method::POST, &url, &space.token)
            .json(&serde_json::json!({
                "plan": plan,
                "ownerName": owner_name,
                "deviceName": device_name
            }));
        let opened = match self.exchange(&url, request, Caller::Space).await {
            Ok(opened) => opened,
            Err(Refusal {
                shared_as: Some(share_id),
                ..
            }) => self.open_device(&space, &share_id, device_name).await?,
            Err(refusal) => return Err(refusal.into()),
        };
        self.keep_owned(&space, plan, opened, ShareStage::Filling, false)
            .await
    }

    pub async fn adopt(
        &self,
        own: &SyncClient,
        share_id: &str,
        plan: &str,
        device_name: &str,
    ) -> Result<Membership, SyncError> {
        let space = self.own_space(own).await?;
        self.ready().await?;
        let opened = self.open_device(&space, share_id, device_name).await?;
        self.keep_owned(&space, plan, opened, ShareStage::Shared, true)
            .await
    }

    pub async fn claim(
        &self,
        server: &str,
        code: &str,
        device_name: &str,
    ) -> Result<Membership, SyncError> {
        let server = host_url(server)?;
        self.ready().await?;
        let url = share_url(&server, &["claim"])?;
        let request = self
            .http
            .post(url.clone())
            .json(&serde_json::json!({ "code": code, "deviceName": device_name }));
        let Joined { opened, plan, role } = self.exchange(&url, request, Caller::Claim).await?;
        checked(&opened, &plan)?;
        if role == ShareRole::Owner {
            return Err(http("The server joined this computer as the owner."));
        }
        let held = Held {
            server: server.clone(),
            share_id: opened.share_id.clone(),
            token: opened.token.clone(),
            guest: true,
        };
        let member_id = opened.member_id.clone();
        let membership = Membership {
            server: server.origin().ascii_serialization(),
            share_id: opened.share_id,
            plan,
            member_id: opened.member_id,
            device_id: opened.device_id,
            holder: Holder::Guest {
                role,
                owner_name: None,
            },
            state: ShareState::Live,
        };
        let token = opened.token;
        let saved = self.off(move |l| l.enrol(membership, &token, false)).await;
        match saved {
            Ok(membership) => Ok(membership),
            Err(e) if e.code == "share.own_plan" => {
                Err(match self.leave(&held, &member_id).await {
                    Ok(()) => e,
                    Err(l) => SyncError::new(
                        e.code,
                        format!(
                            "{} The extra membership could not be removed: {}",
                            e.message, l.message
                        ),
                    ),
                })
            }
            Err(e) if e.code == "share.unsynced" => Err(e),
            Err(e) => Err(SyncError::new(
                "share.claim_lost",
                format!(
                    "{} The invite code is used up; ask the owner for a new one.",
                    e.message
                ),
            )),
        }
    }

    async fn leave(&self, held: &Held, member: &str) -> Result<(), SyncError> {
        let url = share_url(&held.server, &[&held.share_id, "members", member])?;
        let request = self.bearer(Method::DELETE, &url, &held.token);
        let _: IgnoredAny = self.exchange(&url, request, Caller::Claim).await?;
        Ok(())
    }

    pub async fn ticket(&self, share_id: &str) -> Result<Ticket, SyncError> {
        let held = self.held(share_id).await?;
        let url = share_url(&held.server, &[&held.share_id, "ticket"])?;
        let request = self.bearer(Method::POST, &url, &held.token);
        Ok(self.exchange(&url, request, Caller::Share(&held)).await?)
    }

    pub async fn view(&self, share_id: &str) -> Result<ShareView, SyncError> {
        let held = self.held(share_id).await?;
        let url = share_url(&held.server, &[&held.share_id])?;
        let request = self.bearer(Method::GET, &url, &held.token);
        let view: ShareView = self.exchange(&url, request, Caller::Share(&held)).await?;
        let role = view.role;
        if held.guest && role == ShareRole::Owner {
            return Err(http(OWNER_VIEW));
        }
        let owner = view
            .members
            .iter()
            .find(|m| m.role == ShareRole::Owner)
            .map(|m| m.name.clone());
        self.off(move |l| l.learn(&held, role, owner)).await?;
        Ok(view)
    }

    async fn authors_page(&self, held: &Held, after: u64) -> Result<AuthorsPage, SyncError> {
        let mut url = share_url(&held.server, &[&held.share_id, "authors"])?;
        url.query_pairs_mut()
            .append_pair("after", &after.to_string());
        let request = self.bearer(Method::GET, &url, &held.token);
        let page: AuthorsPage = self
            .exchange(&url, request, Caller::Share(held))
            .await
            .map_err(|refusal| match SyncError::from(refusal) {
                e if e.code == "share.not_found" => SyncError::new("share.old_server", OLD_SERVER),
                e => e,
            })?;
        if !fit(&page.members, &page.authors) {
            return Err(http(UNFIT));
        }
        Ok(page)
    }

    pub async fn authors(&self, share_id: &str) -> Result<Authors, SyncError> {
        let drops = self.local.drops.load(Ordering::Acquire);
        let held = self.held(share_id).await?;
        let id = held.share_id.clone();
        let saved = self
            .off(move |l| Ok(l.names(&id)))
            .await?
            .unwrap_or_default();
        let mut names = saved.clone().unwrap_or_else(StoredAuthors::empty);
        let mut restarted = false;
        loop {
            let page = self.authors_page(&held, names.next).await?;
            let again = page.from != names.next;
            let lost = again && (restarted || page.from != 0);
            if lost || page.next < page.from || (page.more && page.next == page.from) {
                return Err(http(REPEATED));
            }
            restarted |= again;
            let more = page.more;
            names.take(page);
            if !more {
                break;
            }
        }
        if saved.as_ref() != Some(&names) {
            let kept = names.clone();
            self.off(move |l| l.keep_names(&held, drops, &kept)).await?;
        }
        Ok(names.told())
    }

    pub async fn authors_held(&self, share_id: &str) -> Result<Option<Authors>, SyncError> {
        let id = share_id.to_string();
        let names = self.off(move |l| l.names(&id)).await?;
        Ok(names.map(StoredAuthors::told))
    }

    pub async fn drop_names_outside(&self, joined: Option<&str>) -> Result<(), SyncError> {
        let joined = joined.map(str::to_string);
        self.off(move |l| l.drop_names_outside(joined.as_deref()))
            .await
    }

    pub async fn invite(&self, share_id: &str, ask: &InviteAsk) -> Result<InviteCode, SyncError> {
        let held = self.held(share_id).await?;
        let url = share_url(&held.server, &[&held.share_id, "invites"])?;
        let request = self.bearer(Method::POST, &url, &held.token).json(ask);
        Ok(self.exchange(&url, request, Caller::Share(&held)).await?)
    }

    pub async fn cancel_invite(&self, share_id: &str, invite: &str) -> Result<(), SyncError> {
        let held = self.held(share_id).await?;
        let url = share_url(&held.server, &[&held.share_id, "invites", invite])?;
        let request = self.bearer(Method::DELETE, &url, &held.token);
        let _: IgnoredAny = self.exchange(&url, request, Caller::Share(&held)).await?;
        Ok(())
    }

    pub async fn edit_member(
        &self,
        share_id: &str,
        member: &str,
        edit: &MemberEdit,
    ) -> Result<MemberState, SyncError> {
        let held = self.held(share_id).await?;
        let url = share_url(&held.server, &[&held.share_id, "members", member])?;
        let request = self.bearer(Method::PATCH, &url, &held.token).json(edit);
        Ok(self.exchange(&url, request, Caller::Change(&held)).await?)
    }

    pub async fn remove_member(&self, share_id: &str, member: &str) -> Result<(), SyncError> {
        self.remove(share_id, "members", member).await
    }

    pub async fn remove_device(&self, share_id: &str, device: &str) -> Result<(), SyncError> {
        self.remove(share_id, "devices", device).await
    }

    async fn remove(&self, share_id: &str, what: &str, id: &str) -> Result<(), SyncError> {
        let held = self.held(share_id).await?;
        let url = share_url(&held.server, &[&held.share_id, what, id])?;
        let request = self.bearer(Method::DELETE, &url, &held.token);
        let _: IgnoredAny = self.exchange(&url, request, Caller::Change(&held)).await?;
        Ok(())
    }

    pub async fn stage(&self, share_id: &str, stage: ShareStage) -> Result<(), SyncError> {
        let id = share_id.to_string();
        self.off(move |l| l.set_stage(&id, stage)).await
    }

    pub async fn end(&self, own: &SyncClient, share_id: &str) -> Result<(), SyncError> {
        if !is_share_id(share_id) {
            return Err(unknown());
        }
        let space = self.own_space(own).await?;
        let url = share_url(&space.server, &[share_id])?;
        let request = self.bearer(Method::DELETE, &url, &space.token);
        match self.send(&url, request, Caller::Space).await {
            Ok(_) => Ok(()),
            Err(refusal) if refusal.error.code == "share.ended" => Ok(()),
            Err(refusal) => Err(refusal.into()),
        }
    }

    pub async fn forget(&self, share_id: &str) -> Result<(), SyncError> {
        let id = share_id.to_string();
        self.off(move |l| l.forget(&id)).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::MemoryTokens;
    use mockito::{Matcher, Mock, Server, ServerGuard};
    use serde_json::{json, Value};
    use tempfile::TempDir;

    const SPACE: &str = "sp000000000";
    const SPACE_TOKEN: &str = "sp000000000.tok_SPACE";
    const SHARE: &str = "s-shareAAAAAA";
    const TOKEN: &str = "s-shareAAAAAA.tok_SHARE";
    const FRESH: &str = "s-shareAAAAAA.tok_FRESH";
    const PLAN: &str = "planAAAAAAA";
    const MEMBER: &str = "memberAAAAA";
    const DEVICE: &str = "deviceAAAAA";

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

        fn client(&self) -> ShareClient {
            ShareClient::new(
                self.dir.path().to_path_buf(),
                self.tokens.clone(),
                reqwest::Client::new(),
            )
        }

        fn own(&self) -> SyncClient {
            SyncClient::new(
                self.dir.path().to_path_buf(),
                self.tokens.clone(),
                reqwest::Client::new(),
            )
        }

        fn url(&self) -> String {
            self.server.url()
        }

        fn join_space(&self) {
            fs::write(
                self.dir.path().join("sync.json"),
                json!({ "server": self.url(), "spaceId": SPACE, "deviceId": "devA0000000", "deviceName": "Mac", "account": SPACE, "revoked": false }).to_string(),
            )
            .expect("write sync.json");
            self.tokens.put(SPACE, SPACE_TOKEN).expect("store");
        }

        fn guest(&self, role: &str, state: &str) -> Value {
            json!({ "server": self.url(), "shareId": SHARE, "plan": PLAN, "memberId": MEMBER, "deviceId": DEVICE, "kind": "guest", "role": role, "state": state })
        }

        fn owner(&self, stage: &str) -> Value {
            json!({ "server": self.url(), "shareId": SHARE, "plan": PLAN, "memberId": MEMBER, "deviceId": DEVICE, "kind": "owner", "space": SPACE, "stage": stage, "state": "live" })
        }

        fn hold(&self, membership: Value) {
            fs::write(
                self.dir.path().join(FILE),
                json!({ "v": 1, "shares": [membership] }).to_string(),
            )
            .expect("write shares.json");
            self.tokens.put(SHARE, TOKEN).expect("store");
        }

        fn stored(&self) -> Value {
            serde_json::from_slice(&fs::read(self.dir.path().join(FILE)).expect("read shares.json"))
                .expect("shares.json is JSON")
        }

        fn token(&self) -> Option<String> {
            self.tokens.get(SHARE).expect("read the memory token")
        }

        fn space_is_untouched(&self) {
            let sync: Value = serde_json::from_slice(
                &fs::read(self.dir.path().join("sync.json")).expect("read sync.json"),
            )
            .expect("sync.json is JSON");
            assert_eq!(sync["revoked"], json!(false));
            assert_eq!(
                self.tokens.get(SPACE).expect("read").as_deref(),
                Some(SPACE_TOKEN)
            );
        }

        async fn answer(
            &mut self,
            method: &str,
            path: &str,
            token: &str,
            status: usize,
            body: Value,
        ) -> Mock {
            self.server
                .mock(method, path)
                .match_header("authorization", format!("Bearer {token}").as_str())
                .with_status(status)
                .with_body(body.to_string())
                .expect(1)
                .create_async()
                .await
        }

        async fn nothing(&mut self) -> Vec<Mock> {
            let mut mocks = Vec::new();
            for method in ["GET", "POST", "PATCH", "DELETE"] {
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
    }

    fn at(rest: &str) -> String {
        format!("/v1/shares/{SHARE}{rest}")
    }

    fn opened(token: &str) -> Value {
        json!({ "shareId": SHARE, "memberId": MEMBER, "deviceId": DEVICE, "token": token })
    }

    fn joined(role: &str) -> Value {
        json!({ "shareId": SHARE, "plan": PLAN, "memberId": MEMBER, "deviceId": DEVICE, "token": TOKEN, "role": role })
    }

    fn refusal(error: &str) -> Value {
        json!({ "error": error, "message": "The server's sentence." })
    }

    struct BrokenKeychain;

    fn broken<T>() -> Result<T, SyncError> {
        Err(SyncError::new("keychain.unavailable", "no keychain here"))
    }

    impl TokenStore for BrokenKeychain {
        fn probe(&self) -> Result<(), SyncError> {
            broken()
        }
        fn get(&self, _: &str) -> Result<Option<String>, SyncError> {
            broken()
        }
        fn put(&self, _: &str, _: &str) -> Result<(), SyncError> {
            broken()
        }
        fn delete(&self, _: &str) -> Result<(), SyncError> {
            broken()
        }
    }

    #[tokio::test]
    async fn a_claim_needs_no_space_and_keeps_the_token_in_the_keychain() {
        let mut f = Fixture::new().await;
        let m = f
            .server
            .mock("POST", "/v1/shares/claim")
            .match_header("authorization", Matcher::Missing)
            .match_body(Matcher::Json(
                json!({ "code": "ABCD-EFGH-JKLM", "deviceName": "Mac" }),
            ))
            .with_body(joined("viewer").to_string())
            .expect(1)
            .create_async()
            .await;
        let membership = f
            .client()
            .claim(&f.url(), "ABCD-EFGH-JKLM", "Mac")
            .await
            .expect("claim");
        m.assert_async().await;
        assert_eq!(
            serde_json::to_value(&membership).expect("json"),
            f.guest("viewer", "live")
        );
        assert_eq!(
            f.stored(),
            json!({ "v": 1, "shares": [f.guest("viewer", "live")] })
        );
        assert_eq!(f.token().as_deref(), Some(TOKEN));
        assert!(!f.dir.path().join("sync.json").exists());
        assert_eq!(f.client().list().await, Ok(vec![membership]));
    }

    #[tokio::test]
    async fn a_claim_refuses_another_host() {
        let f = Fixture::new().await;
        let e = f
            .client()
            .claim("https://example.org", "ABCD-EFGH-JKLM", "Mac")
            .await
            .expect_err("another host");
        assert_eq!(e.code, "share.host");
    }

    #[tokio::test]
    async fn a_claim_reads_the_file_and_the_keychain_before_it_uses_the_code() {
        let mut f = Fixture::new().await;
        let mocks = f.nothing().await;
        let broken = ShareClient::new(
            f.dir.path().to_path_buf(),
            Arc::new(BrokenKeychain),
            reqwest::Client::new(),
        );
        let e = broken
            .claim(&f.url(), "ABCD-EFGH-JKLM", "Mac")
            .await
            .expect_err("no keychain");
        assert_eq!(e.code, "keychain.unavailable");
        for (text, code) in [
            ("{", "share.corrupt"),
            (r#"{"v":1,"shares":[{"plan":1}]}"#, "share.corrupt"),
            (r#"{"v":2,"shares":[]}"#, "share.io"),
            (r#"{"v":2,"members":{}}"#, "share.io"),
        ] {
            fs::write(f.dir.path().join(FILE), text).expect("write");
            let e = f
                .client()
                .claim(&f.url(), "ABCD-EFGH-JKLM", "Mac")
                .await
                .expect_err("an unreadable file");
            assert_eq!(e.code, code, "{text}");
            assert_eq!(
                f.client().list().await.expect_err("unreadable").code,
                code,
                "{text}"
            );
        }
        for m in mocks {
            m.assert_async().await;
        }
    }

    #[tokio::test]
    async fn a_damaged_list_is_named_and_kept_beside_the_new_one() {
        let mut f = Fixture::new().await;
        fs::write(f.dir.path().join(FILE), "{").expect("write");
        let client = f.client();
        let e = client.list().await.expect_err("a damaged list");
        assert_eq!(e.code, "share.corrupt");
        assert!(
            e.message.starts_with("shares.json is not valid: "),
            "{}",
            e.message
        );
        client.set_aside(1_700_000_000).await.expect("set aside");
        assert_eq!(client.list().await.expect("an empty list"), Vec::new());
        f.server
            .mock("POST", "/v1/shares/claim")
            .with_body(joined("editor").to_string())
            .create_async()
            .await;
        client
            .claim(&f.url(), "ABCD-EFGH-JKLM", "Mac")
            .await
            .expect("a new invitation");
        assert_eq!(client.list().await.expect("the new list").len(), 1);
        assert_eq!(
            fs::read_to_string(f.dir.path().join("shares.bad-1700000000.json")).expect("read"),
            "{"
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_claim_that_cannot_be_saved_says_the_code_is_used_up() {
        use std::os::unix::fs::PermissionsExt;
        let mut f = Fixture::new().await;
        f.server
            .mock("POST", "/v1/shares/claim")
            .with_body(joined("editor").to_string())
            .create_async()
            .await;
        let mode = |m: u32| {
            fs::set_permissions(f.dir.path(), fs::Permissions::from_mode(m)).expect("chmod")
        };
        mode(0o555);
        let claimed = f.client().claim(&f.url(), "ABCD-EFGH-JKLM", "Mac").await;
        mode(0o755);
        let e = claimed.expect_err("a read-only folder");
        assert_eq!(e.code, "share.claim_lost");
        assert!(
            e.message.contains("The invite code is used up"),
            "{}",
            e.message
        );
        assert_eq!(f.token(), None);
    }

    #[cfg(unix)]
    async fn unsynced<T>(f: &Fixture, work: impl std::future::Future<Output = T>) -> (T, String) {
        use std::os::unix::fs::PermissionsExt;
        let mode = |m: u32| {
            fs::set_permissions(f.dir.path(), fs::Permissions::from_mode(m)).expect("chmod")
        };
        mode(0o333);
        let synced = crate::fsutil::sync_dir(f.dir.path());
        let done = work.await;
        mode(0o755);
        let cause = synced.expect_err("a folder that cannot be opened");
        (done, cause.to_string())
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_claim_keeps_the_key_when_only_the_folder_sync_failed() {
        let mut f = Fixture::new().await;
        f.server
            .mock("POST", "/v1/shares/claim")
            .with_body(joined("editor").to_string())
            .create_async()
            .await;
        let client = f.client();
        let url = f.url();
        let (claimed, cause) = unsynced(&f, client.claim(&url, "ABCD-EFGH-JKLM", "Mac")).await;
        assert_eq!(
            claimed,
            Err(SyncError::new(
                "share.unsynced",
                format!("The shared plan was added, but WebBoard could not make sure the disk keeps that: {cause}. Restart WebBoard to open it. If it is not listed then, ask the owner for a new code.")
            ))
        );
        assert_eq!(f.token().as_deref(), Some(TOKEN));
        assert_eq!(
            f.stored(),
            json!({ "v": 1, "shares": [f.guest("editor", "live")] })
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn an_owner_keeps_the_new_key_when_only_the_folder_sync_failed() {
        let mut f = Fixture::new().await;
        f.join_space();
        f.hold(f.owner("shared"));
        f.answer("POST", "/v1/shares", SPACE_TOKEN, 200, opened(FRESH))
            .await;
        let (client, own) = (f.client(), f.own());
        let (started, cause) = unsynced(&f, client.start(&own, PLAN, "Mira", "Mac")).await;
        assert_eq!(
            started,
            Err(SyncError::new(
                "share.unsynced",
                format!("The plan is shared, but WebBoard could not make sure the disk keeps the key: {cause}. Try again.")
            ))
        );
        assert_eq!(f.token().as_deref(), Some(FRESH));
        assert_eq!(
            f.stored(),
            json!({ "v": 1, "shares": [f.owner("filling")] })
        );
        f.space_is_untouched();
    }

    #[tokio::test]
    async fn a_code_for_a_plan_this_computer_owns_is_given_back() {
        let mut f = Fixture::new().await;
        f.hold(f.owner("shared"));
        f.server
            .mock("POST", "/v1/shares/claim")
            .with_body(
                json!({ "shareId": SHARE, "plan": PLAN, "memberId": "memberBBBBB", "deviceId": "deviceBBBBB", "token": FRESH, "role": "editor" })
                    .to_string(),
            )
            .create_async()
            .await;
        let left = f
            .answer(
                "DELETE",
                &at("/members/memberBBBBB"),
                FRESH,
                200,
                json!({ "closed": 0 }),
            )
            .await;
        let e = f
            .client()
            .claim(&f.url(), "ABCD-EFGH-JKLM", "Mac")
            .await
            .expect_err("own plan");
        left.assert_async().await;
        assert_eq!(e, SyncError::new("share.own_plan", OWN_PLAN));
        assert_eq!(f.stored()["shares"], json!([f.owner("shared")]));
        assert_eq!(f.token().as_deref(), Some(TOKEN));
    }

    #[tokio::test]
    async fn a_share_token_that_names_another_share_is_not_stored() {
        let mut f = Fixture::new().await;
        let mut answer = joined("editor");
        answer["token"] = json!("s-otherAAAAAA.tok");
        f.server
            .mock("POST", "/v1/shares/claim")
            .with_body(answer.to_string())
            .create_async()
            .await;
        let e = f
            .client()
            .claim(&f.url(), "ABCD-EFGH-JKLM", "Mac")
            .await
            .expect_err("a foreign token");
        assert_eq!(e.code, "share.http");
        assert!(!f.dir.path().join(FILE).exists());
        assert_eq!(f.token(), None);
    }

    #[tokio::test]
    async fn sharing_uses_the_space_token_and_starts_filling() {
        let mut f = Fixture::new().await;
        f.join_space();
        let m = f
            .server
            .mock("POST", "/v1/shares")
            .match_header("authorization", format!("Bearer {SPACE_TOKEN}").as_str())
            .match_body(Matcher::Json(
                json!({ "plan": PLAN, "ownerName": "Mira", "deviceName": "Mac" }),
            ))
            .with_body(opened(TOKEN).to_string())
            .expect(1)
            .create_async()
            .await;
        let membership = f
            .client()
            .start(&f.own(), PLAN, "Mira", "Mac")
            .await
            .expect("start");
        m.assert_async().await;
        assert_eq!(
            serde_json::to_value(&membership).expect("json"),
            f.owner("filling")
        );
        assert_eq!(f.token().as_deref(), Some(TOKEN));
        f.space_is_untouched();
    }

    #[tokio::test]
    async fn a_plan_already_shared_is_adopted() {
        let mut f = Fixture::new().await;
        f.join_space();
        let mut already = refusal("already_shared");
        already["shareId"] = json!(SHARE);
        f.answer("POST", "/v1/shares", SPACE_TOKEN, 409, already)
            .await;
        let device = f
            .answer(
                "POST",
                &at("/owner-device"),
                SPACE_TOKEN,
                200,
                opened(TOKEN),
            )
            .await;
        let membership = f
            .client()
            .start(&f.own(), PLAN, "Mira", "Mac")
            .await
            .expect("start");
        device.assert_async().await;
        assert_eq!(
            serde_json::to_value(&membership).expect("json"),
            f.owner("filling")
        );
    }

    #[tokio::test]
    async fn adopting_replaces_the_token_and_keeps_a_recorded_stage() {
        let mut f = Fixture::new().await;
        f.join_space();
        f.answer(
            "POST",
            &at("/owner-device"),
            SPACE_TOKEN,
            200,
            opened(TOKEN),
        )
        .await;
        let client = f.client();
        client
            .adopt(&f.own(), SHARE, PLAN, "Mac")
            .await
            .expect("adopt");
        assert_eq!(f.stored()["shares"], json!([f.owner("shared")]));
        client
            .stage(SHARE, ShareStage::Ending)
            .await
            .expect("stage");
        f.server.reset();
        f.answer(
            "POST",
            &at("/owner-device"),
            SPACE_TOKEN,
            200,
            opened(FRESH),
        )
        .await;
        client
            .adopt(&f.own(), SHARE, PLAN, "Mac")
            .await
            .expect("adopt again");
        assert_eq!(f.stored()["shares"], json!([f.owner("ending")]));
        assert_eq!(f.token().as_deref(), Some(FRESH));
    }

    #[tokio::test]
    async fn sharing_without_a_space_makes_no_request() {
        let mut f = Fixture::new().await;
        let mocks = f.nothing().await;
        let e = f
            .client()
            .start(&f.own(), PLAN, "Mira", "Mac")
            .await
            .expect_err("no space");
        assert_eq!(e.code, "sync.not_joined");
        for m in mocks {
            m.assert_async().await;
        }
    }

    #[tokio::test]
    async fn an_end_of_access_is_recorded_and_deletes_only_the_share_token() {
        for (status, error, code, state) in [
            (403, "access_ended", "share.access_ended", "removed"),
            (403, "revoked", "share.revoked", "device-removed"),
            (410, "share_ended", "share.ended", "ended"),
        ] {
            let mut f = Fixture::new().await;
            f.join_space();
            f.hold(f.guest("editor", "live"));
            let ticket = f
                .answer("POST", &at("/ticket"), TOKEN, status, refusal(error))
                .await;
            let client = f.client();
            assert_eq!(
                client.ticket(SHARE).await,
                Err(SyncError::new(code, "The server's sentence."))
            );
            assert_eq!(f.stored()["shares"], json!([f.guest("editor", state)]));
            assert_eq!(f.token(), None, "{error}");
            f.space_is_untouched();
            assert_eq!(
                client.ticket(SHARE).await.expect_err("already over").code,
                code
            );
            ticket.assert_async().await;
        }
    }

    #[tokio::test]
    async fn a_late_answer_for_a_replaced_token_changes_nothing() {
        let f = Fixture::new().await;
        f.hold(f.guest("editor", "live"));
        let held = f.client().local.held(SHARE).expect("held");
        f.tokens.put(SHARE, FRESH).expect("store");
        assert_eq!(
            f.client().local.settle(&held, ShareState::Removed),
            Ok(false)
        );
        assert_eq!(f.stored()["shares"], json!([f.guest("editor", "live")]));
        assert_eq!(f.token().as_deref(), Some(FRESH));
    }

    #[tokio::test]
    async fn every_other_refusal_has_its_own_code_and_keeps_the_membership() {
        for (status, error, code) in [
            (400, "bad_request", "share.refused"),
            (401, "unauthorized", "share.unauthorized"),
            (402, "lapsed", "share.lapsed"),
            (403, "update_required", "share.update_required"),
            (403, "wrong_share", "share.wrong_share"),
            (403, "not_owner", "share.not_owner"),
            (403, "owner_device", "share.owner_device"),
            (404, "not_found", "share.not_found"),
            (409, "member_limit", "share.limit"),
            (409, "device_limit", "share.limit"),
            (409, "invite_limit", "share.limit"),
        ] {
            let mut f = Fixture::new().await;
            f.hold(f.guest("editor", "live"));
            f.answer("POST", &at("/invites"), TOKEN, status, refusal(error))
                .await;
            assert_eq!(
                f.client().invite(SHARE, &InviteAsk::Device).await,
                Err(SyncError::new(code, "The server's sentence.")),
                "{error}"
            );
            assert_eq!(f.stored()["shares"], json!([f.guest("editor", "live")]));
            assert_eq!(f.token().as_deref(), Some(TOKEN));
        }
    }

    #[tokio::test]
    async fn a_share_that_is_still_opening_names_the_wait() {
        for (after, told) in [("60", "1 minute"), ("150", "3 minutes")] {
            let mut f = Fixture::new().await;
            f.join_space();
            f.server
                .mock("POST", "/v1/shares")
                .with_status(503)
                .with_header("Retry-After", after)
                .with_body(refusal("share_pending").to_string())
                .create_async()
                .await;
            let message = format!("The server's sentence. Try again in {told}.");
            assert_eq!(
                f.client().start(&f.own(), PLAN, "Mira", "Mac").await,
                Err(SyncError::new("share.pending", message))
            );
        }
    }

    #[tokio::test]
    async fn refusals_of_a_call_with_the_space_token_leave_the_space_alone() {
        for (status, error, code) in [
            (401, "unauthorized", "share.space_unauthorized"),
            (402, "lapsed", "share.lapsed"),
            (403, "revoked", "share.space_revoked"),
            (409, "share_limit", "share.limit"),
            (409, "account_full", "share.account_full"),
            (403, "update_required", "share.update_required"),
            (409, "already_shared", "share.already_shared"),
            (410, "gone", "share.plan_gone"),
            (410, "share_ended", "share.ended"),
            (503, "share_pending", "share.pending"),
        ] {
            let mut f = Fixture::new().await;
            f.join_space();
            f.answer("POST", "/v1/shares", SPACE_TOKEN, status, refusal(error))
                .await;
            assert_eq!(
                f.client().start(&f.own(), PLAN, "Mira", "Mac").await,
                Err(SyncError::new(code, "The server's sentence.")),
                "{error}"
            );
            f.space_is_untouched();
            assert!(!f.dir.path().join(FILE).exists());
        }
    }

    #[tokio::test]
    async fn a_bad_code_and_a_limit_on_tries_are_named() {
        let mut f = Fixture::new().await;
        f.server
            .mock("POST", "/v1/shares/claim")
            .with_status(404)
            .with_body(refusal("bad_code").to_string())
            .create_async()
            .await;
        let client = f.client();
        assert_eq!(
            client
                .claim(&f.url(), "x", "Mac")
                .await
                .expect_err("bad")
                .code,
            "share.bad_code"
        );
        f.server.reset();
        f.server
            .mock("POST", "/v1/shares/claim")
            .with_status(429)
            .with_header("retry-after", "120")
            .with_body(refusal("rate_limited").to_string())
            .create_async()
            .await;
        assert_eq!(
            client
                .claim(&f.url(), "x", "Mac")
                .await
                .expect_err("limited"),
            SyncError::new(
                "share.rate_limited",
                "The server's sentence. Try again in 2 minutes."
            )
        );
    }

    #[tokio::test]
    async fn the_view_stores_the_role_and_reads_the_invites() {
        let mut f = Fixture::new().await;
        f.hold(f.guest("editor", "live"));
        let body = json!({
            "plan": PLAN,
            "role": "viewer",
            "members": [{ "id": MEMBER, "name": "Mira", "role": "owner", "devices": [{ "id": DEVICE, "name": "Mac", "lastSeenAt": 5 }], "removed": false }]
        });
        f.answer("GET", &at(""), TOKEN, 200, body.clone()).await;
        let view = f.client().view(SHARE).await.expect("view");
        assert_eq!(serde_json::to_value(&view).expect("json"), body);
        let mut named = f.guest("viewer", "live");
        named["ownerName"] = json!("Mira");
        assert_eq!(f.stored()["shares"], json!([named]));
        assert_eq!(
            serde_json::to_value(f.client().list().await.expect("list")).expect("json"),
            json!([named])
        );
        let mut renamed = body.clone();
        renamed["members"][0]["name"] = json!("Mira Okafor");
        f.server.reset();
        f.answer("GET", &at(""), TOKEN, 200, renamed).await;
        f.client().view(SHARE).await.expect("view");
        assert_eq!(f.stored()["shares"][0]["ownerName"], json!("Mira Okafor"));
        let mut unnamed = body.clone();
        unnamed["members"] = json!([]);
        f.server.reset();
        f.answer("GET", &at(""), TOKEN, 200, unnamed).await;
        f.client().view(SHARE).await.expect("view");
        assert_eq!(f.stored()["shares"][0]["ownerName"], json!("Mira Okafor"));
        let mut owned = body;
        owned["role"] = json!("owner");
        owned["invites"] = json!([{ "id": "0123456789abcdef", "kind": "person", "role": "editor", "name": "Ben", "member": null, "expiresAt": 9 }]);
        f.hold(f.owner("shared"));
        f.server.reset();
        f.answer("GET", &at(""), TOKEN, 200, owned.clone()).await;
        let view = f.client().view(SHARE).await.expect("view");
        assert_eq!(serde_json::to_value(&view).expect("json"), owned);
        assert_eq!(f.stored()["shares"], json!([f.owner("shared")]));
    }

    struct StuckTokens {
        tokens: MemoryTokens,
        stuck: AtomicBool,
    }

    impl TokenStore for StuckTokens {
        fn probe(&self) -> Result<(), SyncError> {
            self.tokens.probe()
        }
        fn get(&self, id: &str) -> Result<Option<String>, SyncError> {
            self.tokens.get(id)
        }
        fn put(&self, id: &str, token: &str) -> Result<(), SyncError> {
            self.tokens.put(id, token)
        }
        fn delete(&self, id: &str) -> Result<(), SyncError> {
            if self.stuck.load(Ordering::Acquire) {
                return Err(SyncError::new("keychain.io", "the keychain is busy"));
            }
            self.tokens.delete(id)
        }
    }

    fn stuck(f: &Fixture) -> (Arc<StuckTokens>, impl Fn() -> ShareClient) {
        let tokens = Arc::new(StuckTokens {
            tokens: MemoryTokens::new(),
            stuck: AtomicBool::new(true),
        });
        tokens.put(SHARE, TOKEN).expect("store");
        let dir = f.dir.path().to_path_buf();
        let made = tokens.clone();
        (tokens, move || {
            ShareClient::new(dir.clone(), made.clone(), reqwest::Client::new())
        })
    }

    #[tokio::test]
    async fn an_end_of_access_stays_written_when_the_keychain_fails_and_the_next_start_deletes_the_token(
    ) {
        let mut f = Fixture::new().await;
        f.hold(f.guest("editor", "live"));
        f.answer("POST", &at("/ticket"), TOKEN, 403, refusal("access_ended"))
            .await;
        let (tokens, client) = stuck(&f);
        let first = client();
        assert_eq!(
            first.ticket(SHARE).await.expect_err("busy").code,
            "keychain.io"
        );
        assert_eq!(f.stored()["shares"], json!([f.guest("editor", "removed")]));
        assert_eq!(
            first.ticket(SHARE).await.expect_err("over").code,
            "share.access_ended"
        );
        let next = client();
        assert_eq!(
            next.clear_ended_tokens().await.expect_err("busy").code,
            "keychain.io"
        );
        assert_eq!(tokens.get(SHARE), Ok(Some(TOKEN.to_string())));
        tokens.stuck.store(false, Ordering::Release);
        assert_eq!(next.clear_ended_tokens().await, Ok(()));
        assert_eq!(tokens.get(SHARE), Ok(None));
    }

    #[tokio::test]
    async fn a_start_keeps_the_token_of_a_live_share() {
        let f = Fixture::new().await;
        f.hold(f.guest("editor", "live"));
        assert_eq!(f.client().clear_ended_tokens().await, Ok(()));
        assert_eq!(f.token().as_deref(), Some(TOKEN));
    }

    #[tokio::test]
    async fn forgetting_writes_the_file_before_it_deletes_the_token() {
        let f = Fixture::new().await;
        f.hold(f.guest("editor", "removed"));
        let (tokens, client) = stuck(&f);
        assert_eq!(
            client().forget(SHARE).await.expect_err("busy").code,
            "keychain.io"
        );
        assert_eq!(f.stored(), json!({ "v": 1, "shares": [] }));
        assert_eq!(tokens.get(SHARE), Ok(Some(TOKEN.to_string())));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_forget_that_cannot_be_written_keeps_the_token() {
        use std::os::unix::fs::PermissionsExt;
        let f = Fixture::new().await;
        f.hold(f.guest("editor", "live"));
        let mode = |m: u32| {
            fs::set_permissions(f.dir.path(), fs::Permissions::from_mode(m)).expect("chmod")
        };
        mode(0o555);
        let forgotten = f.client().forget(SHARE).await;
        mode(0o755);
        assert_eq!(forgotten.expect_err("a read-only folder").code, "share.io");
        assert_eq!(f.token().as_deref(), Some(TOKEN));
    }

    #[tokio::test]
    async fn a_guest_is_never_told_it_is_the_owner() {
        let mut f = Fixture::new().await;
        f.hold(f.guest("editor", "live"));
        f.answer(
            "GET",
            &at(""),
            TOKEN,
            200,
            json!({ "plan": PLAN, "role": "owner", "members": [] }),
        )
        .await;
        assert_eq!(
            f.client().view(SHARE).await,
            Err(SyncError::new("share.http", OWNER_VIEW))
        );
        assert_eq!(f.stored()["shares"], json!([f.guest("editor", "live")]));
    }

    #[tokio::test]
    async fn a_redirect_is_not_followed() {
        let mut f = Fixture::new().await;
        f.hold(f.guest("editor", "live"));
        let target = f
            .server
            .mock("POST", "/elsewhere")
            .expect(0)
            .create_async()
            .await;
        f.server
            .mock("POST", at("/ticket").as_str())
            .with_status(307)
            .with_header("location", "/elsewhere")
            .create_async()
            .await;
        let client = ShareClient::new(
            f.dir.path().to_path_buf(),
            f.tokens.clone(),
            crate::sync::http_client().expect("http client"),
        );
        assert_eq!(
            client.ticket(SHARE).await,
            Err(SyncError::new(
                "share.http",
                "Server answered 307 with an unexpected response."
            ))
        );
        target.assert_async().await;
    }

    #[tokio::test]
    async fn people_calls_send_what_the_server_reads() {
        let mut f = Fixture::new().await;
        f.hold(f.owner("shared"));
        let client = f.client();
        let bearer = format!("Bearer {TOKEN}");
        let issued = json!({ "id": "0123456789abcdef", "code": "ABCD-EFGH-JKLM", "expiresAt": 9 });
        let person = f
            .server
            .mock("POST", at("/invites").as_str())
            .match_header("authorization", bearer.as_str())
            .match_body(Matcher::Json(
                json!({ "kind": "person", "name": "Ben", "role": "viewer" }),
            ))
            .with_body(issued.to_string())
            .expect(1)
            .create_async()
            .await;
        let ask = InviteAsk::Person {
            name: "Ben".into(),
            role: ShareRole::Viewer,
        };
        let code = client.invite(SHARE, &ask).await.expect("invite");
        person.assert_async().await;
        assert_eq!(serde_json::to_value(&code).expect("json"), issued);
        let patch = f
            .server
            .mock("PATCH", at("/members/memberBBBBB").as_str())
            .match_body(Matcher::Json(json!({ "role": "editor" })))
            .with_body(
                json!({ "memberId": "memberBBBBB", "name": "Ben", "role": "editor", "closed": 1 })
                    .to_string(),
            )
            .expect(1)
            .create_async()
            .await;
        let edit = MemberEdit {
            name: None,
            role: Some(ShareRole::Editor),
        };
        let state = client
            .edit_member(SHARE, "memberBBBBB", &edit)
            .await
            .expect("edit");
        patch.assert_async().await;
        assert_eq!(state.role, ShareRole::Editor);
        let cancel = f
            .answer(
                "DELETE",
                &at("/invites/0123456789abcdef"),
                TOKEN,
                200,
                json!({ "id": "0123456789abcdef" }),
            )
            .await;
        client
            .cancel_invite(SHARE, "0123456789abcdef")
            .await
            .expect("cancel");
        cancel.assert_async().await;
        let device = f
            .answer(
                "DELETE",
                &at("/devices/deviceBBBBB"),
                TOKEN,
                200,
                json!({ "closed": 0 }),
            )
            .await;
        client
            .remove_device(SHARE, "deviceBBBBB")
            .await
            .expect("remove device");
        device.assert_async().await;
    }

    #[tokio::test]
    async fn a_removal_whose_connections_stay_open_is_untold() {
        let mut f = Fixture::new().await;
        f.hold(f.owner("shared"));
        f.answer(
            "DELETE",
            &at("/members/memberBBBBB"),
            TOKEN,
            500,
            refusal("internal"),
        )
        .await;
        assert_eq!(
            f.client().remove_member(SHARE, "memberBBBBB").await,
            Err(SyncError::new("share.untold", "The server's sentence."))
        );
        f.answer("POST", &at("/ticket"), TOKEN, 500, refusal("internal"))
            .await;
        assert_eq!(
            f.client().ticket(SHARE).await.expect_err("a fault").code,
            "share.http"
        );
    }

    #[tokio::test]
    async fn ending_uses_the_space_token_and_an_ended_share_counts_as_done() {
        let mut f = Fixture::new().await;
        f.join_space();
        f.hold(f.owner("ending"));
        let gone = f
            .answer("DELETE", &at(""), SPACE_TOKEN, 204, json!({}))
            .await;
        assert_eq!(f.client().end(&f.own(), SHARE).await, Ok(()));
        gone.assert_async().await;
        f.server.reset();
        f.answer("DELETE", &at(""), SPACE_TOKEN, 410, refusal("share_ended"))
            .await;
        assert_eq!(f.client().end(&f.own(), SHARE).await, Ok(()));
        f.server.reset();
        f.answer(
            "DELETE",
            &at(""),
            SPACE_TOKEN,
            500,
            refusal("purge_pending"),
        )
        .await;
        assert_eq!(
            f.client()
                .end(&f.own(), SHARE)
                .await
                .expect_err("pending")
                .code,
            "share.purge_pending"
        );
        assert_eq!(f.stored()["shares"], json!([f.owner("ending")]));
    }

    #[tokio::test]
    async fn forgetting_drops_the_membership_and_its_token() {
        let f = Fixture::new().await;
        f.hold(f.guest("viewer", "live"));
        let client = f.client();
        assert_eq!(client.forget(SHARE).await, Ok(()));
        assert_eq!(f.stored(), json!({ "v": 1, "shares": [] }));
        assert_eq!(f.token(), None);
        assert_eq!(
            client.forget(SHARE).await.expect_err("unknown").code,
            "share.unknown"
        );
        assert_eq!(
            client.ticket(SHARE).await.expect_err("unknown").code,
            "share.unknown"
        );
    }

    #[tokio::test]
    async fn a_guest_has_no_stage_and_a_missing_token_is_named() {
        let f = Fixture::new().await;
        f.hold(f.guest("viewer", "live"));
        let client = f.client();
        assert_eq!(
            client
                .stage(SHARE, ShareStage::Shared)
                .await
                .expect_err("a guest")
                .code,
            "share.not_owner"
        );
        f.tokens.delete(SHARE).expect("delete");
        assert_eq!(
            client.ticket(SHARE).await,
            Err(SyncError::new("keychain.missing", MISSING))
        );
    }

    #[tokio::test]
    async fn an_unreachable_server_is_share_http() {
        let f = Fixture::new().await;
        let mut membership = f.guest("viewer", "live");
        membership["server"] = json!("http://127.0.0.1:1");
        f.hold(membership);
        assert_eq!(
            f.client().ticket(SHARE).await.expect_err("no server").code,
            "share.http"
        );
    }

    const NOOR: &str = "memberBBBBB";
    const ILSE: &str = "memberCCCCC";

    fn person(id: &str, name: &str, removed: bool) -> Value {
        json!({ "id": id, "name": name, "removed": removed })
    }

    fn people() -> Value {
        json!([person(MEMBER, "Ada", false), person(NOOR, "Noor", false)])
    }

    fn page(authors: Value, from: u64, next: u64, more: bool) -> Value {
        json!({ "members": people(), "authors": authors, "from": from, "next": next, "more": more })
    }

    fn names_path(f: &Fixture) -> PathBuf {
        f.dir.path().join(format!("share-authors-{SHARE}.json"))
    }

    fn names_stored(f: &Fixture) -> Value {
        serde_json::from_slice(&fs::read(names_path(f)).expect("read the names"))
            .expect("the names are JSON")
    }

    fn save_names(f: &Fixture, next: u64, authors: Value) -> Value {
        let stored = json!({ "v": 1, "next": next, "members": people(), "authors": authors });
        fs::write(names_path(f), stored.to_string()).expect("write the names");
        stored
    }

    async fn names_after(f: &mut Fixture, after: u64, status: usize, body: Value) -> Mock {
        f.answer(
            "GET",
            &at(&format!("/authors?after={after}")),
            TOKEN,
            status,
            body,
        )
        .await
    }

    fn told(authors: &Authors) -> Value {
        serde_json::to_value(authors).expect("json")
    }

    #[tokio::test]
    async fn names_are_read_page_by_page_merged_and_kept_with_the_last_cursor() {
        let mut f = Fixture::new().await;
        f.hold(f.guest("viewer", "live"));
        let client = f.client();
        assert_eq!(client.authors_held(SHARE).await, Ok(None));
        let first = names_after(
            &mut f,
            0,
            200,
            page(
                json!([{ "member": MEMBER, "spans": [[7, 12, 5], [9, 0, 2]] }]),
                0,
                40,
                true,
            ),
        )
        .await;
        let second = names_after(
            &mut f,
            40,
            200,
            json!({
                "members": [person(MEMBER, "Ada Lind", false), person(NOOR, "Noor", true)],
                "authors": [
                    { "member": NOOR, "spans": [[7, 30, 1]] },
                    { "member": MEMBER, "spans": [[7, 17, 3], [7, 10, 4], [7, 21, 1]] }
                ],
                "from": 40, "next": 55, "more": false
            }),
        )
        .await;
        let names = client.authors(SHARE).await.expect("names");
        first.assert_async().await;
        second.assert_async().await;
        let members = json!([
            person(MEMBER, "Ada Lind", false),
            person(NOOR, "Noor", true)
        ]);
        let authors = json!([
            { "member": MEMBER, "spans": [[7, 10, 10], [7, 21, 1], [9, 0, 2]] },
            { "member": NOOR, "spans": [[7, 30, 1]] }
        ]);
        assert_eq!(
            told(&names),
            json!({ "members": members, "authors": authors })
        );
        assert_eq!(
            names_stored(&f),
            json!({ "v": 1, "next": 55, "members": members, "authors": authors })
        );
        assert_eq!(f.client().authors_held(SHARE).await, Ok(Some(names)));
    }

    #[tokio::test]
    async fn the_next_read_asks_from_the_kept_cursor_and_writes_nothing_when_nothing_is_new() {
        let mut f = Fixture::new().await;
        f.hold(f.owner("shared"));
        let stored = save_names(&f, 55, json!([{ "member": NOOR, "spans": [[7, 30, 1]] }]));
        let text = serde_json::to_string_pretty(&stored).expect("json");
        fs::write(names_path(&f), &text).expect("write the names");
        let asked = names_after(&mut f, 55, 200, page(json!([]), 55, 55, false)).await;
        let names = f.client().authors(SHARE).await.expect("names");
        asked.assert_async().await;
        assert_eq!(told(&names)["authors"], stored["authors"]);
        assert_eq!(
            fs::read_to_string(names_path(&f)).expect("read the names"),
            text
        );
    }

    #[tokio::test]
    async fn a_server_that_went_back_is_read_again_and_the_kept_names_stay() {
        let mut f = Fixture::new().await;
        f.hold(f.owner("shared"));
        let mut stored = save_names(
            &f,
            900,
            json!([{ "member": ILSE, "spans": [[3, 0, 4]] }, { "member": NOOR, "spans": [[7, 30, 1]] }]),
        );
        stored["members"] = json!([
            person(MEMBER, "Ada", false),
            person(NOOR, "Noor", false),
            person(ILSE, "Ilse", false)
        ]);
        fs::write(names_path(&f), stored.to_string()).expect("write the names");
        names_after(
            &mut f,
            900,
            200,
            page(
                json!([{ "member": NOOR, "spans": [[7, 31, 2]] }]),
                0,
                12,
                false,
            ),
        )
        .await;
        f.client().authors(SHARE).await.expect("names");
        assert_eq!(
            names_stored(&f),
            json!({
                "v": 1,
                "next": 12,
                "members": [person(MEMBER, "Ada", false), person(NOOR, "Noor", false), person(ILSE, "Ilse", true)],
                "authors": [{ "member": ILSE, "spans": [[3, 0, 4]] }, { "member": NOOR, "spans": [[7, 30, 3]] }]
            })
        );
    }

    #[tokio::test]
    async fn a_page_that_leads_nowhere_is_refused_and_nothing_is_kept() {
        for (from, next, more) in [(0, 0, true), (5, 9, false), (0, 40, true)] {
            let mut f = Fixture::new().await;
            f.hold(f.guest("editor", "live"));
            names_after(&mut f, 0, 200, page(json!([]), from, next, more)).await;
            names_after(&mut f, 40, 200, page(json!([]), 40, 30, false)).await;
            assert_eq!(
                f.client().authors(SHARE).await,
                Err(SyncError::new(
                    "share.http",
                    "The server repeated a page of names."
                )),
                "{from} {next} {more}"
            );
            assert!(!names_path(&f).exists());
        }
    }

    #[tokio::test]
    async fn a_server_that_starts_again_twice_is_refused() {
        let mut f = Fixture::new().await;
        f.hold(f.guest("editor", "live"));
        save_names(&f, 900, json!([]));
        names_after(&mut f, 900, 200, page(json!([]), 0, 40, true)).await;
        names_after(&mut f, 40, 200, page(json!([]), 0, 40, true)).await;
        assert_eq!(
            f.client().authors(SHARE).await.expect_err("a loop"),
            SyncError::new("share.http", "The server repeated a page of names.")
        );
    }

    #[tokio::test]
    async fn names_the_app_could_never_read_are_refused_before_they_are_kept() {
        for authors in [
            json!([{ "member": ILSE, "spans": [[7, 0, 1]] }]),
            json!([{ "member": NOOR, "spans": [[7, 0, 0]] }]),
            json!([{ "member": NOOR, "spans": [[7, 9_007_199_254_740_991_u64, 1]] }]),
            json!([{ "member": NOOR, "spans": [[u64::MAX, 0, 1]] }]),
        ] {
            let mut f = Fixture::new().await;
            f.hold(f.guest("editor", "live"));
            names_after(&mut f, 0, 200, page(authors.clone(), 0, 4, false)).await;
            assert_eq!(
                f.client().authors(SHARE).await,
                Err(SyncError::new(
                    "share.http",
                    "The server sent names that do not fit together."
                )),
                "{authors}"
            );
            assert!(!names_path(&f).exists());
        }
    }

    #[tokio::test]
    async fn a_server_without_the_names_says_so_and_the_share_stays_live() {
        let mut f = Fixture::new().await;
        f.hold(f.guest("editor", "live"));
        let stored = save_names(&f, 55, json!([{ "member": NOOR, "spans": [[7, 30, 1]] }]));
        names_after(&mut f, 55, 404, refusal("not_found")).await;
        assert_eq!(
            f.client().authors(SHARE).await,
            Err(SyncError::new(
                "share.old_server",
                "The sync server does not send names yet."
            ))
        );
        assert_eq!(f.stored()["shares"], json!([f.guest("editor", "live")]));
        assert_eq!(f.token().as_deref(), Some(TOKEN));
        assert_eq!(names_stored(&f), stored);
    }

    #[tokio::test]
    async fn an_end_of_access_settles_the_share_and_keeps_the_names() {
        for (status, error, code, state) in [
            (403, "access_ended", "share.access_ended", "removed"),
            (403, "revoked", "share.revoked", "device-removed"),
            (410, "share_ended", "share.ended", "ended"),
        ] {
            let mut f = Fixture::new().await;
            f.hold(f.guest("editor", "live"));
            let stored = save_names(&f, 55, json!([{ "member": NOOR, "spans": [[7, 30, 1]] }]));
            let asked = names_after(&mut f, 55, status, refusal(error)).await;
            let client = f.client();
            for _ in 0..2 {
                assert_eq!(
                    client.authors(SHARE).await.expect_err("it is over").code,
                    code
                );
            }
            asked.assert_async().await;
            assert_eq!(f.stored()["shares"], json!([f.guest("editor", state)]));
            assert_eq!(f.token(), None);
            assert_eq!(names_stored(&f), stored);
            let held = client.authors_held(SHARE).await.expect("held");
            assert_eq!(
                held.map(|names| told(&names)["authors"].clone()),
                Some(stored["authors"].clone())
            );
        }
    }

    #[tokio::test]
    async fn names_that_cannot_be_read_are_reported_and_replaced_by_the_next_read() {
        let unknown = json!({ "v": 1, "next": 5, "members": people(), "authors": [{ "member": ILSE, "spans": [[7, 0, 1]] }] });
        for text in [
            "{".to_string(),
            json!({ "v": 2, "next": 5, "members": [], "authors": [] }).to_string(),
            unknown.to_string(),
        ] {
            let mut f = Fixture::new().await;
            f.hold(f.guest("editor", "live"));
            fs::write(names_path(&f), &text).expect("write the names");
            let e = f
                .client()
                .authors_held(SHARE)
                .await
                .expect_err("unreadable names");
            assert_eq!(e.code, "share.io", "{text}");
            assert!(
                e.message.starts_with("Could not read the saved names: "),
                "{}",
                e.message
            );
            names_after(&mut f, 0, 200, page(json!([]), 0, 4, false)).await;
            f.client().authors(SHARE).await.expect("names");
            assert_eq!(names_stored(&f)["next"], json!(4));
        }
    }

    #[tokio::test]
    async fn forgetting_a_share_deletes_its_names() {
        let f = Fixture::new().await;
        f.hold(f.guest("viewer", "ended"));
        save_names(&f, 5, json!([]));
        assert_eq!(f.client().forget(SHARE).await, Ok(()));
        assert!(!names_path(&f).exists());
        assert_eq!(f.stored(), json!({ "v": 1, "shares": [] }));
    }

    #[tokio::test]
    async fn names_that_cannot_be_deleted_keep_the_share_so_that_it_can_be_tried_again() {
        let f = Fixture::new().await;
        f.hold(f.guest("viewer", "live"));
        fs::create_dir(names_path(&f)).expect("a folder in the way");
        let e = f.client().forget(SHARE).await.expect_err("in the way");
        assert_eq!(e.code, "share.io");
        assert!(
            e.message.starts_with("Could not delete the saved names: "),
            "{}",
            e.message
        );
        assert_eq!(f.stored()["shares"], json!([f.guest("viewer", "live")]));
        assert_eq!(f.token().as_deref(), Some(TOKEN));
    }

    #[tokio::test]
    async fn names_that_arrive_after_the_share_was_forgotten_are_not_kept() {
        let mut f = Fixture::new().await;
        f.hold(f.guest("editor", "live"));
        let client = f.client();
        let local = Arc::clone(&client.local);
        let body = page(json!([]), 0, 4, false).to_string();
        f.server
            .mock("GET", at("/authors?after=0").as_str())
            .with_body_from_request(move |_| {
                local.forget(SHARE).expect("forget");
                body.clone().into_bytes()
            })
            .create_async()
            .await;
        assert_eq!(
            client.authors(SHARE).await,
            Err(SyncError::new("share.unknown", UNKNOWN))
        );
        assert!(!names_path(&f).exists());
    }

    #[tokio::test]
    async fn a_computer_that_left_the_space_of_its_share_keeps_no_names() {
        for (joined, kept) in [
            (Some(SPACE), true),
            (Some("sp111111111"), false),
            (None, false),
        ] {
            let f = Fixture::new().await;
            f.hold(f.owner("shared"));
            save_names(&f, 5, json!([]));
            for _ in 0..2 {
                assert_eq!(f.client().drop_names_outside(joined).await, Ok(()));
                assert_eq!(names_path(&f).exists(), kept, "{joined:?}");
            }
            assert_eq!(f.stored()["shares"], json!([f.owner("shared")]));
            assert_eq!(f.token().as_deref(), Some(TOKEN));
        }
    }

    #[tokio::test]
    async fn a_guest_keeps_the_names_whatever_space_the_computer_is_in() {
        let f = Fixture::new().await;
        f.hold(f.guest("viewer", "live"));
        save_names(&f, 5, json!([]));
        assert_eq!(f.client().drop_names_outside(None).await, Ok(()));
        assert!(names_path(&f).exists());
    }

    #[tokio::test]
    async fn names_of_one_left_share_that_cannot_be_deleted_do_not_save_those_of_another() {
        let f = Fixture::new().await;
        let mut second = f.owner("shared");
        second["shareId"] = json!("s-shareBBBBBB");
        fs::write(
            f.dir.path().join(FILE),
            json!({ "v": 1, "shares": [second, f.owner("shared")] }).to_string(),
        )
        .expect("write shares.json");
        let stuck = f.dir.path().join("share-authors-s-shareBBBBBB.json");
        fs::create_dir(&stuck).expect("a folder in the way");
        save_names(&f, 5, json!([]));
        let e = f
            .client()
            .drop_names_outside(None)
            .await
            .expect_err("in the way");
        assert_eq!(e.code, "share.io");
        assert!(
            e.message.starts_with("Could not delete the saved names: "),
            "{}",
            e.message
        );
        assert!(!names_path(&f).exists());
        fs::remove_dir(&stuck).expect("clear the way");
        assert_eq!(f.client().drop_names_outside(None).await, Ok(()));
    }

    #[tokio::test]
    async fn names_that_arrive_after_the_space_was_left_are_not_kept() {
        let mut f = Fixture::new().await;
        f.hold(f.owner("shared"));
        let client = f.client();
        let local = Arc::clone(&client.local);
        let body = page(json!([]), 0, 4, false).to_string();
        f.server
            .mock("GET", at("/authors?after=0").as_str())
            .with_body_from_request(move |_| {
                local.drop_names_outside(None).expect("leave the space");
                body.clone().into_bytes()
            })
            .create_async()
            .await;
        assert_eq!(
            client.authors(SHARE).await,
            Err(SyncError::new("share.unknown", UNKNOWN))
        );
        assert!(!names_path(&f).exists());
    }

    #[tokio::test]
    async fn names_of_something_that_is_no_share_are_not_looked_up() {
        let f = Fixture::new().await;
        for id in ["../sync", "planAAAAAAA", ""] {
            assert_eq!(
                f.client().authors_held(id).await,
                Err(SyncError::new("share.unknown", UNKNOWN))
            );
        }
    }
}
