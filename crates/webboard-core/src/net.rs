pub(crate) const USER_AGENT: &str = concat!(
    "WebBoard/",
    env!("CARGO_PKG_VERSION"),
    " (+https://webboard.rokass.org)"
);

pub(crate) const CLIENT_HEADER: &str = "x-webboard-client";
pub(crate) const PROTOCOL: u32 = 1;

fn client_version() -> reqwest::header::HeaderMap {
    let value = format!("{}; protocol={PROTOCOL}", env!("CARGO_PKG_VERSION"));
    reqwest::header::HeaderMap::from_iter([(
        reqwest::header::HeaderName::from_static(CLIENT_HEADER),
        reqwest::header::HeaderValue::from_str(&value).expect("the version is plain text"),
    )])
}

#[cfg(not(target_os = "android"))]
pub(crate) fn client_builder() -> reqwest::ClientBuilder {
    reqwest::Client::builder().user_agent(USER_AGENT)
}

#[cfg(target_os = "android")]
pub(crate) fn client_builder() -> reqwest::ClientBuilder {
    bundled_roots_builder()
}

// Reading Android's own roots takes a Java class of rustls-platform-verifier that this app does not hold.
#[cfg(any(target_os = "android", all(test, not(target_vendor = "apple"))))]
fn bundled_roots_builder() -> reqwest::ClientBuilder {
    let roots = webpki_root_certs::TLS_SERVER_ROOT_CERTS
        .iter()
        .map(|der| reqwest::Certificate::from_der(der).expect("a bundled root certificate"));
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .tls_certs_only(roots)
}

pub(crate) fn token_client_builder() -> reqwest::ClientBuilder {
    client_builder()
        .default_headers(client_version())
        .redirect(reqwest::redirect::Policy::none())
}

pub(crate) fn innermost(e: &(dyn std::error::Error + 'static)) -> String {
    std::iter::successors(Some(e), |cur| cur.source())
        .last()
        .map_or_else(|| e.to_string(), ToString::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Debug)]
    struct Layer(&'static str, Option<Box<Layer>>);

    impl std::fmt::Display for Layer {
        fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.write_str(self.0)
        }
    }

    impl std::error::Error for Layer {
        fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
            self.1
                .as_deref()
                .map(|l| l as &(dyn std::error::Error + 'static))
        }
    }

    #[test]
    fn innermost_names_the_deepest_cause() {
        let e = Layer(
            "outer",
            Some(Box::new(Layer(
                "middle",
                Some(Box::new(Layer("root", None))),
            ))),
        );
        assert_eq!(innermost(&e), "root");
        assert_eq!(innermost(&Layer("alone", None)), "alone");
    }

    #[cfg(not(target_vendor = "apple"))]
    #[test]
    fn the_client_with_the_bundled_roots_builds_with_every_one_of_them() {
        bundled_roots_builder()
            .build()
            .expect("reqwest refuses a bundled root");
        // reqwest builds this one only while the client trusts no roots but the bundled ones.
        bundled_roots_builder()
            .tls_danger_accept_invalid_hostnames(true)
            .build()
            .expect("the client trusts other roots than the bundled ones");
        let mut store = rustls::RootCertStore::empty();
        let (added, ignored) =
            store.add_parsable_certificates(webpki_root_certs::TLS_SERVER_ROOT_CERTS.to_vec());
        assert_eq!((added, ignored), (store.len(), 0));
        assert!(added > 100, "only {added} roots are bundled");
    }

    #[cfg(not(target_vendor = "apple"))]
    #[test]
    fn a_damaged_root_would_stop_the_client_and_not_be_left_out() {
        let damaged = reqwest::Certificate::from_der(b"no certificate").unwrap();
        let refused = bundled_roots_builder()
            .tls_certs_only([damaged])
            .build()
            .unwrap_err();
        assert!(refused.is_builder(), "{refused:?}");
    }

    #[test]
    fn requests_to_the_sync_server_name_the_version_and_the_protocol() {
        assert_eq!(PROTOCOL, 1);
        assert_eq!(
            client_version()
                .get(CLIENT_HEADER)
                .and_then(|v| v.to_str().ok()),
            Some(format!("{}; protocol=1", env!("CARGO_PKG_VERSION")).as_str())
        );
    }

    #[test]
    fn the_user_agent_names_webboard_and_its_version() {
        assert_eq!(
            USER_AGENT,
            format!(
                "WebBoard/{} (+https://webboard.rokass.org)",
                env!("CARGO_PKG_VERSION")
            )
        );
    }
}
