use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use std::ffi::{c_void, NulError};
use std::fmt;
use std::ptr::NonNull;
use std::str::Utf8Error;

#[derive(Debug)]
pub enum Error {
    Argument(NulError),
    Closed,
    Text(Utf8Error),
    Json(serde_json::Error),
    Store { code: String, detail: String },
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::Argument(e) => {
                write!(f, "an argument for the store bridge holds a NUL byte: {e}")
            }
            Error::Closed => write!(f, "the store bridge closed without an answer"),
            Error::Text(e) => write!(
                f,
                "the store bridge answered with text that is not UTF-8: {e}"
            ),
            Error::Json(e) => write!(
                f,
                "the store bridge answered with JSON this app cannot read: {e}"
            ),
            Error::Store { code, detail } => write!(f, "{code}: {detail}"),
        }
    }
}

impl std::error::Error for Error {}

impl Error {
    pub fn store(code: impl Into<String>, detail: impl Into<String>) -> Self {
        Error::Store {
            code: code.into(),
            detail: detail.into(),
        }
    }
}

#[derive(Deserialize)]
struct Failure {
    code: String,
    detail: String,
}

#[derive(Deserialize)]
enum Reply<T> {
    #[serde(rename = "ok")]
    Ok(T),
    #[serde(rename = "err")]
    Err(Failure),
}

