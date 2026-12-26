use std::future::Future;
use std::sync::Arc;

use serde::Serialize;
use suite_store::{
    Entitled, Error as StoreError, Pending, Purchase, Restored, Signed, Sink, StoreBridge,
    StoreProduct,
};
use webboard_core::error::Result;
use webboard_core::sync::{Entitlement, SpaceInfo, SyncStatus};
use webboard_core::CommandError;

use super::sync::SyncState;

pub(crate) const PRODUCTS: [&str; 4] = [
    "org.rokass.webboard.sync.month",
    "org.rokass.webboard.sync.year",
    "org.rokass.webboard.suite.month",
    "org.rokass.webboard.suite.year",
];

const FIRST_SPACE: &str = "This device syncs in the original space, which has no account to hold a purchase. Buy or restore on a device that has an account.";

pub(crate) trait Server: Send + Sync {
    fn status(&self) -> impl Future<Output = Result<SyncStatus>> + Send;
    fn create_account(
        &self,
        address: &str,
        device_name: &str,
    ) -> impl Future<Output = Result<SpaceInfo>> + Send;
    fn apple_transaction(&self, jws: &str) -> impl Future<Output = Result<Entitlement>> + Send;
    fn apple_claim(
        &self,
        address: &str,
        jws: &str,
        device_name: &str,
        new_account: bool,
    ) -> impl Future<Output = Result<SpaceInfo>> + Send;
    fn entitlement(&self) -> impl Future<Output = Result<Entitlement>> + Send;
}

impl Server for SyncState {
    async fn status(&self) -> Result<SyncStatus> {
        self.client.status().await.map_err(CommandError::from)
    }

    async fn create_account(&self, address: &str, device_name: &str) -> Result<SpaceInfo> {
        let device = self
            .device("licence_purchase", device_name.to_string())
            .await?;
        self.client
            .create_account(address, &device)
            .await
            .map_err(CommandError::from)
    }

    async fn apple_transaction(&self, jws: &str) -> Result<Entitlement> {
        self.client
            .apple_transaction(jws)
            .await
            .map_err(CommandError::from)
    }

    async fn apple_claim(
        &self,
        address: &str,
        jws: &str,
        device_name: &str,
        new_account: bool,
    ) -> Result<SpaceInfo> {
        let device = self
            .device("licence_restore", device_name.to_string())
            .await?;
        self.client
            .apple_claim(address, jws, &device, new_account)
            .await
            .map_err(CommandError::from)
    }

