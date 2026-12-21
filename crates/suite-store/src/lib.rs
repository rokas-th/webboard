#[cfg(any(target_os = "ios", all(target_os = "macos", feature = "macos")))]
mod bridge {
    use serde::de::DeserializeOwned;
    use serde::Deserialize;
    use std::ffi::{c_char, c_void, CStr, CString, NulError};
    use std::fmt;
    use std::str::Utf8Error;
    use std::sync::mpsc;

    type Callback = extern "C" fn(*mut c_void, *const c_char);
    type Delivery = Result<String, Utf8Error>;

    extern "C" {
        fn ss_ping(text: *const c_char, context: *mut c_void, callback: Callback);
    }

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

    extern "C" fn deliver(context: *mut c_void, json: *const c_char) {
        let sender = unsafe { Box::from_raw(context.cast::<mpsc::Sender<Delivery>>()) };
        let text = unsafe { CStr::from_ptr(json) }.to_str().map(str::to_owned);
        sender
            .send(text)
            .expect("the caller of a store bridge function stopped waiting for its answer");
    }

    fn call<T: DeserializeOwned>(invoke: impl FnOnce(*mut c_void, Callback)) -> Result<T, Error> {
        let (sender, receiver) = mpsc::channel::<Delivery>();
        invoke(Box::into_raw(Box::new(sender)).cast::<c_void>(), deliver);
        let json = receiver
            .recv()
            .map_err(|_| Error::Closed)?
            .map_err(Error::Text)?;
        match serde_json::from_str::<Reply<T>>(&json).map_err(Error::Json)? {
            Reply::Ok(value) => Ok(value),
            Reply::Err(Failure { code, detail }) => Err(Error::Store { code, detail }),
        }
    }

    #[derive(Debug, Deserialize, PartialEq, Eq)]
    pub struct Pong {
        pub echo: String,
        pub platform: String,
    }

    pub fn ping(text: &str) -> Result<Pong, Error> {
        let text = CString::new(text).map_err(Error::Argument)?;
        call(|context, callback| unsafe { ss_ping(text.as_ptr(), context, callback) })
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
    }
}

#[cfg(any(target_os = "ios", all(target_os = "macos", feature = "macos")))]
pub use bridge::{ping, Error, Pong};
