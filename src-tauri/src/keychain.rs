use webboard_core::sync::{SyncError, TokenStore};

#[cfg(not(any(feature = "dev-copy", all(target_os = "macos", feature = "store"))))]
const SERVICE: &str = "org.rokass.webboard";
#[cfg(feature = "dev-copy")]
const SERVICE: &str = "org.rokass.webboard.dev";
#[cfg(all(target_os = "macos", feature = "store"))]
const SERVICE: &str = "org.rokass.webboard.store";
const PROBE: &str = "probe";
#[cfg(any(all(target_os = "linux", not(feature = "packaged")), test))]
const UNAVAILABLE: &str = "No Secret Service is running, so the device token cannot be stored. Start a Secret Service such as GNOME Keyring for this session, then set up sync again.";

pub struct OsKeychain;

fn account(space: &str) -> String {
    format!("space:{space}")
}

#[cfg(any(
    target_vendor = "apple",
    all(target_os = "linux", not(feature = "packaged")),
    test
))]
fn io(e: &keyring::Error) -> SyncError {
    SyncError::new("keychain.io", format!("The keychain failed: {e}"))
}

#[cfg(any(target_os = "linux", test))]
const MISSING_SERVICE: [&str; 4] = [
    "org.freedesktop.DBus.Error.ServiceUnknown",
    "org.freedesktop.DBus.Error.NameHasNoOwner",
    "org.freedesktop.DBus.Error.NoServer",
    "org.freedesktop.DBus.Error.FileNotFound",
];

#[cfg(any(target_os = "linux", test))]
fn names_a_missing_service(name: &str) -> bool {
    MISSING_SERVICE.contains(&name) || name.starts_with("org.freedesktop.DBus.Error.Spawn.")
}