    async fn entitlement(&self) -> Result<Entitlement> {
        self.client.entitlement().await.map_err(CommandError::from)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Outcome {
    Purchased,
    Pending,
    Cancelled,
    Restored,
    Nothing,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Unsettled {
    pub code: String,
    pub message: String,
}

impl From<CommandError> for Unsettled {
    fn from(e: CommandError) -> Self {
        Self {
            code: e.code,
            message: e.message,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Products {
    pub products: Vec<StoreProduct>,
    pub missing: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Purchased {
    pub outcome: Outcome,
    pub entitlement: Option<Entitlement>,
    pub created: Option<SpaceInfo>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Restore {
    pub outcome: Outcome,
    pub entitlement: Option<Entitlement>,
    pub joined: Option<SpaceInfo>,
    pub unverified: u32,
    pub failed: Vec<Unsettled>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub products: Vec<String>,
    pub unverified: u32,
    pub entitlement: Option<Entitlement>,
    pub claimable: bool,
    pub failed: Vec<Unsettled>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Changed {
    Posted {
        entitlement: Entitlement,
    },
    Unclaimed {
        #[serde(rename = "productId")]
        product_id: String,
    },
    Failed {
        code: String,
        message: String,
    },
}

enum Holder {
    Account(SpaceInfo),
    FirstSpace,
    Nobody,
}

fn holder(status: SyncStatus) -> Holder {
    match status.space {
        Some(space) if !status.revoked && space.account.is_some() => Holder::Account(space),
        Some(_) if !status.revoked => Holder::FirstSpace,
        _ => Holder::Nobody,
    }
}

fn first_space() -> CommandError {
    CommandError::new("licence.first_space", FIRST_SPACE)
}

fn store_error(e: StoreError) -> CommandError {
    match e {
        StoreError::Store { code, detail } => CommandError::new(&code, detail),
        other => CommandError::new("licence.system", other.to_string()),
    }
}

fn posted(e: CommandError) -> CommandError {
    match e.code.as_str() {
        "sync.held_elsewhere" => CommandError::new("licence.held_elsewhere", e.message),
        "sync.stale_proof" => CommandError::new("licence.stale_proof", e.message),
        "sync.device_removed" => CommandError::new("licence.device_removed", e.message),
        "sync.link_needed" => CommandError::new("licence.link_needed", e.message),
        "sync.link_choice" => CommandError::new("licence.link_choice", e.message),
        "sync.server_error" => CommandError::new(
            "licence.server_error",
            format!(
                "The purchase stays unfinished and comes back at the next start: {}",
                e.message
            ),
        ),
        "sync.http" => CommandError::new(
            "licence.server_unreachable",
            format!(
                "The purchase stays unfinished and comes back at the next start: {}",
                e.message
            ),
        ),
        _ => e,
    }
}

async fn wait<T: Send + 'static>(pending: Pending<T>) -> Result<T> {
    super::blocking("the App Store", "licence.system", move || {
        pending.wait().map_err(store_error)
    })
    .await
}

async fn settle<S: Server, B: StoreBridge>(
    server: &S,
    bridge: &B,
    signed: &Signed,
) -> Result<Entitlement> {
    let entitlement = server
        .apple_transaction(&signed.jws)
        .await
        .map_err(posted)?;
    wait(bridge.finish(signed.transaction_id)).await?;
    Ok(entitlement)
}

#[derive(Default)]
struct Settled {
    last: Option<Entitlement>,
    failed: Vec<Unsettled>,
}

async fn settle_all<S: Server, B: StoreBridge>(
    server: &S,
    bridge: &B,
    transactions: &[Signed],
) -> Settled {
    let mut settled = Settled::default();
    for signed in transactions {
        match settle(server, bridge, signed).await {
            Ok(entitlement) => settled.last = Some(entitlement),
            Err(e) => settled.failed.push(e.into()),
        }
    }
    settled
}

async fn read_if_unknown<S: Server>(server: &S, mut settled: Settled) -> Settled {
    if settled.last.is_none() {
        match server.entitlement().await {
            Ok(entitlement) => settled.last = Some(entitlement),
            Err(e) => settled.failed.push(e.into()),
        }
    }
    settled
}

const REFUSED_CLAIMS: [&str; 7] = [
    "sync.bad_proof",
    "sync.device_limit",
    "sync.gone",
    "licence.stale_proof",
    "licence.device_removed",
    "licence.link_needed",
    "licence.link_choice",
];

struct Claimed {
    at: Option<(usize, SpaceInfo)>,
    failed: Vec<Unsettled>,
}

async fn claim_first<S: Server>(
    server: &S,
    transactions: &[Signed],
    address: &str,
    device_name: &str,
    new_account: bool,
) -> Claimed {
    let mut failed = vec![];
    for (at, signed) in transactions.iter().enumerate() {
        match server
            .apple_claim(address, &signed.jws, device_name, new_account)
            .await
        {
            Ok(space) => {
                return Claimed {
                    at: Some((at, space)),
                    failed: vec![],
                }
            }
            Err(e) => {
                let e = posted(e);
                let refused = REFUSED_CLAIMS.contains(&e.code.as_str());
                failed.push(e.into());
                if !refused {
                    break;
                }
            }
        }
    }
    Claimed { at: None, failed }
}

pub(crate) async fn products<B: StoreBridge>(bridge: &B) -> Result<Products> {
    let found = wait(bridge.products(&PRODUCTS)).await?;
    let mut products = Vec::with_capacity(found.len());
    for product in found {
        let at = PRODUCTS
            .iter()
            .position(|id| *id == product.id)
            .ok_or_else(|| {
                CommandError::new(
                    "licence.system",
                    format!(
                        "The App Store answered {}, which was not asked for.",
                        product.id
                    ),
                )
            })?;
        products.push((at, product));
    }
    if products.is_empty() {
        return Err(CommandError::new(
            "licence.unavailable",
            format!("The App Store offers none of {}.", PRODUCTS.join(", ")),
        ));
    }
    products.sort_by_key(|(at, _)| *at);
    let missing = PRODUCTS
        .iter()
        .filter(|id| !products.iter().any(|(_, p)| p.id == **id))
        .map(ToString::to_string)
        .collect();
    Ok(Products {
        products: products.into_iter().map(|(_, p)| p).collect(),
        missing,
    })
}

pub(crate) async fn purchase<S, B, F, Fut>(
    server: &S,
    bridge: Arc<B>,
    product: &str,
    address: &str,
    device_name: &str,
    begin: F,
) -> Result<Purchased>
where
    S: Server,
    B: StoreBridge,
    F: FnOnce(Arc<B>, String, String) -> Fut,
    Fut: Future<Output = Result<Pending<Purchase>>>,
{
    if !PRODUCTS.contains(&product) {
        return Err(CommandError::new(
            "licence.unavailable",
            format!("{product} is not sold in WebBoard."),
        ));
    }
    let (space, created) = match holder(server.status().await?) {
        Holder::Account(space) => (space, None),
        Holder::FirstSpace => return Err(first_space()),
        Holder::Nobody => {
            let space = server.create_account(address, device_name).await?;
            (space.clone(), Some(space))
        }
    };
    let token = space.link_id.ok_or_else(|| {
        CommandError::new(
            "licence.system",
            format!(
                "Account {} has no link id on this device, so a purchase cannot name it.",
                space.space_id
            ),
        )
    })?;
    let pending = begin(Arc::clone(&bridge), product.to_string(), token).await?;
    let (outcome, entitlement) = match wait(pending).await? {
        Purchase::Purchased { transaction } => (
            Outcome::Purchased,
            Some(settle(server, &*bridge, &transaction).await?),
        ),
        Purchase::Pending => (Outcome::Pending, None),
        Purchase::Cancelled => (Outcome::Cancelled, None),
    };
    Ok(Purchased {
        outcome,
        entitlement,
        created,
    })
}

pub(crate) async fn restore<S: Server, B: StoreBridge>(
    server: &S,
    bridge: &B,
    address: &str,
    device_name: &str,
    new_account: bool,
) -> Result<Restore> {
    let Entitled {
        transactions,
        unverified,
    } = match wait(bridge.restore()).await? {
        Restored::Cancelled => {
            return Ok(Restore {
                outcome: Outcome::Cancelled,
                entitlement: None,
                joined: None,
                unverified: 0,
                failed: vec![],
            })
        }
        Restored::Synced { entitled } => entitled,
    };
    if transactions.is_empty() {
        return Ok(Restore {
            outcome: Outcome::Nothing,
            entitlement: None,
            joined: None,
            unverified,
            failed: vec![],
        });
    }
    let (settled, joined) = match holder(server.status().await?) {
        Holder::Account(_) => (settle_all(server, bridge, &transactions).await, None),
        Holder::FirstSpace => return Err(first_space()),
        Holder::Nobody => {
            let claimed =
                claim_first(server, &transactions, address, device_name, new_account).await;
            match claimed.at {
                None => (
                    Settled {
                        last: None,
                        failed: claimed.failed,
                    },
                    None,
                ),
                Some((at, space)) => {
                    let mut others = transactions;
                    let first = others.remove(at);
                    let finished = wait(bridge.finish(first.transaction_id)).await;
                    let mut settled = settle_all(server, bridge, &others).await;
                    if let Err(e) = finished {
                        settled.failed.insert(0, e.into());
                    }
                    (read_if_unknown(server, settled).await, Some(space))
                }
            }
        }
    };
    let outcome = if settled.last.is_some() || joined.is_some() {
        Outcome::Restored
    } else {
        Outcome::Failed
    };
    Ok(Restore {
        outcome,
        entitlement: settled.last,
        joined,
        unverified,
        failed: settled.failed,
    })
}

pub(crate) async fn status<S: Server, B: StoreBridge>(server: &S, bridge: &B) -> Result<Status> {
    let Entitled {
        transactions,
        unverified,
    } = wait(bridge.entitlements()).await?;
    let products = transactions.iter().map(|t| t.product_id.clone()).collect();
    let (settled, claimable) = match holder(server.status().await?) {
        Holder::Account(_) => {
            let settled = settle_all(server, bridge, &transactions).await;
            (read_if_unknown(server, settled).await, false)
        }
        Holder::FirstSpace => (
            Settled {
                last: Some(server.entitlement().await?),
                failed: vec![],
            },
            false,
        ),
        Holder::Nobody => (Settled::default(), !transactions.is_empty()),
    };
    Ok(Status {
        products,
        unverified,
        entitlement: settled.last,
        claimable,
        failed: settled.failed,
    })
}

pub(crate) async fn update<S: Server, B: StoreBridge>(
    server: &S,
    bridge: &B,
    delivered: std::result::Result<Signed, StoreError>,
) -> Changed {
    let failed = |e: CommandError| Changed::Failed {
        code: e.code,
        message: e.message,
    };
    let signed = match delivered {
        Ok(signed) => signed,
        Err(e) => return failed(store_error(e)),
    };
    let status = match server.status().await {
        Ok(status) => status,
        Err(e) => return failed(e),
    };
    match holder(status) {
        Holder::Account(_) => match settle(server, bridge, &signed).await {
            Ok(entitlement) => Changed::Posted { entitlement },
            Err(e) => failed(e),
        },
        Holder::FirstSpace | Holder::Nobody => Changed::Unclaimed {
            product_id: signed.product_id,
        },
    }
}

pub(crate) fn sink<S, B, E>(server: Arc<S>, bridge: Arc<B>, emit: E) -> Sink
where
    S: Server + 'static,
    B: StoreBridge,
    E: Fn(Changed) + Send + Sync + 'static,
{
    let emit = Arc::new(emit);
    Box::new(move |delivered| {
        let (server, bridge, emit) = (Arc::clone(&server), Arc::clone(&bridge), Arc::clone(&emit));
        tauri::async_runtime::spawn(async move {
            emit(update(&*server, &*bridge, delivered).await);
        });
    })
}

#[cfg(feature = "store-sync")]
pub use real::*;

#[cfg(feature = "store-sync")]
mod real {
    use std::ptr::NonNull;
    use std::sync::Arc;

    use suite_store::{AppleStore, StoreBridge, Ui};
    use tauri::{Emitter, Manager, State};
    use webboard_core::error::Result;
    use webboard_core::sync::{Entitlement, SpaceInfo, SyncStatus};
    use webboard_core::CommandError;

    use super::super::main_thread::Asked;
    use super::super::sync::SyncState;
    use super::super::Started;
    use super::{Changed, Products, Purchased, Restore, Server, Status};

    const CHANGED: &str = "licence-changed";

    pub struct LicenceState {
        bridge: Arc<AppleStore>,
    }

    #[derive(Clone, Copy)]
    struct Sheet;

    impl Asked for Sheet {
        const CMD: &'static str = "the App Store sheet";
        const STOPPED: &'static str = "licence.system";
        fn off_main(self) -> CommandError {
            CommandError::new(
                "licence.system",
                "The App Store sheet was asked for off the main thread.",
            )
        }
        fn no_controller(self) -> CommandError {
            CommandError::new(
                "licence.system",
                "The webview has no window to show the App Store sheet in.",
            )
        }
        fn unreachable(self, e: &str) -> CommandError {
            CommandError::new(
                "licence.system",
                format!("The App Store sheet could not reach the webview: {e}"),
            )
        }
    }

    #[cfg(target_os = "ios")]
    async fn on_main<T: Send + 'static>(
        window: &tauri::WebviewWindow,
        work: impl FnOnce(Ui) -> T + Send + 'static,
    ) -> Result<T> {
        super::super::main_thread::run(window, Sheet, move |controller| {
            let view = NonNull::from(controller).cast();
            Ok(work(unsafe { Ui::new(view) }))
        })
        .await
    }

    #[cfg(target_os = "macos")]
    async fn on_main<T: Send + 'static>(
        window: &tauri::WebviewWindow,
        work: impl FnOnce(Ui) -> T + Send + 'static,
    ) -> Result<T> {
        use super::super::main_thread::{lost, settle, MAIN_THREAD_WAIT};
        let (sender, done) = std::sync::mpsc::channel();
        window
            .with_webview(move |webview| {
                let result = match NonNull::new(webview.ns_window()) {
                    _ if objc2::MainThreadMarker::new().is_none() => Err(Sheet.off_main()),
                    Some(view) => Ok(work(unsafe { Ui::new(view) })),
                    None => Err(Sheet.no_controller()),
                };
                if let Some(fault) = lost(Sheet::CMD, sender.send(result)) {
                    eprintln!("{fault}");
                }
            })
            .map_err(|e| Sheet.unreachable(&e.to_string()))?;
        settle::<Sheet, T>(done, MAIN_THREAD_WAIT).await
    }

    struct Managed(tauri::AppHandle);

    impl Managed {
        fn sync(&self) -> Result<&SyncState> {
            self.0.state::<Started<SyncState>>().inner().get()
        }
    }

    impl Server for Managed {
        async fn status(&self) -> Result<SyncStatus> {
            Server::status(self.sync()?).await
        }

        async fn create_account(&self, address: &str, device_name: &str) -> Result<SpaceInfo> {
            Server::create_account(self.sync()?, address, device_name).await
        }

        async fn apple_transaction(&self, jws: &str) -> Result<Entitlement> {
            Server::apple_transaction(self.sync()?, jws).await
        }

        async fn apple_claim(
            &self,
            address: &str,
            jws: &str,
            device_name: &str,
            new_account: bool,
        ) -> Result<SpaceInfo> {
            Server::apple_claim(self.sync()?, address, jws, device_name, new_account).await
        }

        async fn entitlement(&self) -> Result<Entitlement> {
            Server::entitlement(self.sync()?).await
        }
    }

    pub fn start(app: &tauri::AppHandle) {
        let bridge = Arc::new(AppleStore);
        app.manage(LicenceState {
            bridge: Arc::clone(&bridge),
        });
        let emitter = app.clone();
        bridge.listen(super::sink(
            Arc::new(Managed(app.clone())),
            Arc::clone(&bridge),
            move |changed: Changed| {
                if let Changed::Failed { code, message } = &changed {
                    eprintln!("webboard: a StoreKit update was not settled: {code}: {message}");
                }
                if let Err(e) = emitter.emit(CHANGED, &changed) {
                    eprintln!("webboard: {CHANGED} could not reach the webview: {e}");
                }
            },
        ));
    }

    #[tauri::command]
    pub async fn licence_products(licence: State<'_, LicenceState>) -> Result<Products> {
        super::products(&*licence.bridge).await
    }

    #[tauri::command]
    pub async fn licence_purchase(
        window: tauri::WebviewWindow,
        sync: State<'_, Started<SyncState>>,
        licence: State<'_, LicenceState>,
        product_id: String,
        server: String,
        device_name: String,
    ) -> Result<Purchased> {
        super::purchase(
            sync.get()?,
            Arc::clone(&licence.bridge),
            &product_id,
            &server,
            &device_name,
            |bridge, id, token| on_main(&window, move |ui| bridge.purchase(&id, Some(&token), ui)),
        )
        .await
    }

    #[tauri::command]
    pub async fn licence_restore(
        sync: State<'_, Started<SyncState>>,
        licence: State<'_, LicenceState>,
        server: String,
        device_name: String,
        new_account: bool,
    ) -> Result<Restore> {
        super::restore(
            sync.get()?,
            &*licence.bridge,
            &server,
            &device_name,
            new_account,
        )
        .await
    }

    #[tauri::command]
    pub async fn licence_manage(
        window: tauri::WebviewWindow,
        licence: State<'_, LicenceState>,
    ) -> Result<()> {
        let bridge = Arc::clone(&licence.bridge);
        let pending = on_main(&window, move |ui| bridge.manage(ui)).await?;
        super::wait(pending).await
    }

    #[tauri::command]
    pub async fn licence_status(
        sync: State<'_, Started<SyncState>>,
        licence: State<'_, LicenceState>,
    ) -> Result<Status> {
        super::status(sync.get()?, &*licence.bridge).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::{BTreeMap, VecDeque};
    use std::ptr::NonNull;
    use std::sync::Mutex;
    use suite_store::{Statuses, Ui};

    type Log = Arc<Mutex<Vec<String>>>;

    const LINK: &str = "6f1c2b3a-0d4e-4f5a-9b8c-7d6e5f4a3b2c";
    const MONTH: &str = "org.rokass.webboard.sync.month";
    const YEAR: &str = "org.rokass.webboard.suite.year";

    fn note(log: &Log, line: String) {
        log.lock().expect("log").push(line);
    }

    fn lines(log: &Log) -> Vec<String> {
        log.lock().expect("log").clone()
    }

    fn signed(id: u64, product: &str) -> Signed {
        Signed {
            jws: format!("h.tx{id}.s"),
            transaction_id: id,
            product_id: product.to_string(),
        }
    }

    fn entitlement(devices: u32) -> Entitlement {
        Entitlement {
            products: BTreeMap::new(),
            sources: vec![],
            devices,
            device_limit: 10,
            erase_at: None,
        }
    }

    fn account() -> SpaceInfo {
        SpaceInfo {
            server: "https://webboard.rokass.org".into(),
            space_id: "acc00000001".into(),
            device_id: "devA0000000".into(),
            device_name: "Mac".into(),
            account: Some("acc00000001".into()),
            link_id: Some(LINK.into()),
            sync_off: true,
        }
    }

    fn first() -> SpaceInfo {
        SpaceInfo {
            account: None,
            link_id: None,
            space_id: "sp000000000".into(),
            sync_off: false,
            ..account()
        }
    }

    fn joined(space: SpaceInfo) -> SyncStatus {
        SyncStatus {
            space: Some(space),
            revoked: false,
        }
    }

    fn alone() -> SyncStatus {
        SyncStatus {
            space: None,
            revoked: false,
        }
    }

    fn refusal(code: &str, message: &str) -> CommandError {
        CommandError::new(code, message)
    }

    fn store_refusal(code: &str) -> StoreError {
        StoreError::store(code, format!("{code} from StoreKit"))
    }

    fn ui() -> Ui {
        unsafe { Ui::new(NonNull::dangling()) }
    }

    struct Desk {
        log: Log,
        status: Mutex<Result<SyncStatus>>,
        created: Mutex<Option<Result<SpaceInfo>>>,
        claims: Mutex<VecDeque<Result<SpaceInfo>>>,
        posts: Mutex<VecDeque<Result<Entitlement>>>,
        read: Mutex<Option<Result<Entitlement>>>,
    }

    impl Desk {
        fn new(log: &Log, status: SyncStatus) -> Self {
            Self {
                log: Arc::clone(log),
                status: Mutex::new(Ok(status)),
                created: Mutex::new(None),
                claims: Mutex::new(VecDeque::new()),
                posts: Mutex::new(VecDeque::new()),
                read: Mutex::new(None),
            }
        }

        fn posts(self, answers: Vec<Result<Entitlement>>) -> Self {
            *self.posts.lock().expect("posts") = answers.into();
            self
        }

        fn creates(self, answer: Result<SpaceInfo>) -> Self {
            *self.created.lock().expect("created") = Some(answer);
            self
        }

        fn claims(self, answer: Result<SpaceInfo>) -> Self {
            self.claims.lock().expect("claims").push_back(answer);
            self
        }

        fn reads(self, answer: Result<Entitlement>) -> Self {
            *self.read.lock().expect("read") = Some(answer);
            self
        }
    }

    impl Server for Desk {
        async fn status(&self) -> Result<SyncStatus> {
            note(&self.log, "status".into());
            self.status.lock().expect("status").clone()
        }

        async fn create_account(&self, address: &str, device_name: &str) -> Result<SpaceInfo> {
            note(&self.log, format!("create {address} {device_name}"));
            self.created
                .lock()
                .expect("created")
                .take()
                .expect("the test set no account answer")
        }

        async fn apple_transaction(&self, jws: &str) -> Result<Entitlement> {
            note(&self.log, format!("post {jws}"));
            self.posts
                .lock()
                .expect("posts")
                .pop_front()
                .expect("the test set no post answer")
        }

        async fn apple_claim(
            &self,
            address: &str,
            jws: &str,
            device_name: &str,
            new_account: bool,
        ) -> Result<SpaceInfo> {
            let choice = if new_account { " new" } else { "" };
            note(
                &self.log,
                format!("claim {address} {jws} {device_name}{choice}"),
            );
            self.claims
                .lock()
                .expect("claims")
                .pop_front()
                .expect("the test set no claim answer")
        }

        async fn entitlement(&self) -> Result<Entitlement> {
            note(&self.log, "entitlement".into());
            self.read
                .lock()
                .expect("read")
                .take()
                .expect("the test set no entitlement answer")
        }
    }

    type Answer<T> = Mutex<Option<std::result::Result<T, StoreError>>>;

    struct Fake {
        log: Log,
        products: Answer<Vec<StoreProduct>>,
        bought: Answer<Purchase>,
        entitled: Answer<Entitled>,
        restored: Answer<Restored>,
        managed: Answer<()>,
        finish_fails: Mutex<bool>,
        sink: Mutex<Option<Sink>>,
    }

    impl Fake {
        fn new(log: &Log) -> Self {
            Self {
                log: Arc::clone(log),
                products: Mutex::new(None),
                bought: Mutex::new(None),
                entitled: Mutex::new(None),
                restored: Mutex::new(None),
                managed: Mutex::new(None),
                finish_fails: Mutex::new(false),
                sink: Mutex::new(None),
            }
        }

        fn buys(self, answer: std::result::Result<Purchase, StoreError>) -> Self {
            *self.bought.lock().expect("bought") = Some(answer);
            self
        }

        fn holds(self, answer: std::result::Result<Entitled, StoreError>) -> Self {
            *self.entitled.lock().expect("entitled") = Some(answer);
            self
        }

        fn restores(self, answer: std::result::Result<Restored, StoreError>) -> Self {
            *self.restored.lock().expect("restored") = Some(answer);
            self
        }

        fn offers(self, answer: std::result::Result<Vec<StoreProduct>, StoreError>) -> Self {
            *self.products.lock().expect("products") = Some(answer);
            self
        }
    }

    fn take<T: Send + 'static>(answer: &Answer<T>, what: &str) -> Pending<T> {
        Pending::ready(
            answer
                .lock()
                .expect("answer")
                .take()
                .unwrap_or_else(|| panic!("the test set no {what} answer")),
        )
    }

    impl StoreBridge for Fake {
        fn products(&self, ids: &[&str]) -> Pending<Vec<StoreProduct>> {
            note(&self.log, format!("products {}", ids.join(",")));
            take(&self.products, "products")
        }

        fn purchase(&self, id: &str, account_token: Option<&str>, _ui: Ui) -> Pending<Purchase> {
            let account_token = account_token.expect("WebBoard always names an account");
            note(&self.log, format!("purchase {id} {account_token}"));
            take(&self.bought, "purchase")
        }

        fn entitlements(&self) -> Pending<Entitled> {
            note(&self.log, "entitlements".into());
            take(&self.entitled, "entitlements")
        }

        fn status(&self, _ids: &[&str]) -> Pending<Statuses> {
            panic!("WebBoard does not ask for the subscription state")
        }

        fn restore(&self) -> Pending<Restored> {
            note(&self.log, "restore".into());
            take(&self.restored, "restore")
        }

        fn finish(&self, transaction_id: u64) -> Pending<bool> {
            note(&self.log, format!("finish {transaction_id}"));
            if *self.finish_fails.lock().expect("finish") {
                return Pending::ready(Err(store_refusal("licence.unverified")));
            }
            Pending::ready(Ok(true))
        }

        fn manage(&self, _ui: Ui) -> Pending<()> {
            note(&self.log, "manage".into());
            take(&self.managed, "manage")
        }

        fn listen(&self, sink: Sink) {
            note(&self.log, "listen".into());
            *self.sink.lock().expect("sink") = Some(sink);
        }
    }

    fn run<T>(f: impl Future<Output = T>) -> T {
        tauri::async_runtime::block_on(f)
    }

    fn buy(desk: &Desk, fake: Fake, product: &str) -> Result<Purchased> {
        run(purchase(
            desk,
            Arc::new(fake),
            product,
            "https://webboard.rokass.org",
            "Mac",
            |bridge: Arc<Fake>, id: String, token: String| async move {
                Ok(bridge.purchase(&id, Some(&token), ui()))
            },
        ))
    }

    #[test]
    fn a_purchase_with_an_account_names_its_link_id_posts_then_finishes() {
        let log = Log::default();
        let desk = Desk::new(&log, joined(account())).posts(vec![Ok(entitlement(1))]);
        let fake = Fake::new(&log).buys(Ok(Purchase::Purchased {
            transaction: signed(7, MONTH),
        }));
        assert_eq!(
            buy(&desk, fake, MONTH),
            Ok(Purchased {
                outcome: Outcome::Purchased,
                entitlement: Some(entitlement(1)),
                created: None,
            })
        );
        assert_eq!(
            lines(&log),
            [
                "status".to_string(),
                format!("purchase {MONTH} {LINK}"),
                "post h.tx7.s".into(),
                "finish 7".into(),
            ]
        );
    }

    #[test]
    fn a_purchase_without_an_account_creates_one_first() {
        let log = Log::default();
        let desk = Desk::new(&log, alone())
            .creates(Ok(account()))
            .posts(vec![Ok(entitlement(1))]);
        let fake = Fake::new(&log).buys(Ok(Purchase::Purchased {
            transaction: signed(8, YEAR),
        }));
        let got = buy(&desk, fake, YEAR).expect("purchased");
        assert_eq!(got.created, Some(account()));
        assert_eq!(
            lines(&log),
            [
                "status".to_string(),
                "create https://webboard.rokass.org Mac".into(),
                format!("purchase {YEAR} {LINK}"),
                "post h.tx8.s".into(),
                "finish 8".into(),
            ]
        );
    }

    #[test]
    fn a_revoked_device_gets_a_new_account() {
        let log = Log::default();
        let desk = Desk::new(
            &log,
            SyncStatus {
                space: Some(account()),
                revoked: true,
            },
        )
        .creates(Ok(account()));
        let fake = Fake::new(&log).buys(Ok(Purchase::Cancelled));
        assert_eq!(
            buy(&desk, fake, MONTH).map(|p| p.outcome),
            Ok(Outcome::Cancelled)
        );
        assert!(lines(&log).contains(&"create https://webboard.rokass.org Mac".to_string()));
    }

    #[test]
    fn pending_and_cancelled_post_and_finish_nothing() {
        for (answer, outcome) in [
            (Purchase::Pending, Outcome::Pending),
            (Purchase::Cancelled, Outcome::Cancelled),
        ] {
            let log = Log::default();
            let desk = Desk::new(&log, joined(account()));
            let fake = Fake::new(&log).buys(Ok(answer));
            assert_eq!(
                buy(&desk, fake, MONTH),
                Ok(Purchased {
                    outcome,
                    entitlement: None,
                    created: None,
                })
            );
            assert_eq!(
                lines(&log),
                ["status".to_string(), format!("purchase {MONTH} {LINK}")]
            );
        }
    }

    #[test]
    fn a_failed_post_leaves_the_transaction_unfinished() {
        let cases = [
            (
                refusal("sync.http", "Could not reach webboard.rokass.org: refused."),
                refusal(
                    "licence.server_unreachable",
                    "The purchase stays unfinished and comes back at the next start: Could not reach webboard.rokass.org: refused.",
                ),
            ),
            (
                refusal("sync.held_elsewhere", "Another account holds this purchase."),
                refusal("licence.held_elsewhere", "Another account holds this purchase."),
            ),
            (
                refusal("sync.server_error", "Server answered 500 internal: Try again later."),
                refusal(
                    "licence.server_error",
                    "The purchase stays unfinished and comes back at the next start: Server answered 500 internal: Try again later.",
                ),
            ),
            (
                refusal("sync.stale_proof", "An earlier period."),
                refusal("licence.stale_proof", "An earlier period."),
            ),
            (
                refusal("sync.device_removed", "Removed."),
                refusal("licence.device_removed", "Removed."),
            ),
            (
                refusal("sync.link_needed", "In use."),
                refusal("licence.link_needed", "In use."),
            ),
            (
                refusal("sync.link_choice", "Named."),
                refusal("licence.link_choice", "Named."),
            ),
            (
                refusal("sync.bad_proof", "The App Store does not confirm this purchase."),
                refusal("sync.bad_proof", "The App Store does not confirm this purchase."),
            ),
            (
                refusal("sync.apple_not_configured", "No key."),
                refusal("sync.apple_not_configured", "No key."),
            ),
            (
                refusal("sync.apple_key_refused", "Key refused."),
                refusal("sync.apple_key_refused", "Key refused."),
            ),
        ];
        for (answer, expected) in cases {
            let log = Log::default();
            let desk = Desk::new(&log, joined(account())).posts(vec![Err(answer)]);
            let fake = Fake::new(&log).buys(Ok(Purchase::Purchased {
                transaction: signed(9, MONTH),
            }));
            assert_eq!(buy(&desk, fake, MONTH), Err(expected));
            assert!(
                !lines(&log).iter().any(|l| l.starts_with("finish")),
                "{:?}",
                lines(&log)
            );
        }
    }

    #[test]
    fn every_storekit_error_code_reaches_the_webview_unchanged() {
        for code in [
            "licence.not_allowed",
            "licence.network",
            "licence.unavailable",
            "licence.unverified",
            "licence.system",
        ] {
            let log = Log::default();
            let desk = Desk::new(&log, joined(account()));
            let fake = Fake::new(&log).buys(Err(store_refusal(code)));
            assert_eq!(
                buy(&desk, fake, MONTH),
                Err(refusal(code, &format!("{code} from StoreKit")))
            );
            assert!(!lines(&log).iter().any(|l| l.starts_with("post")));
        }
    }

    #[test]
    fn a_bridge_fault_that_is_not_storekits_is_licence_system() {
        let log = Log::default();
        let desk = Desk::new(&log, joined(account()));
        let fake = Fake::new(&log).buys(Err(StoreError::Closed));
        assert_eq!(
            buy(&desk, fake, MONTH),
            Err(refusal(
                "licence.system",
                "the store bridge closed without an answer"
            ))
        );
    }

    #[test]
    fn a_product_this_app_does_not_sell_and_the_first_space_are_refused_before_storekit() {
        let log = Log::default();
        let desk = Desk::new(&log, joined(account()));
        let e = buy(&desk, Fake::new(&log), "org.rokass.webhub.plus.month").expect_err("refused");
        assert_eq!(e.code, "licence.unavailable");
        assert!(lines(&log).is_empty(), "{:?}", lines(&log));
        let log = Log::default();
        let desk = Desk::new(&log, joined(first()));
        assert_eq!(
            buy(&desk, Fake::new(&log), MONTH),
            Err(refusal("licence.first_space", FIRST_SPACE))
        );
        assert_eq!(lines(&log), ["status"]);
    }

    #[test]
    fn an_account_without_a_link_id_cannot_purchase() {
        let log = Log::default();
        let desk = Desk::new(
            &log,
            joined(SpaceInfo {
                link_id: None,
                ..account()
            }),
        );
        let e = buy(&desk, Fake::new(&log), MONTH).expect_err("no link id");
        assert_eq!(e.code, "licence.system");
        assert_eq!(lines(&log), ["status"]);
    }

    #[test]
    fn a_failed_finish_is_reported_after_the_server_accepted() {
        let log = Log::default();
        let desk = Desk::new(&log, joined(account())).posts(vec![Ok(entitlement(1))]);
        let fake = Fake::new(&log).buys(Ok(Purchase::Purchased {
            transaction: signed(7, MONTH),
        }));
        *fake.finish_fails.lock().expect("finish") = true;
        assert_eq!(
            buy(&desk, fake, MONTH),
            Err(refusal(
                "licence.unverified",
                "licence.unverified from StoreKit"
            ))
        );
    }

    fn restoring(desk: &Desk, fake: &Fake) -> Result<Restore> {
        run(restore(
            desk,
            fake,
            "https://webboard.rokass.org",
            "Mac",
            false,
        ))
    }

    #[test]
    fn a_restore_into_a_new_account_carries_the_choice_to_the_server() {
        let log = Log::default();
        let desk = Desk::new(&log, alone())
            .claims(Ok(account()))
            .reads(Ok(entitlement(1)));
        let fake = Fake::new(&log).restores(Ok(Restored::Synced {
            entitled: holding(&[1]),
        }));
        let got = run(restore(
            &desk,
            &fake,
            "https://webboard.rokass.org",
            "Mac",
            true,
        ));
        assert_eq!(got.map(|r| r.joined), Ok(Some(account())));
        assert_eq!(
            lines(&log)[2],
            "claim https://webboard.rokass.org h.tx1.s Mac new"
        );
    }

    #[test]
    fn a_restore_without_an_account_claims_the_first_and_posts_the_rest() {
        let log = Log::default();
        let desk = Desk::new(&log, alone())
            .claims(Ok(account()))
            .posts(vec![Ok(entitlement(2))]);
        let fake = Fake::new(&log).restores(Ok(Restored::Synced {
            entitled: Entitled {
                transactions: vec![signed(1, MONTH), signed(2, YEAR)],
                unverified: 1,
            },
        }));
        assert_eq!(
            restoring(&desk, &fake),
            Ok(Restore {
                outcome: Outcome::Restored,
                entitlement: Some(entitlement(2)),
                joined: Some(account()),
                unverified: 1,
                failed: vec![],
            })
        );
        assert_eq!(
            lines(&log),
            [
                "restore",
                "status",
                "claim https://webboard.rokass.org h.tx1.s Mac",
                "finish 1",
                "post h.tx2.s",
                "finish 2"
            ]
        );
    }

    #[test]
    fn a_claim_of_one_transaction_reads_the_entitlement() {
        let log = Log::default();
        let desk = Desk::new(&log, alone())
            .claims(Ok(account()))
            .reads(Ok(entitlement(3)));
        let fake = Fake::new(&log).restores(Ok(Restored::Synced {
            entitled: Entitled {
                transactions: vec![signed(1, MONTH)],
                unverified: 0,
            },
        }));
        assert_eq!(
            restoring(&desk, &fake).map(|r| r.entitlement),
            Ok(Some(entitlement(3)))
        );
    }

    #[test]
    fn a_failed_claim_finishes_nothing() {
        let log = Log::default();
        let desk = Desk::new(&log, alone()).claims(Err(refusal("sync.http", "Down.")));
        let fake = Fake::new(&log).restores(Ok(Restored::Synced {
            entitled: Entitled {
                transactions: vec![signed(1, MONTH)],
                unverified: 0,
            },
        }));
        assert_eq!(
            restoring(&desk, &fake).map(|r| (r.outcome, codes(&r.failed))),
            Ok((
                Outcome::Failed,
                vec!["licence.server_unreachable".to_string()]
            ))
        );
        assert!(!lines(&log).iter().any(|l| l.starts_with("finish")));
    }

    fn codes(failed: &[Unsettled]) -> Vec<String> {
        failed.iter().map(|f| f.code.clone()).collect()
    }

    fn holding(ids: &[u64]) -> Entitled {
        Entitled {
            transactions: ids.iter().map(|id| signed(*id, MONTH)).collect(),
            unverified: 0,
        }
    }

    #[test]
    fn a_refused_first_claim_does_not_hide_the_next_purchase() {
        let log = Log::default();
        let desk = Desk::new(&log, alone())
            .claims(Err(refusal("sync.stale_proof", "Old.")))
            .claims(Ok(account()))
            .posts(vec![
                Err(refusal("sync.held_elsewhere", "Held.")),
                Ok(entitlement(2)),
            ]);
        let fake = Fake::new(&log).restores(Ok(Restored::Synced {
            entitled: holding(&[1, 2, 3]),
        }));
        assert_eq!(
            restoring(&desk, &fake),
            Ok(Restore {
                outcome: Outcome::Restored,
                entitlement: Some(entitlement(2)),
                joined: Some(account()),
                unverified: 0,
                failed: vec![refusal("licence.held_elsewhere", "Held.").into()],
            })
        );
        assert_eq!(
            lines(&log)[2..],
            [
                "claim https://webboard.rokass.org h.tx1.s Mac",
                "claim https://webboard.rokass.org h.tx2.s Mac",
                "finish 2",
                "post h.tx1.s",
                "post h.tx3.s",
                "finish 3"
            ]
        );
    }

    #[test]
    fn a_restore_names_every_failure_when_no_purchase_could_be_applied() {
        let log = Log::default();
        let desk = Desk::new(&log, alone())
            .claims(Err(refusal("sync.device_removed", "Removed.")))
            .claims(Err(refusal("sync.link_needed", "In use.")));
        let fake = Fake::new(&log).restores(Ok(Restored::Synced {
            entitled: holding(&[1, 2]),
        }));
        assert_eq!(
            restoring(&desk, &fake).map(|r| (r.outcome, r.entitlement, codes(&r.failed))),
            Ok((
                Outcome::Failed,
                None,
                vec![
                    "licence.device_removed".to_string(),
                    "licence.link_needed".into()
                ]
            ))
        );
    }

    #[test]
    fn only_a_definite_refusal_of_a_claim_goes_on_to_the_next_purchase() {
        let cases = [
            ("sync.bad_proof", "sync.bad_proof", true),
            ("sync.device_limit", "sync.device_limit", true),
            ("sync.gone", "sync.gone", true),
            ("sync.stale_proof", "licence.stale_proof", true),
            ("sync.device_removed", "licence.device_removed", true),
            ("sync.link_needed", "licence.link_needed", true),
            ("sync.link_choice", "licence.link_choice", true),
            ("sync.http", "licence.server_unreachable", false),
            ("sync.server_error", "licence.server_error", false),
            ("sync.rate_limited", "sync.rate_limited", false),
            (
                "sync.apple_not_configured",
                "sync.apple_not_configured",
                false,
            ),
            ("sync.apple_key_refused", "sync.apple_key_refused", false),
            ("sync.refused", "sync.refused", false),
            ("sync.forbidden", "sync.forbidden", false),
            ("sync.io", "sync.io", false),
        ];
        for (answer, code, goes_on) in cases {
            let log = Log::default();
            let desk = Desk::new(&log, alone())
                .claims(Err(refusal(answer, "First.")))
                .claims(Err(refusal("sync.bad_proof", "Second.")));
            let fake = Fake::new(&log).restores(Ok(Restored::Synced {
                entitled: holding(&[1, 2]),
            }));
            let mut expected = vec![code.to_string()];
            if goes_on {
                expected.push("sync.bad_proof".into());
            }
            assert_eq!(
                restoring(&desk, &fake).map(|r| (r.outcome, codes(&r.failed))),
                Ok((Outcome::Failed, expected)),
                "{answer}"
            );
            let asked = lines(&log)
                .iter()
                .filter(|l| l.starts_with("claim"))
                .count();
            assert_eq!(asked, if goes_on { 2 } else { 1 }, "{answer}");
        }
    }

    #[test]
    fn a_failing_transaction_does_not_hide_the_others_with_an_account() {
        let log = Log::default();
        let answers = || {
            vec![
                Err(refusal("sync.bad_proof", "No.")),
                Ok(entitlement(1)),
                Err(refusal("sync.server_error", "Down.")),
            ]
        };
        let expected = vec!["sync.bad_proof".to_string(), "licence.server_error".into()];
        let desk = Desk::new(&log, joined(account())).posts(answers());
        let fake = Fake::new(&log)
            .restores(Ok(Restored::Synced {
                entitled: holding(&[1, 2, 3]),
            }))
            .holds(Ok(holding(&[1, 2, 3])));
        assert_eq!(
            restoring(&desk, &fake).map(|r| (r.outcome, r.entitlement, codes(&r.failed))),
            Ok((Outcome::Restored, Some(entitlement(1)), expected.clone()))
        );
        let desk = desk.posts(answers());
        assert_eq!(
            run(status(&desk, &fake)).map(|s| (s.entitlement, codes(&s.failed))),
            Ok((Some(entitlement(1)), expected))
        );
        let finished: Vec<String> = lines(&log)
            .into_iter()
            .filter(|l| l.starts_with("finish"))
            .collect();
        assert_eq!(finished, ["finish 2", "finish 2"]);
    }

    #[test]
    fn a_joined_device_stays_joined_when_the_rest_of_the_restore_fails() {
        let log = Log::default();
        let desk = Desk::new(&log, alone())
            .claims(Ok(account()))
            .reads(Err(refusal("sync.http", "Down.")));
        let fake = Fake::new(&log).restores(Ok(Restored::Synced {
            entitled: holding(&[1]),
        }));
        *fake.finish_fails.lock().expect("finish") = true;
        assert_eq!(
            restoring(&desk, &fake).map(|r| (r.outcome, r.joined, codes(&r.failed))),
            Ok((
                Outcome::Restored,
                Some(account()),
                vec!["licence.unverified".to_string(), "sync.http".into()]
            ))
        );
    }

    #[test]
    fn a_restore_with_an_account_posts_every_transaction() {
        let log = Log::default();
        let desk =
            Desk::new(&log, joined(account())).posts(vec![Ok(entitlement(1)), Ok(entitlement(2))]);
        let fake = Fake::new(&log).restores(Ok(Restored::Synced {
            entitled: Entitled {
                transactions: vec![signed(1, MONTH), signed(2, YEAR)],
                unverified: 0,
            },
        }));
        assert_eq!(
            restoring(&desk, &fake),
            Ok(Restore {
                outcome: Outcome::Restored,
                entitlement: Some(entitlement(2)),
                joined: None,
                unverified: 0,
                failed: vec![],
            })
        );
        assert_eq!(
            lines(&log),
            [
                "restore",
                "status",
                "post h.tx1.s",
                "finish 1",
                "post h.tx2.s",
                "finish 2"
            ]
        );
    }

    #[test]
    fn a_restore_that_finds_nothing_or_is_cancelled_asks_no_server() {
        for (answer, outcome, unverified) in [
            (
                Restored::Synced {
                    entitled: Entitled {
                        transactions: vec![],
                        unverified: 2,
                    },
                },
                Outcome::Nothing,
                2,
            ),
            (Restored::Cancelled, Outcome::Cancelled, 0),
        ] {
            let log = Log::default();
            let desk = Desk::new(&log, alone());
            let fake = Fake::new(&log).restores(Ok(answer));
            assert_eq!(
                restoring(&desk, &fake),
                Ok(Restore {
                    outcome,
                    entitlement: None,
                    joined: None,
                    unverified,
                    failed: vec![],
                })
            );
            assert_eq!(lines(&log), ["restore"]);
        }
    }

    #[test]
    fn a_restore_on_the_first_space_or_a_storekit_failure_is_an_error() {
        let log = Log::default();
        let desk = Desk::new(&log, joined(first()));
        let fake = Fake::new(&log).restores(Ok(Restored::Synced {
            entitled: Entitled {
                transactions: vec![signed(1, MONTH)],
                unverified: 0,
            },
        }));
        assert_eq!(
            restoring(&desk, &fake),
            Err(refusal("licence.first_space", FIRST_SPACE))
        );
        let log = Log::default();
        let desk = Desk::new(&log, alone());
        let fake = Fake::new(&log).restores(Err(store_refusal("licence.network")));
        assert_eq!(
            restoring(&desk, &fake),
            Err(refusal("licence.network", "licence.network from StoreKit"))
        );
    }

    #[test]
    fn the_status_posts_what_an_account_holds_and_offers_a_claim_otherwise() {
        let log = Log::default();
        let desk = Desk::new(&log, joined(account())).posts(vec![Ok(entitlement(4))]);
        let fake = Fake::new(&log).holds(Ok(Entitled {
            transactions: vec![signed(5, MONTH)],
            unverified: 0,
        }));
        assert_eq!(
            run(status(&desk, &fake)),
            Ok(Status {
                products: vec![MONTH.into()],
                unverified: 0,
                entitlement: Some(entitlement(4)),
                claimable: false,
                failed: vec![],
            })
        );
        assert_eq!(
            lines(&log),
            ["entitlements", "status", "post h.tx5.s", "finish 5"]
        );

        let log = Log::default();
        let desk = Desk::new(&log, alone());
        let fake = Fake::new(&log).holds(Ok(Entitled {
            transactions: vec![signed(5, MONTH)],
            unverified: 1,
        }));
        assert_eq!(
            run(status(&desk, &fake)),
            Ok(Status {
                products: vec![MONTH.into()],
                unverified: 1,
                entitlement: None,
                claimable: true,
                failed: vec![],
            })
        );

        let log = Log::default();
        let desk = Desk::new(&log, joined(account())).reads(Ok(entitlement(6)));
        let fake = Fake::new(&log).holds(Ok(Entitled::default()));
        assert_eq!(
            run(status(&desk, &fake)).map(|s| (s.entitlement, s.claimable)),
            Ok((Some(entitlement(6)), false))
        );
    }

    #[test]
    fn the_status_carries_a_held_elsewhere_refusal() {
        let log = Log::default();
        let desk = Desk::new(&log, joined(account()))
            .posts(vec![Err(refusal("sync.held_elsewhere", "Held."))])
            .reads(Ok(entitlement(1)));
        let fake = Fake::new(&log).holds(Ok(Entitled {
            transactions: vec![signed(5, MONTH)],
            unverified: 0,
        }));
        assert_eq!(
            run(status(&desk, &fake)).map(|s| (s.entitlement, s.failed)),
            Ok((
                Some(entitlement(1)),
                vec![refusal("licence.held_elsewhere", "Held.").into()]
            ))
        );
        assert!(!lines(&log).iter().any(|l| l.starts_with("finish")));
    }

    fn product(id: &str) -> StoreProduct {
        StoreProduct {
            id: id.into(),
            name: id.into(),
            display_price: "CHF 2.00".into(),
            period: None,
        }
    }

    #[test]
    fn the_products_come_in_catalogue_order_and_name_what_is_missing() {
        let log = Log::default();
        let fake = Fake::new(&log).offers(Ok(vec![product(YEAR), product(MONTH)]));
        assert_eq!(
            run(products(&fake)),
            Ok(Products {
                products: vec![product(MONTH), product(YEAR)],
                missing: vec![
                    "org.rokass.webboard.sync.year".into(),
                    "org.rokass.webboard.suite.month".into()
                ],
            })
        );
        assert_eq!(lines(&log), [format!("products {}", PRODUCTS.join(","))]);
    }

    #[test]
    fn no_products_or_a_stranger_is_an_error() {
        let log = Log::default();
        let fake = Fake::new(&log).offers(Ok(vec![]));
        assert_eq!(
            run(products(&fake)).map_err(|e| e.code),
            Err("licence.unavailable".to_string())
        );
        let fake = Fake::new(&log).offers(Ok(vec![product("org.example.other")]));
        assert_eq!(
            run(products(&fake)).map_err(|e| e.code),
            Err("licence.system".to_string())
        );
        let fake = Fake::new(&log).offers(Err(store_refusal("licence.network")));
        assert_eq!(
            run(products(&fake)).map_err(|e| e.code),
            Err("licence.network".to_string())
        );
    }

    #[test]
    fn an_update_with_an_account_is_posted_then_finished_and_carries_no_jws() {
        let log = Log::default();
        let desk = Desk::new(&log, joined(account())).posts(vec![Ok(entitlement(1))]);
        let fake = Fake::new(&log);
        let changed = run(update(&desk, &fake, Ok(signed(3, MONTH))));
        assert_eq!(
            changed,
            Changed::Posted {
                entitlement: entitlement(1)
            }
        );
        assert_eq!(lines(&log), ["status", "post h.tx3.s", "finish 3"]);
        let shown = serde_json::to_string(&changed).expect("json");
        assert!(!shown.contains("h.tx3.s"), "{shown}");
        assert!(shown.starts_with(r#"{"kind":"posted","#), "{shown}");
    }

    #[test]
    fn an_update_that_cannot_be_posted_stays_unfinished() {
        let log = Log::default();
        let desk =
            Desk::new(&log, joined(account())).posts(vec![Err(refusal("sync.http", "Down."))]);
        let fake = Fake::new(&log);
        assert_eq!(
            run(update(&desk, &fake, Ok(signed(3, MONTH)))),
            Changed::Failed {
                code: "licence.server_unreachable".into(),
                message: "The purchase stays unfinished and comes back at the next start: Down."
                    .into()
            }
        );
        assert_eq!(lines(&log), ["status", "post h.tx3.s"]);
    }

    #[test]
    fn an_update_without_an_account_or_an_unverified_one_is_named() {
        let log = Log::default();
        let desk = Desk::new(&log, alone());
        let fake = Fake::new(&log);
        let changed = run(update(&desk, &fake, Ok(signed(3, MONTH))));
        assert_eq!(
            changed,
            Changed::Unclaimed {
                product_id: MONTH.into()
            }
        );
        assert_eq!(
            serde_json::to_value(&changed).expect("json"),
            serde_json::json!({ "kind": "unclaimed", "productId": MONTH })
        );
        assert_eq!(lines(&log), ["status"]);
        assert_eq!(
            run(update(
                &desk,
                &fake,
                Err(store_refusal("licence.unverified"))
            )),
            Changed::Failed {
                code: "licence.unverified".into(),
                message: "licence.unverified from StoreKit".into()
            }
        );
    }

    #[test]
    fn the_listener_posts_each_update_and_emits_it() {
        let log = Log::default();
        let desk = Arc::new(Desk::new(&log, joined(account())).posts(vec![Ok(entitlement(1))]));
        let fake = Arc::new(Fake::new(&log));
        let (sender, received) = std::sync::mpsc::channel();
        let sender = Mutex::new(sender);
        fake.listen(sink(Arc::clone(&desk), Arc::clone(&fake), move |changed| {
            sender
                .lock()
                .expect("sender")
                .send(changed)
                .expect("the test waits for the emit");
        }));
        let deliver = fake.sink.lock().expect("sink").take().expect("listening");
        deliver(Ok(signed(11, YEAR)));
        assert_eq!(
            received
                .recv_timeout(std::time::Duration::from_secs(5))
                .expect("an emit"),
            Changed::Posted {
                entitlement: entitlement(1)
            }
        );
        assert_eq!(
            lines(&log),
            ["listen", "status", "post h.tx11.s", "finish 11"]
        );
    }

    #[test]
    fn the_answers_serialise_as_the_webview_reads_them() {
        assert_eq!(
            serde_json::to_value(Purchased {
                outcome: Outcome::Pending,
                entitlement: None,
                created: None,
            })
            .expect("json"),
            serde_json::json!({ "outcome": "pending", "entitlement": null, "created": null })
        );
        assert_eq!(
            serde_json::to_value(Restore {
                outcome: Outcome::Nothing,
                entitlement: None,
                joined: None,
                unverified: 2,
                failed: vec![refusal("licence.link_needed", "In use.").into()],
            })
            .expect("json"),
            serde_json::json!({
                "outcome": "nothing",
                "entitlement": null,
                "joined": null,
                "unverified": 2,
                "failed": [{ "code": "licence.link_needed", "message": "In use." }]
            })
        );
        assert_eq!(
            serde_json::to_value(Status {
                products: vec![],
                unverified: 0,
                entitlement: None,
                claimable: true,
                failed: vec![],
            })
            .expect("json"),
            serde_json::json!({ "products": [], "unverified": 0, "entitlement": null, "claimable": true, "failed": [] })
        );
    }
}