pub fn decode<T: DeserializeOwned>(json: &str) -> Result<T, Error> {
    match serde_json::from_str::<Reply<T>>(json).map_err(Error::Json)? {
        Reply::Ok(value) => Ok(value),
        Reply::Err(Failure { code, detail }) => Err(Error::Store { code, detail }),
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Period {
    pub unit: String,
    pub value: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreProduct {
    pub id: String,
    pub name: String,
    pub display_price: String,
    pub period: Option<Period>,
}

#[derive(Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Signed {
    pub jws: String,
    pub transaction_id: u64,
    pub product_id: String,
}

impl fmt::Debug for Signed {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Signed")
            .field("jws", &format_args!("<{} bytes>", self.jws.len()))
            .field("transaction_id", &self.transaction_id)
            .field("product_id", &self.product_id)
            .finish()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "outcome", rename_all = "lowercase")]
pub enum Purchase {
    Purchased { transaction: Signed },
    Pending,
    Cancelled,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entitled {
    pub transactions: Vec<Signed>,
    pub unverified: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SubscriptionState {
    Subscribed,
    InGracePeriod,
    InBillingRetry,
    Expired,
    Revoked,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RevocationReason {
    DeveloperIssue,
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubscriptionStatus {
    pub product_id: String,
    pub transaction_id: u64,
    pub state: SubscriptionState,
    pub expires_at: Option<i64>,
    pub revoked_at: Option<i64>,
    pub revocation_reason: Option<RevocationReason>,
    pub will_auto_renew: bool,
    pub grace_period_ends_at: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum UnreadableField {
    State,
    RevocationReason,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Unreadable {
    pub product_id: String,
    pub transaction_id: u64,
    pub revoked_at: Option<i64>,
    pub field: UnreadableField,
    pub value: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Statuses {
    pub statuses: Vec<SubscriptionStatus>,
    pub unverified: u32,
    pub unreadable: Vec<Unreadable>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "outcome", rename_all = "lowercase")]
pub enum Restored {
    Synced { entitled: Entitled },
    Cancelled,
}

pub struct Pending<T>(Box<dyn FnOnce() -> Result<T, Error> + Send>);

impl<T> Pending<T> {
    pub fn new(wait: impl FnOnce() -> Result<T, Error> + Send + 'static) -> Self {
        Self(Box::new(wait))
    }

    pub fn ready(value: Result<T, Error>) -> Self
    where
        T: Send + 'static,
    {
        Self::new(move || value)
    }

    pub fn wait(self) -> Result<T, Error> {
        (self.0)()
    }
}

#[derive(Clone, Copy)]
pub struct Ui(NonNull<c_void>);

impl Ui {
    /// # Safety
    /// On iOS `view` points to the webview's live `UIViewController`, on macOS to its live
    /// `NSWindow`, and the call that receives it runs on the main thread.
    pub unsafe fn new(view: NonNull<c_void>) -> Self {
        Self(view)
    }

    pub fn as_ptr(self) -> *mut c_void {
        self.0.as_ptr()
    }
}

pub type Sink = Box<dyn Fn(Result<Signed, Error>) + Send + Sync>;

pub trait StoreBridge: Send + Sync + 'static {
    fn products(&self, ids: &[&str]) -> Pending<Vec<StoreProduct>>;
    fn purchase(&self, id: &str, account_token: Option<&str>, ui: Ui) -> Pending<Purchase>;
    fn entitlements(&self) -> Pending<Entitled>;
    fn status(&self, ids: &[&str]) -> Pending<Statuses>;
    fn restore(&self) -> Pending<Restored>;
    fn finish(&self, transaction_id: u64) -> Pending<bool>;
    fn manage(&self, ui: Ui) -> Pending<()>;
    fn listen(&self, sink: Sink);
}

#[cfg(any(target_os = "ios", all(target_os = "macos", feature = "macos")))]
mod bridge {
    use super::{
        decode, Entitled, Error, Pending, Purchase, Restored, Signed, Sink, Statuses, StoreBridge,
        StoreProduct, Ui,
    };
    use serde::de::DeserializeOwned;
    use serde::Deserialize;
    use std::ffi::{c_char, c_void, CStr, CString};
    use std::str::Utf8Error;
    use std::sync::mpsc;

    type Callback = extern "C" fn(*mut c_void, *const c_char);
    type Delivery = Result<String, Utf8Error>;

    extern "C" {
        fn ss_ping(text: *const c_char, context: *mut c_void, callback: Callback);
        fn ss_products(ids: *const c_char, context: *mut c_void, callback: Callback);
        fn ss_purchase(
            id: *const c_char,
            account_token: *const c_char,
            ui: *mut c_void,
            context: *mut c_void,
            callback: Callback,
        );
        fn ss_entitlements(context: *mut c_void, callback: Callback);
        fn ss_status(ids: *const c_char, context: *mut c_void, callback: Callback);
        fn ss_restore(context: *mut c_void, callback: Callback);
        fn ss_finish(transaction_id: u64, context: *mut c_void, callback: Callback);
        fn ss_manage(ui: *mut c_void, context: *mut c_void, callback: Callback);
        fn ss_listen(context: *mut c_void, callback: Callback);
    }

    extern "C" fn deliver(context: *mut c_void, json: *const c_char) {
        let sender = unsafe { Box::from_raw(context.cast::<mpsc::Sender<Delivery>>()) };
        let text = unsafe { CStr::from_ptr(json) }.to_str().map(str::to_owned);
        if let Err(mpsc::SendError(answer)) = sender.send(text) {
            eprintln!(
                "suite-store: an answer from StoreKit of {} bytes arrived after its caller stopped waiting; an unfinished transaction in it comes back through the updates listener",
                answer.map_or(0, |a| a.len())
            );
        }
    }

    fn start<T: DeserializeOwned + 'static>(
        invoke: impl FnOnce(*mut c_void, Callback),
    ) -> Pending<T> {
        let (sender, receiver) = mpsc::channel::<Delivery>();
        invoke(Box::into_raw(Box::new(sender)).cast::<c_void>(), deliver);
        Pending::new(move || {
            let json = receiver
                .recv()
                .map_err(|_| Error::Closed)?
                .map_err(Error::Text)?;
            decode(&json)
        })
    }

    fn text(value: &str) -> Result<CString, Error> {
        CString::new(value).map_err(Error::Argument)
    }

    fn list(ids: &[&str]) -> Result<CString, Error> {
        serde_json::to_string(ids)
            .map_err(Error::Json)
            .and_then(|json| text(&json))
    }

    extern "C" fn update(context: *mut c_void, json: *const c_char) {
        let sink = unsafe { &*context.cast::<Sink>() };
        let delivered = unsafe { CStr::from_ptr(json) }
            .to_str()
            .map_err(Error::Text)
            .and_then(decode::<Signed>);
        sink(delivered);
    }

    #[derive(Debug, Deserialize, PartialEq, Eq)]
    pub struct Pong {
        pub echo: String,
        pub platform: String,
    }

    pub fn ping(value: &str) -> Result<Pong, Error> {
        let value = text(value)?;
        start(|context, callback| unsafe { ss_ping(value.as_ptr(), context, callback) }).wait()
    }

    pub struct AppleStore;

    impl StoreBridge for AppleStore {
        fn products(&self, ids: &[&str]) -> Pending<Vec<StoreProduct>> {
            let json = match list(ids) {
                Ok(json) => json,
                Err(e) => return Pending::ready(Err(e)),
            };
            start(|context, callback| unsafe { ss_products(json.as_ptr(), context, callback) })
        }

        fn purchase(&self, id: &str, account_token: Option<&str>, ui: Ui) -> Pending<Purchase> {
            let (id, token) =
                match text(id).and_then(|id| Ok((id, account_token.map(text).transpose()?))) {
                    Ok(both) => both,
                    Err(e) => return Pending::ready(Err(e)),
                };
            let token = token.as_ref().map_or(std::ptr::null(), |t| t.as_ptr());
            start(|context, callback| unsafe {
                ss_purchase(id.as_ptr(), token, ui.as_ptr(), context, callback)
            })
        }

        fn entitlements(&self) -> Pending<Entitled> {
            start(|context, callback| unsafe { ss_entitlements(context, callback) })
        }

        fn status(&self, ids: &[&str]) -> Pending<Statuses> {
            let json = match list(ids) {
                Ok(json) => json,
                Err(e) => return Pending::ready(Err(e)),
            };
            start(|context, callback| unsafe { ss_status(json.as_ptr(), context, callback) })
        }

        fn restore(&self) -> Pending<Restored> {
            start(|context, callback| unsafe { ss_restore(context, callback) })
        }

        fn finish(&self, transaction_id: u64) -> Pending<bool> {
            start(|context, callback| unsafe { ss_finish(transaction_id, context, callback) })
        }

        fn manage(&self, ui: Ui) -> Pending<()> {
            start(|context, callback| unsafe { ss_manage(ui.as_ptr(), context, callback) })
        }

        fn listen(&self, sink: Sink) {
            let context = Box::into_raw(Box::new(sink)).cast::<c_void>();
            unsafe { ss_listen(context, update) };
        }
    }

    #[cfg(all(test, target_os = "macos"))]
    mod tests {
        use super::*;

        #[test]
        fn a_ping_round_trips_through_swift_with_its_text_intact() {
            let pong = ping("MESA 1.0 \u{00fc}\u{2192}\u{1F52D}")
                .expect("the ping reaches Swift and back");
            assert_eq!(
                pong,
                Pong {
                    echo: "MESA 1.0 \u{00fc}\u{2192}\u{1F52D}".to_owned(),
                    platform: "macOS".to_owned(),
                }
            );
        }

        #[test]
        fn a_ping_with_a_nul_byte_is_refused_before_it_reaches_swift() {
            assert!(matches!(ping("a\0b"), Err(Error::Argument(_))));
        }

        #[test]
        fn a_purchase_with_a_nul_byte_is_refused_before_it_reaches_swift() {
            let ui = unsafe { Ui::new(std::ptr::NonNull::dangling()) };
            assert!(matches!(
                AppleStore.purchase("a\0b", None, ui).wait(),
                Err(Error::Argument(_))
            ));
            assert!(matches!(
                AppleStore
                    .purchase("org.example.month", Some("a\0b"), ui)
                    .wait(),
                Err(Error::Argument(_))
            ));
        }

        #[test]
        fn a_purchase_off_the_main_thread_is_refused_by_swift_with_or_without_a_token() {
            for token in [Some("00000000-0000-0000-0000-000000000000"), None] {
                let refused = std::thread::spawn(move || {
                    let ui = unsafe { Ui::new(std::ptr::NonNull::dangling()) };
                    AppleStore.purchase("org.example.month", token, ui).wait()
                })
                .join()
                .expect("the purchase thread ran");
                match refused {
                    Err(Error::Store { code, detail }) => {
                        assert_eq!(code, "licence.system");
                        assert!(detail.contains("main thread"), "{detail}");
                    }
                    other => panic!("a purchase off the main thread was not refused: {other:?}"),
                }
            }
        }

        #[test]
        fn a_link_id_that_is_not_a_uuid_is_refused_by_swift() {
            let ui = unsafe { Ui::new(std::ptr::NonNull::dangling()) };
            for token in ["link-0001", ""] {
                match AppleStore
                    .purchase("org.example.month", Some(token), ui)
                    .wait()
                {
                    Err(Error::Store { code, detail }) => {
                        assert_eq!(code, "licence.system");
                        assert_eq!(
                            detail,
                            format!("The account's link id {token} is not a UUID, so it cannot be the purchase's app account token.")
                        );
                    }
                    other => panic!("the link id {token:?} was not refused: {other:?}"),
                }
            }
        }

        #[test]
        fn a_status_with_a_nul_byte_in_an_id_reaches_swift_escaped() {
            let json = list(&["a\0b"]).expect("JSON escapes the NUL byte");
            assert_eq!(json.to_str(), Ok("[\"a\\u0000b\"]"));
        }
    }
}

#[cfg(any(target_os = "ios", all(target_os = "macos", feature = "macos")))]
pub use bridge::{ping, AppleStore, Pong};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_purchase_decodes_each_outcome() {
        assert_eq!(
            decode::<Purchase>(
                r#"{"ok":{"outcome":"purchased","transaction":{"jws":"a.b.c","transactionId":2000000000000001,"productId":"org.example.month"}}}"#
            )
            .expect("purchased"),
            Purchase::Purchased {
                transaction: Signed {
                    jws: "a.b.c".to_owned(),
                    transaction_id: 2_000_000_000_000_001,
                    product_id: "org.example.month".to_owned(),
                }
            }
        );
        assert_eq!(
            decode::<Purchase>(r#"{"ok":{"outcome":"pending"}}"#).expect("pending"),
            Purchase::Pending
        );
        assert_eq!(
            decode::<Purchase>(r#"{"ok":{"outcome":"cancelled"}}"#).expect("cancelled"),
            Purchase::Cancelled
        );
        assert!(matches!(
            decode::<Purchase>(r#"{"ok":{"outcome":"refunded"}}"#),
            Err(Error::Json(_))
        ));
    }

    #[test]
    fn a_failure_keeps_its_code_and_detail() {
        match decode::<Purchase>(r#"{"err":{"code":"licence.unverified","detail":"bad sig"}}"#) {
            Err(Error::Store { code, detail }) => {
                assert_eq!(
                    (code.as_str(), detail.as_str()),
                    ("licence.unverified", "bad sig")
                );
            }
            other => panic!("not a store failure: {other:?}"),
        }
    }

    #[test]
    fn a_restore_and_products_decode() {
        assert_eq!(
            decode::<Restored>(
                r#"{"ok":{"outcome":"synced","entitled":{"transactions":[],"unverified":2}}}"#
            )
            .expect("synced"),
            Restored::Synced {
                entitled: Entitled {
                    transactions: vec![],
                    unverified: 2
                }
            }
        );
        assert_eq!(
            decode::<Restored>(r#"{"ok":{"outcome":"cancelled"}}"#).expect("cancelled"),
            Restored::Cancelled
        );
        assert_eq!(
            decode::<Vec<StoreProduct>>(
                r#"{"ok":[{"id":"org.example.year","name":"Yearly","displayPrice":"CHF 20.00","period":{"unit":"year","value":1}}]}"#
            )
            .expect("products"),
            vec![StoreProduct {
                id: "org.example.year".to_owned(),
                name: "Yearly".to_owned(),
                display_price: "CHF 20.00".to_owned(),
                period: Some(Period {
                    unit: "year".to_owned(),
                    value: 1
                }),
            }]
        );
    }

    #[test]
    fn a_status_decodes_with_every_date_and_with_none() {
        assert_eq!(
            decode::<Statuses>(
                r#"{"ok":{"statuses":[{"productId":"org.example.month","transactionId":7,"state":"revoked","expiresAt":1798761600000,"revokedAt":1798000000001,"revocationReason":"developerIssue","willAutoRenew":false,"gracePeriodEndsAt":1799000000000},{"productId":"org.example.year","transactionId":8,"state":"subscribed","willAutoRenew":true}],"unverified":1,"unreadable":[]}}"#
            )
            .expect("statuses"),
            Statuses {
                statuses: vec![
                    SubscriptionStatus {
                        product_id: "org.example.month".to_owned(),
                        transaction_id: 7,
                        state: SubscriptionState::Revoked,
                        expires_at: Some(1_798_761_600_000),
                        revoked_at: Some(1_798_000_000_001),
                        revocation_reason: Some(RevocationReason::DeveloperIssue),
                        will_auto_renew: false,
                        grace_period_ends_at: Some(1_799_000_000_000),
                    },
                    SubscriptionStatus {
                        product_id: "org.example.year".to_owned(),
                        transaction_id: 8,
                        state: SubscriptionState::Subscribed,
                        expires_at: None,
                        revoked_at: None,
                        revocation_reason: None,
                        will_auto_renew: true,
                        grace_period_ends_at: None,
                    },
                ],
                unverified: 1,
                unreadable: vec![],
            }
        );
    }

    #[test]
    fn each_state_and_revocation_reason_has_its_name() {
        for (name, state) in [
            ("subscribed", SubscriptionState::Subscribed),
            ("inGracePeriod", SubscriptionState::InGracePeriod),
            ("inBillingRetry", SubscriptionState::InBillingRetry),
            ("expired", SubscriptionState::Expired),
            ("revoked", SubscriptionState::Revoked),
        ] {
            assert_eq!(
                decode::<SubscriptionState>(&format!(r#"{{"ok":"{name}"}}"#)).expect(name),
                state
            );
        }
        for (name, reason) in [
            ("developerIssue", RevocationReason::DeveloperIssue),
            ("other", RevocationReason::Other),
        ] {
            assert_eq!(
                decode::<RevocationReason>(&format!(r#"{{"ok":"{name}"}}"#)).expect(name),
                reason
            );
        }
    }

    #[test]
    fn an_unreadable_entry_decodes_beside_a_readable_one() {
        let answer = decode::<Statuses>(
            r#"{"ok":{"statuses":[{"productId":"org.example.year","transactionId":8,"state":"subscribed","willAutoRenew":true}],"unverified":0,"unreadable":[{"productId":"org.example.month","transactionId":9,"field":"state","value":0},{"productId":"org.example.week","transactionId":10,"revokedAt":1798000000002,"field":"revocationReason","value":98}]}}"#,
        )
        .expect("statuses");
        assert_eq!(
            answer
                .statuses
                .iter()
                .map(|s| (s.product_id.as_str(), s.state))
                .collect::<Vec<_>>(),
            [("org.example.year", SubscriptionState::Subscribed)]
        );
        assert_eq!(
            answer.unreadable,
            [
                Unreadable {
                    product_id: "org.example.month".to_owned(),
                    transaction_id: 9,
                    revoked_at: None,
                    field: UnreadableField::State,
                    value: 0,
                },
                Unreadable {
                    product_id: "org.example.week".to_owned(),
                    transaction_id: 10,
                    revoked_at: Some(1_798_000_000_002),
                    field: UnreadableField::RevocationReason,
                    value: 98,
                },
            ]
        );
    }

    #[test]
    fn an_answer_without_its_unreadable_list_is_refused() {
        match decode::<Statuses>(r#"{"ok":{"statuses":[],"unverified":0}}"#) {
            Err(Error::Json(e)) => assert!(e.to_string().contains("unreadable"), "{e}"),
            other => panic!("the missing list was not refused: {other:?}"),
        }
    }

    #[test]
    fn a_state_or_reason_name_the_bridge_never_sends_is_an_error_that_names_it() {
        for (state, reason) in [("paused", "other"), ("revoked", "lost")] {
            let unknown = if state == "paused" { state } else { reason };
            let refused = decode::<Statuses>(&format!(
                r#"{{"ok":{{"statuses":[{{"productId":"org.example.month","transactionId":7,"state":"{state}","revocationReason":"{reason}","willAutoRenew":false}}],"unverified":0,"unreadable":[]}}}}"#
            ));
            match refused {
                Err(Error::Json(e)) => assert!(e.to_string().contains(unknown), "{e}"),
                other => panic!("{unknown} was not refused: {other:?}"),
            }
        }
    }

    #[test]
    fn a_signed_transaction_never_prints_its_jws() {
        let signed = Signed {
            jws: "header.payload.signature".to_owned(),
            transaction_id: 7,
            product_id: "org.example.month".to_owned(),
        };
        let shown = format!("{signed:?}");
        assert!(!shown.contains("payload"), "{shown}");
        assert!(shown.contains("24 bytes"), "{shown}");
    }

    #[test]
    fn a_ready_pending_answers_its_value() {
        assert!(matches!(Pending::ready(Ok(3)).wait(), Ok(3)));
    }
}