#[cfg(all(target_os = "linux", any(not(feature = "packaged"), test)))]
fn no_secret_service(source: &(dyn std::error::Error + Send + Sync + 'static)) -> bool {
    match source.downcast_ref::<dbus_secret_service::Error>() {
        Some(dbus_secret_service::Error::Unavailable) => true,
        Some(dbus_secret_service::Error::Dbus(e)) => e.name().is_some_and(names_a_missing_service),
        _ => false,
    }
}

#[cfg(any(all(target_os = "linux", not(feature = "packaged")), test))]
fn secret_service_error(
    e: &keyring::Error,
    missing: impl FnOnce(&(dyn std::error::Error + Send + Sync + 'static)) -> bool,
) -> SyncError {
    match e {
        keyring::Error::NoStorageAccess(_) => SyncError::new(
            "keychain.unavailable",
            format!("The keyring is locked or refused access: {e}. Unlock it and try again."),
        ),
        keyring::Error::PlatformFailure(source) if missing(source.as_ref()) => SyncError::new(
            "keychain.unavailable",
            format!("{UNAVAILABLE} The keyring said: {e}"),
        ),
        keyring::Error::PlatformFailure(_) => {
            SyncError::new("keychain.io", format!("The keyring failed: {e}"))
        }
        _ => io(e),
    }
}

#[cfg(all(target_os = "linux", any(not(feature = "packaged"), test)))]
fn classify(e: keyring::Error) -> SyncError {
    secret_service_error(&e, no_secret_service)
}

#[cfg(any(target_os = "windows", test))]
fn credential_manager_error(e: &keyring::Error) -> SyncError {
    match e {
        keyring::Error::NoStorageAccess(_) => SyncError::new(
            "keychain.unavailable",
            format!("Windows Credential Manager is not available in this session: {e}"),
        ),
        _ => SyncError::new(
            "keychain.io",
            format!("Windows Credential Manager failed: {e}"),
        ),
    }
}

#[cfg(target_os = "windows")]
fn classify(e: keyring::Error) -> SyncError {
    credential_manager_error(&e)
}

#[cfg(target_vendor = "apple")]
fn classify(e: keyring::Error) -> SyncError {
    io(&e)
}

#[cfg(any(not(all(target_os = "linux", feature = "packaged")), test))]
fn absent(r: keyring::Result<String>) -> Result<Option<String>, SyncError> {
    match r {
        Ok(token) => Ok(Some(token)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(classify(e)),
    }
}

#[cfg(not(all(target_os = "linux", feature = "packaged")))]
fn entry(account: &str) -> Result<keyring::Entry, SyncError> {
    keyring::Entry::new(SERVICE, account).map_err(classify)
}

#[cfg(not(all(target_os = "linux", feature = "packaged")))]
fn get_at(account: &str) -> Result<Option<String>, SyncError> {
    absent(entry(account)?.get_password())
}

#[cfg(not(all(target_os = "linux", feature = "packaged")))]
fn put_at(account: &str, secret: &str) -> Result<(), SyncError> {
    entry(account)?.set_password(secret).map_err(classify)
}

#[cfg(not(all(target_os = "linux", feature = "packaged")))]
fn delete_at(account: &str) -> Result<(), SyncError> {
    match entry(account)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(classify(e)),
    }
}

#[cfg(all(target_os = "linux", feature = "packaged"))]
mod portal {
    use super::{names_a_missing_service, SERVICE};
    use oo7::ashpd::{self, PortalError};
    use oo7::file::{Error as FileError, UnlockedKeyring};
    use oo7::zbus::{self, DBusError};
    use oo7::Secret;
    use std::ffi::OsString;
    use std::io::ErrorKind;
    use std::path::{Path, PathBuf};
    use std::sync::Mutex;
    use webboard_core::sync::SyncError;

    pub const NO_PORTAL: &str = "This desktop offers no secret portal, so the device token cannot be stored. WebBoard from the Snap Store needs xdg-desktop-portal with a secret backend such as GNOME Keyring. Set that up for this session, then set up sync again.";
    const INTERFACE: &str = "org.freedesktop.portal.Secret";
    const FILE: &str = "secrets/webboard.keyring";

    static ACCESS: Mutex<()> = Mutex::new(());

    pub fn file_in(common: Option<OsString>) -> Result<PathBuf, SyncError> {
        common
            .map(PathBuf::from)
            .filter(|dir| dir.is_absolute())
            .map(|dir| dir.join(FILE))
            .ok_or_else(|| {
                SyncError::new(
                    "keychain.unavailable",
                    "SNAP_USER_COMMON names no folder, so the device token cannot be stored. This WebBoard runs only as the installed snap.",
                )
            })
    }

    fn no_portal(e: &zbus::Error) -> bool {
        let absent = |name: &str| {
            names_a_missing_service(name)
                || [
                    "org.freedesktop.DBus.Error.UnknownInterface",
                    "org.freedesktop.DBus.Error.UnknownMethod",
                ]
                .contains(&name)
        };
        match e {
            zbus::Error::Connection(..) | zbus::Error::Address(_) => true,
            zbus::Error::InputOutput(e) => {
                matches!(e.kind(), ErrorKind::NotFound | ErrorKind::ConnectionRefused)
            }
            zbus::Error::MethodError(name, ..) => absent(name.as_str()),
            zbus::Error::FDO(e) => match e.as_ref() {
                zbus::fdo::Error::InvalidArgs(said) => said.contains(INTERFACE),
                e => absent(e.name().as_str()),
            },
            _ => false,
        }
    }

    pub fn portal_error(e: &ashpd::Error) -> SyncError {
        match e {
            ashpd::Error::PortalNotFound(_) => missing(e),
            ashpd::Error::Zbus(z) | ashpd::Error::Portal(PortalError::ZBus(z)) if no_portal(z) => {
                missing(e)
            }
            ashpd::Error::Response(_) => SyncError::new(
                "keychain.unavailable",
                format!(
                    "The desktop's keyring is locked or refused access: {e}. Unlock it and try again."
                ),
            ),
            _ => SyncError::new("keychain.io", format!("The secret portal failed: {e}")),
        }
    }

    fn missing(e: &ashpd::Error) -> SyncError {
        SyncError::new(
            "keychain.unavailable",
            format!("{NO_PORTAL} The portal said: {e}"),
        )
    }

    pub fn file_error(path: &Path, e: &FileError) -> SyncError {
        let path = path.display();
        match e {
            FileError::Portal(e) => portal_error(e),
            FileError::IncorrectSecret | FileError::PartiallyCorruptedKeyring { .. } => {
                SyncError::new(
                    "keychain.io",
                    format!("The desktop's keyring no longer holds the key that opens {path}: {e}. Remove that file, then set up sync again."),
                )
            }
            _ => SyncError::new("keychain.io", format!("The secrets file {path} failed: {e}")),
        }
    }

    pub fn usable(secret: Secret) -> Result<Secret, SyncError> {
        if secret.as_bytes().is_empty() {
            return Err(SyncError::new(
                "keychain.io",
                "The secret portal returned an empty key, so nothing can be encrypted with it.",
            ));
        }
        Ok(secret)
    }

    fn attributes(account: &str) -> [(&'static str, &str); 2] {
        [("service", SERVICE), ("account", account)]
    }

    pub async fn read(
        path: &Path,
        key: Secret,
        account: &str,
    ) -> Result<Option<String>, SyncError> {
        let failed = |e| file_error(path, &e);
        let file = UnlockedKeyring::load(path, Some(key))
            .await
            .map_err(failed)?;
        file.lookup_item(&attributes(account))
            .await
            .map_err(failed)?
            .map(|item| {
                item.secret().as_str().map(str::to_string).ok_or_else(|| {
                    SyncError::new(
                        "keychain.io",
                        format!("The secrets file {} holds no text.", path.display()),
                    )
                })
            })
            .transpose()
    }

    pub async fn write(
        path: &Path,
        key: Secret,
        account: &str,
        token: &str,
    ) -> Result<(), SyncError> {
        let failed = |e| file_error(path, &e);
        UnlockedKeyring::load(path, Some(key))
            .await
            .map_err(failed)?
            .create_item("WebBoard", &attributes(account), Secret::text(token), true)
            .await
            .map(|_| ())
            .map_err(failed)
    }

    pub async fn remove(path: &Path, key: Secret, account: &str) -> Result<(), SyncError> {
        let failed = |e| file_error(path, &e);
        UnlockedKeyring::load(path, Some(key))
            .await
            .map_err(failed)?
            .delete(&attributes(account))
            .await
            .map_err(failed)
    }

    fn with_key<T>(
        work: impl AsyncFnOnce(&Path, Secret) -> Result<T, SyncError>,
    ) -> Result<T, SyncError> {
        let path = file_in(std::env::var_os("SNAP_USER_COMMON"))?;
        let _one_at_a_time = ACCESS.lock().map_err(|_| {
            SyncError::new(
                "keychain.io",
                "The secrets file is unusable after an earlier panic; restart WebBoard.",
            )
        })?;
        tauri::async_runtime::block_on(async {
            let key = Secret::sandboxed()
                .await
                .map_err(|e| file_error(&path, &e))?;
            work(&path, usable(key)?).await
        })
    }

    pub fn get_at(account: &str) -> Result<Option<String>, SyncError> {
        with_key(async |path, key| read(path, key, account).await)
    }

    pub fn put_at(account: &str, token: &str) -> Result<(), SyncError> {
        with_key(async |path, key| write(path, key, account, token).await)
    }

    pub fn delete_at(account: &str) -> Result<(), SyncError> {
        with_key(async |path, key| remove(path, key, account).await)
    }
}

#[cfg(all(target_os = "linux", feature = "packaged"))]
use portal::{delete_at, get_at, put_at};

fn probe_with(
    put: impl FnOnce() -> Result<(), SyncError>,
    get: impl FnOnce() -> Result<Option<String>, SyncError>,
    delete: impl FnOnce() -> Result<(), SyncError>,
) -> Result<(), SyncError> {
    put()?;
    let read = get().and_then(|value| match value.as_deref() {
        Some(PROBE) => Ok(()),
        Some(_) => Err(SyncError::new(
            "keychain.io",
            "The keychain returned a different value than WebBoard stored.",
        )),
        None => Err(SyncError::new(
            "keychain.io",
            "The keychain lost a value WebBoard had just stored.",
        )),
    });
    match (read, delete()) {
        (Err(r), Err(d)) => Err(SyncError::new(
            r.code,
            format!(
                "{} The probe entry could not be removed: {}",
                r.message, d.message
            ),
        )),
        (Err(r), Ok(())) => Err(r),
        (Ok(()), Err(d)) => Err(d),
        (Ok(()), Ok(())) => Ok(()),
    }
}

impl TokenStore for OsKeychain {
    fn probe(&self) -> Result<(), SyncError> {
        probe_with(
            || put_at(PROBE, PROBE),
            || get_at(PROBE),
            || delete_at(PROBE),
        )
    }

    fn get(&self, space: &str) -> Result<Option<String>, SyncError> {
        get_at(&account(space))
    }

    fn put(&self, space: &str, token: &str) -> Result<(), SyncError> {
        put_at(&account(space), token)
    }

    fn delete(&self, space: &str) -> Result<(), SyncError> {
        delete_at(&account(space))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_entry_is_not_an_error() {
        assert_eq!(absent(Err(keyring::Error::NoEntry)), Ok(None));
        assert_eq!(absent(Ok("t".to_string())), Ok(Some("t".to_string())));
    }

    #[test]
    fn keychain_failures_are_named() {
        let failure = || keyring::Error::PlatformFailure("dbus said no".into());
        let no_access = || keyring::Error::NoStorageAccess("locked".into());
        assert_eq!(
            secret_service_error(&failure(), |_| true),
            SyncError::new(
                "keychain.unavailable",
                format!("{UNAVAILABLE} The keyring said: {}", failure())
            )
        );
        assert_eq!(
            secret_service_error(&failure(), |_| false),
            SyncError::new("keychain.io", format!("The keyring failed: {}", failure()))
        );
        assert_eq!(
            secret_service_error(&no_access(), |_| panic!("a locked keyring is not asked")),
            SyncError::new(
                "keychain.unavailable",
                format!(
                    "The keyring is locked or refused access: {}. Unlock it and try again.",
                    no_access()
                )
            )
        );
        assert_eq!(
            secret_service_error(&keyring::Error::NoEntry, |_| true),
            io(&keyring::Error::NoEntry)
        );
        let e = classify(keyring::Error::TooLong("user".into(), 3));
        assert_eq!(e.code, "keychain.io");
        let failed = if cfg!(target_os = "windows") {
            "Windows Credential Manager failed: "
        } else {
            "The keychain failed: "
        };
        assert!(e.message.starts_with(failed), "{}", e.message);
        if cfg!(target_vendor = "apple") {
            let e = classify(failure());
            assert_eq!(e.code, "keychain.io");
            assert!(e.message.contains("dbus said no"), "{}", e.message);
            assert_eq!(classify(no_access()).code, "keychain.io");
        }
    }

    #[test]
    fn credential_manager_failures_are_named() {
        let no_access = keyring::Error::NoStorageAccess("no logon session".into());
        assert_eq!(
            credential_manager_error(&no_access),
            SyncError::new(
                "keychain.unavailable",
                format!("Windows Credential Manager is not available in this session: {no_access}")
            )
        );
        [
            keyring::Error::PlatformFailure("error 87".into()),
            keyring::Error::TooLong("password".into(), 2560),
        ]
        .iter()
        .for_each(|e| {
            assert_eq!(
                credential_manager_error(e),
                SyncError::new(
                    "keychain.io",
                    format!("Windows Credential Manager failed: {e}")
                )
            )
        });
    }

    #[cfg(all(target_os = "linux", not(feature = "packaged")))]
    #[test]
    fn the_direct_linux_build_keeps_the_secret_service() {
        assert!(entry(PROBE)
            .expect("an entry")
            .get_credential()
            .is::<keyring::secret_service::SsCredential>());
    }

    #[cfg(all(target_os = "linux", feature = "packaged"))]
    mod in_the_snap {
        use super::super::portal::*;
        use super::*;
        use oo7::ashpd::{desktop::ResponseError, Error as Ashpd, PortalError};
        use oo7::file::Error as FileError;
        use oo7::zbus;
        use oo7::Secret;
        use std::io::ErrorKind;
        use std::os::unix::fs::PermissionsExt;

        fn run<T>(work: impl std::future::Future<Output = T>) -> T {
            tauri::async_runtime::block_on(work)
        }

        #[test]
        fn the_packaged_linux_build_keeps_the_portal_file() {
            assert_eq!(
                std::env::var_os("SNAP_USER_COMMON"),
                None,
                "run these tests outside a snap"
            );
            let refused = file_in(None).expect_err("no folder");
            assert_eq!(refused.code, "keychain.unavailable");
            assert!(refused.message.contains("SNAP_USER_COMMON"));
            assert_eq!(OsKeychain.get("sp000000000"), Err(refused.clone()));
            assert_eq!(OsKeychain.put("sp000000000", "t"), Err(refused.clone()));
            assert_eq!(OsKeychain.delete("sp000000000"), Err(refused.clone()));
            assert_eq!(OsKeychain.probe(), Err(refused.clone()));
            assert_eq!(file_in(Some("".into())), Err(refused.clone()));
            assert_eq!(file_in(Some("common".into())), Err(refused));
            assert_eq!(
                file_in(Some("/home/ada/snap/webboard/common".into())),
                Ok("/home/ada/snap/webboard/common/secrets/webboard.keyring".into())
            );
        }

        #[test]
        fn portal_failures_are_told_apart() {
            let fdo = |e: zbus::fdo::Error| zbus::Error::FDO(Box::new(e));
            let io = |kind: ErrorKind| zbus::Error::InputOutput(std::io::Error::from(kind).into());
            [
                Ashpd::PortalNotFound("org.freedesktop.portal.Secret".try_into().expect("a name")),
                Ashpd::Zbus(fdo(zbus::fdo::Error::ServiceUnknown("gone".into()))),
                Ashpd::Zbus(fdo(zbus::fdo::Error::SpawnChildExited("gone".into()))),
                Ashpd::Zbus(fdo(zbus::fdo::Error::InvalidArgs(
                    "No such interface “org.freedesktop.portal.Secret”".into(),
                ))),
                Ashpd::Zbus(io(ErrorKind::NotFound)),
                Ashpd::Zbus(io(ErrorKind::ConnectionRefused)),
                Ashpd::Zbus(zbus::Error::Address("no bus".into())),
                Ashpd::Portal(PortalError::ZBus(fdo(zbus::fdo::Error::UnknownInterface(
                    "gone".into(),
                )))),
                Ashpd::Portal(PortalError::ZBus(fdo(zbus::fdo::Error::UnknownMethod(
                    "gone".into(),
                )))),
            ]
            .iter()
            .for_each(|e| {
                assert_eq!(
                    portal_error(e),
                    SyncError::new(
                        "keychain.unavailable",
                        format!("{NO_PORTAL} The portal said: {e}")
                    )
                )
            });
            [ResponseError::Cancelled, ResponseError::Other]
                .map(Ashpd::Response)
                .iter()
                .for_each(|e| {
                    assert_eq!(
                        portal_error(e),
                        SyncError::new(
                            "keychain.unavailable",
                            format!("The desktop's keyring is locked or refused access: {e}. Unlock it and try again.")
                        )
                    )
                });
            [
                Ashpd::NoResponse,
                Ashpd::Portal(PortalError::Failed("no".into())),
                Ashpd::Zbus(fdo(zbus::fdo::Error::AccessDenied("no".into()))),
                Ashpd::Zbus(fdo(zbus::fdo::Error::InvalidArgs("no".into()))),
                Ashpd::Zbus(io(ErrorKind::PermissionDenied)),
            ]
            .iter()
            .for_each(|e| {
                assert_eq!(
                    portal_error(e),
                    SyncError::new("keychain.io", format!("The secret portal failed: {e}"))
                )
            });
        }

        #[test]
        fn file_failures_are_told_apart() {
            let path = std::path::Path::new("/common/secrets/webboard.keyring");
            assert_eq!(
                file_error(path, &FileError::Portal(Ashpd::NoResponse)),
                portal_error(&Ashpd::NoResponse)
            );
            let full = file_error(path, &FileError::Io(ErrorKind::StorageFull.into()));
            assert_eq!(full.code, "keychain.io");
            assert!(full
                .message
                .starts_with("The secrets file /common/secrets/webboard.keyring failed: "));
        }

        #[test]
        fn an_empty_key_is_refused() {
            assert_eq!(
                usable(Secret::blob([])).expect_err("an empty key").code,
                "keychain.io"
            );
            assert_eq!(usable(Secret::blob([7; 64])), Ok(Secret::blob([7; 64])));
        }

        #[test]
        fn the_file_keeps_replaces_and_removes_tokens() {
            let home = tempfile::tempdir().expect("a folder");
            let path = file_in(Some(home.path().into())).expect("a path");
            let key = || Secret::blob([7; 64]);
            assert_eq!(run(read(&path, key(), "space:a")), Ok(None));
            assert!(!path.exists());
            run(write(&path, key(), "space:a", "tok_FIRST")).expect("write");
            run(write(&path, key(), "space:b", "tok_OTHER")).expect("write another");
            run(write(&path, key(), "space:a", "tok_SECOND")).expect("replace");
            assert_eq!(
                run(read(&path, key(), "space:a")),
                Ok(Some("tok_SECOND".to_string()))
            );
            assert_eq!(
                std::fs::metadata(&path)
                    .expect("the file")
                    .permissions()
                    .mode()
                    & 0o777,
                0o600
            );
            let bytes = std::fs::read(&path).expect("the file");
            ["tok_FIRST", "tok_SECOND", "tok_OTHER", "space:a", SERVICE]
                .iter()
                .for_each(|text| {
                    assert!(
                        !bytes.windows(text.len()).any(|w| w == text.as_bytes()),
                        "{text} is readable in the file"
                    )
                });
            run(remove(&path, key(), "space:a")).expect("remove");
            assert_eq!(run(read(&path, key(), "space:a")), Ok(None));
            assert_eq!(
                run(read(&path, key(), "space:b")),
                Ok(Some("tok_OTHER".to_string()))
            );
            run(remove(&path, key(), "space:a")).expect("remove twice");
        }

        #[test]
        fn a_changed_key_is_an_error_and_leaves_the_file_alone() {
            let home = tempfile::tempdir().expect("a folder");
            let path = file_in(Some(home.path().into())).expect("a path");
            let other = || Secret::blob([8; 64]);
            run(write(&path, Secret::blob([7; 64]), "space:a", "tok_FIRST")).expect("write");
            let before = std::fs::read(&path).expect("the file");
            let refused = file_error(&path, &FileError::IncorrectSecret);
            assert_eq!(refused.code, "keychain.io");
            assert!(refused.message.contains("Remove that file"));
            assert_eq!(run(read(&path, other(), "space:a")), Err(refused.clone()));
            assert_eq!(
                run(write(&path, other(), "space:a", "tok_SECOND")),
                Err(refused.clone())
            );
            assert_eq!(run(remove(&path, other(), "space:a")), Err(refused));
            assert_eq!(std::fs::read(&path).expect("the file"), before);
        }
    }

    #[cfg(target_os = "windows")]
    struct Removed(String);

    #[cfg(target_os = "windows")]
    impl Drop for Removed {
        fn drop(&mut self) {
            match OsKeychain.delete(&self.0) {
                Ok(()) => {}
                Err(e) if std::thread::panicking() => {
                    eprintln!("the test entry {} was not removed: {}", self.0, e.message)
                }
                Err(e) => panic!("the test entry {} was not removed: {}", self.0, e.message),
            }
        }
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn credential_manager_round_trip() {
        let mut bytes = [0u8; 16];
        getrandom::fill(&mut bytes).expect("random bytes");
        let space = bytes
            .iter()
            .fold("webboard-test-".to_string(), |s, b| format!("{s}{b:02x}"));
        let _removed = Removed(space.clone());
        let token = format!("sp000000000.{}", "t".repeat(43));
        assert_eq!(OsKeychain.get(&space), Ok(None));
        OsKeychain.put(&space, &token).expect("put");
        assert_eq!(OsKeychain.get(&space), Ok(Some(token)));
        OsKeychain
            .put(&space, &"r".repeat(1280))
            .expect("put the longest token");
        assert_eq!(OsKeychain.get(&space), Ok(Some("r".repeat(1280))));
        let refused = OsKeychain
            .put(&space, &"x".repeat(1281))
            .expect_err("a token over the limit");
        assert_eq!(refused.code, "keychain.io");
        assert_eq!(OsKeychain.get(&space), Ok(Some("r".repeat(1280))));
        OsKeychain.delete(&space).expect("delete");
        assert_eq!(OsKeychain.get(&space), Ok(None));
        OsKeychain.delete(&space).expect("delete twice");
    }

    #[test]
    fn only_a_missing_bus_or_service_reads_as_no_secret_service() {
        [
            "org.freedesktop.DBus.Error.ServiceUnknown",
            "org.freedesktop.DBus.Error.NameHasNoOwner",
            "org.freedesktop.DBus.Error.NoServer",
            "org.freedesktop.DBus.Error.FileNotFound",
            "org.freedesktop.DBus.Error.Spawn.ExecFailed",
            "org.freedesktop.DBus.Error.Spawn.ChildExited",
        ]
        .into_iter()
        .for_each(|name| assert!(names_a_missing_service(name), "{name}"));
        [
            "org.freedesktop.DBus.Error.Failed",
            "org.freedesktop.DBus.Error.UnknownMethod",
            "org.freedesktop.DBus.Error.AccessDenied",
            "org.freedesktop.DBus.Error.NoReply",
            "org.freedesktop.DBus.Error.NotSupported",
            "org.freedesktop.Secret.Error.IsLocked",
            "org.freedesktop.Secret.Error.NoSuchObject",
        ]
        .into_iter()
        .for_each(|name| assert!(!names_a_missing_service(name), "{name}"));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn secret_service_variants_are_told_apart() {
        use dbus_secret_service::Error as Ss;
        let platform = |e: Ss| keyring::Error::PlatformFailure(Box::new(e));
        let dbus = |name: &str| Ss::Dbus(dbus::Error::new_custom(name, "said so"));
        [
            platform(Ss::Unavailable),
            platform(dbus("org.freedesktop.DBus.Error.ServiceUnknown")),
            platform(dbus("org.freedesktop.DBus.Error.NoServer")),
            platform(dbus("org.freedesktop.DBus.Error.Spawn.ExecFailed")),
        ]
        .into_iter()
        .for_each(|e| assert_eq!(classify(e).code, "keychain.unavailable"));
        [
            platform(Ss::Crypto("bad padding".into())),
            platform(Ss::Path("/bad".to_string())),
            platform(Ss::Parse),
            platform(Ss::UnsupportedSecretFormat),
            platform(dbus("org.freedesktop.DBus.Error.Failed")),
            platform(dbus("org.freedesktop.DBus.Error.UnknownMethod")),
            keyring::Error::PlatformFailure("not from the secret service".into()),
        ]
        .into_iter()
        .for_each(|e| {
            let shown = e.to_string();
            assert_eq!(
                classify(e),
                SyncError::new("keychain.io", format!("The keyring failed: {shown}"))
            );
        });
        [Ss::Locked, Ss::NoResult, Ss::Prompt]
            .into_iter()
            .for_each(|e| {
                assert_eq!(
                    classify(keyring::Error::NoStorageAccess(Box::new(e))).code,
                    "keychain.unavailable"
                )
            });
    }

    #[test]
    fn the_probe_always_removes_its_entry() {
        let deleted = std::cell::Cell::new(0);
        let failed_read = || Err(SyncError::new("keychain.io", "The keychain failed: read"));
        let delete_ok = || {
            deleted.set(deleted.get() + 1);
            Ok(())
        };
        assert_eq!(
            probe_with(|| Ok(()), failed_read, delete_ok),
            Err(SyncError::new("keychain.io", "The keychain failed: read"))
        );
        assert_eq!(deleted.get(), 1);
        assert_eq!(
            probe_with(
                || Ok(()),
                failed_read,
                || Err(SyncError::new("keychain.io", "The keychain failed: delete")),
            ),
            Err(SyncError::new(
                "keychain.io",
                "The keychain failed: read The probe entry could not be removed: The keychain failed: delete"
            ))
        );
        assert_eq!(
            probe_with(
                || Ok(()),
                || Ok(Some(PROBE.to_string())),
                || Err(SyncError::new("keychain.io", "The keychain failed: delete")),
            ),
            Err(SyncError::new("keychain.io", "The keychain failed: delete"))
        );
        assert_eq!(
            probe_with(
                || Ok(()),
                || Ok(Some("other".to_string())),
                || Err(SyncError::new("keychain.io", "The keychain failed: delete")),
            ),
            Err(SyncError::new(
                "keychain.io",
                "The keychain returned a different value than WebBoard stored. The probe entry could not be removed: The keychain failed: delete"
            ))
        );
        assert_eq!(
            probe_with(
                || Ok(()),
                || Ok(None),
                || Err(SyncError::new("keychain.io", "The keychain failed: delete")),
            ),
            Err(SyncError::new(
                "keychain.io",
                "The keychain lost a value WebBoard had just stored. The probe entry could not be removed: The keychain failed: delete"
            ))
        );
        assert_eq!(
            probe_with(|| Ok(()), || Ok(Some(PROBE.to_string())), delete_ok),
            Ok(())
        );
        assert_eq!(deleted.get(), 2);
        assert_eq!(
            probe_with(
                || Err(SyncError::new("keychain.unavailable", UNAVAILABLE)),
                || panic!("no read after a failed write"),
                || panic!("no delete after a failed write"),
            ),
            Err(SyncError::new("keychain.unavailable", UNAVAILABLE))
        );
    }

    #[test]
    fn tokens_live_under_the_webboard_service() {
        #[cfg(not(any(feature = "dev-copy", all(target_os = "macos", feature = "store"))))]
        assert_eq!(SERVICE, "org.rokass.webboard");
        #[cfg(all(target_os = "macos", feature = "store"))]
        assert_eq!(SERVICE, "org.rokass.webboard.store");
        #[cfg(feature = "dev-copy")]
        assert_eq!(SERVICE, "org.rokass.webboard.dev");
        assert_eq!(account("sp000000000"), "space:sp000000000");
    }

    #[test]
    #[ignore = "touches the OS keychain; a rebuilt unsigned binary may need the owner's click"]
    fn os_keychain_round_trip() {
        let keychain = OsKeychain;
        let space = "webboard-keychain-test";
        keychain.probe().expect("probe");
        keychain.delete(space).expect("delete before");
        assert_eq!(keychain.get(space), Ok(None));
        keychain.put(space, "tok_ROUND_TRIP").expect("put");
        assert_eq!(keychain.get(space), Ok(Some("tok_ROUND_TRIP".to_string())));
        keychain.put(space, "tok_REPLACED").expect("put again");
        assert_eq!(keychain.get(space), Ok(Some("tok_REPLACED".to_string())));
        keychain.delete(space).expect("delete");
        assert_eq!(keychain.get(space), Ok(None));
        keychain.delete(space).expect("delete twice");
    }
}
