use std::path::PathBuf;

use tauri::State;
use webboard_core::error::Result;
use webboard_core::sync::{
    Device, DeviceEntry, Entitlement, PairCode, SpaceInfo, SyncClient, SyncStatus, Ticket,
};
use webboard_core::CommandError;

pub struct SyncState {
    dir: PathBuf,
    pub(crate) client: SyncClient,
    #[cfg(any(
        all(target_os = "macos", feature = "store-sync"),
        not(any(mobile, feature = "store"))
    ))]
    shares: webboard_core::share::ShareClient,
}

impl SyncState {
    pub fn new(
        dir: PathBuf,
        client: SyncClient,
        #[cfg(any(
            all(target_os = "macos", feature = "store-sync"),
            not(any(mobile, feature = "store"))
        ))]
        shares: webboard_core::share::ShareClient,
    ) -> Self {
        Self {
            dir,
            client,
            #[cfg(any(
                all(target_os = "macos", feature = "store-sync"),
                not(any(mobile, feature = "store"))
            ))]
            shares,
        }
    }

    async fn device_id(&self, cmd: &str) -> Result<String> {
        let dir = self.dir.clone();
        let info = super::blocking(cmd, "device.io", move || {
            super::device::device_info_in(&dir)
        })
        .await?;
        Ok(info.device_id)
    }

    pub(crate) async fn device(&self, cmd: &str, name: String) -> Result<Device> {
        let id = self.device_id(cmd).await?;
        Ok(Device::webboard(
            id,
            name,
            crate::platform::device_platform(),
            crate::platform::channel(),
        ))
    }

    #[cfg(any(
        all(target_os = "macos", feature = "store-sync"),
        not(any(mobile, feature = "store"))
    ))]
    async fn drop_left_names(&self) -> Result<()> {
        let joined = self.client.status().await?.space.map(|s| s.space_id);
        self.shares
            .drop_names_outside(joined.as_deref())
            .await
            .map_err(CommandError::from)
    }

    #[cfg(not(any(
        all(target_os = "macos", feature = "store-sync"),
        not(any(mobile, feature = "store"))
    )))]
    async fn drop_left_names(&self) -> Result<()> {
        Ok(())
    }
}

#[tauri::command]
pub async fn sync_create_account(
    sync: State<'_, super::Started<SyncState>>,
    server: String,
    device_name: String,
) -> Result<SpaceInfo> {
    let sync = sync.get()?;
    let device = sync.device("sync_create_account", device_name).await?;
    let space = sync.client.create_account(&server, &device).await?;
    sync.drop_left_names().await?;
    Ok(space)
}

#[tauri::command]
pub async fn sync_link_claim(
    sync: State<'_, super::Started<SyncState>>,
    server: String,
    code: String,
    device_name: String,
) -> Result<SpaceInfo> {
    let sync = sync.get()?;
    let device = sync.device("sync_link_claim", device_name).await?;
    let space = sync.client.link_claim(&server, &code, &device).await?;
    sync.drop_left_names().await?;
    Ok(space)
}

#[tauri::command]
pub async fn sync_link_code(sync: State<'_, super::Started<SyncState>>) -> Result<PairCode> {
    sync.get()?
        .client
        .link_code()
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn sync_entitlement(sync: State<'_, super::Started<SyncState>>) -> Result<Entitlement> {
    sync.get()?
        .client
        .entitlement()
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn sync_delete_account(sync: State<'_, super::Started<SyncState>>) -> Result<()> {
    let sync = sync.get()?;
    sync.client.delete_account().await?;
    sync.drop_left_names().await
}

#[tauri::command]
pub async fn sync_turn_on(sync: State<'_, super::Started<SyncState>>) -> Result<SpaceInfo> {
    sync.get()?
        .client
        .turn_on()
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn sync_setup(
    sync: State<'_, super::Started<SyncState>>,
    server: String,
    secret: String,
    device_name: String,
) -> Result<SpaceInfo> {
    let sync = sync.get()?;
    let device_id = sync.device_id("sync_setup").await?;
    let space = sync
        .client
        .setup(&server, &secret, &device_id, &device_name)
        .await?;
    sync.drop_left_names().await?;
    Ok(space)
}

#[tauri::command]
pub async fn sync_pair_join(
    sync: State<'_, super::Started<SyncState>>,
    server: String,
    code: String,
    device_name: String,
) -> Result<SpaceInfo> {
    let sync = sync.get()?;
    let device_id = sync.device_id("sync_pair_join").await?;
    let space = sync
        .client
        .pair_join(&server, &code, &device_id, &device_name)
        .await?;
    sync.drop_left_names().await?;
    Ok(space)
}

#[tauri::command]
pub async fn sync_pair_code(sync: State<'_, super::Started<SyncState>>) -> Result<PairCode> {
    sync.get()?
        .client
        .pair_code()
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn sync_ticket(
    sync: State<'_, super::Started<SyncState>>,
    doc: String,
) -> Result<Ticket> {
    sync.get()?
        .client
        .ticket(&doc)
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn sync_devices(sync: State<'_, super::Started<SyncState>>) -> Result<Vec<DeviceEntry>> {
    sync.get()?
        .client
        .devices()
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn sync_remove_device(
    sync: State<'_, super::Started<SyncState>>,
    id: String,
) -> Result<()> {
    sync.get()?
        .client
        .remove_device(&id)
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn sync_status(sync: State<'_, super::Started<SyncState>>) -> Result<SyncStatus> {
    sync.get()?
        .client
        .status()
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn sync_mark_revoked(sync: State<'_, super::Started<SyncState>>) -> Result<()> {
    sync.get()?
        .client
        .mark_revoked()
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn sync_reset(sync: State<'_, super::Started<SyncState>>) -> Result<()> {
    let sync = sync.get()?;
    sync.client.reset().await?;
    sync.drop_left_names().await
}

#[tauri::command]
pub async fn sync_purge_plan(
    sync: State<'_, super::Started<SyncState>>,
    doc: String,
) -> Result<()> {
    sync.get()?
        .client
        .purge_plan(&doc)
        .await
        .map_err(CommandError::from)
}

#[cfg(any(
    all(target_os = "macos", feature = "store-sync"),
    not(any(mobile, feature = "store"))
))]
pub use share::*;

#[cfg(any(
    all(target_os = "macos", feature = "store-sync"),
    not(any(mobile, feature = "store"))
))]
mod share {
    use tauri::State;
    use webboard_core::error::Result;
    use webboard_core::share::{
        Authors, InviteAsk, InviteCode, MemberEdit, MemberState, Membership, ShareRole, ShareStage,
        ShareView,
    };
    use webboard_core::sync::Ticket;
    use webboard_core::CommandError;

    use super::SyncState;
    use crate::commands::Started;

    #[tauri::command]
    pub async fn share_list(sync: State<'_, Started<SyncState>>) -> Result<Vec<Membership>> {
        let sync = sync.get()?;
        sync.shares.list().await.map_err(CommandError::from)
    }

    #[tauri::command]
    pub async fn share_set_aside(sync: State<'_, Started<SyncState>>) -> Result<()> {
        let sync = sync.get()?;
        let secs = crate::commands::now_secs("share.io")?;
        sync.shares
            .set_aside(secs)
            .await
            .map_err(CommandError::from)
    }

    #[tauri::command]
    pub async fn share_clear_ended_tokens(sync: State<'_, Started<SyncState>>) -> Result<()> {
        let sync = sync.get()?;
        sync.shares
            .clear_ended_tokens()
            .await
            .map_err(CommandError::from)
    }

    #[tauri::command]
    pub async fn share_start(
        sync: State<'_, Started<SyncState>>,
        plan: String,
        owner_name: String,
        device_name: String,
    ) -> Result<Membership> {
        let sync = sync.get()?;
        sync.shares
            .start(&sync.client, &plan, &owner_name, &device_name)
            .await
            .map_err(CommandError::from)
    }

    #[tauri::command]
    pub async fn share_adopt(
        sync: State<'_, Started<SyncState>>,
        share_id: String,
        plan: String,
        device_name: String,
    ) -> Result<Membership> {
        let sync = sync.get()?;
        sync.shares
            .adopt(&sync.client, &share_id, &plan, &device_name)
            .await
            .map_err(CommandError::from)
    }

    #[tauri::command]
    pub async fn share_claim(
        sync: State<'_, Started<SyncState>>,
        server: String,
        code: String,
        device_name: String,
    ) -> Result<Membership> {
        let sync = sync.get()?;
        sync.shares
            .claim(&server, &code, &device_name)
            .await
            .map_err(CommandError::from)
    }

    #[tauri::command]
    pub async fn share_ticket(
        sync: State<'_, Started<SyncState>>,
        share_id: String,
    ) -> Result<Ticket> {
        let sync = sync.get()?;
        sync.shares
            .ticket(&share_id)
            .await
            .map_err(CommandError::from)
    }

    #[tauri::command]
    pub async fn share_view(
        sync: State<'_, Started<SyncState>>,
        share_id: String,
    ) -> Result<ShareView> {
        let sync = sync.get()?;
        sync.shares
            .view(&share_id)
            .await
            .map_err(CommandError::from)
    }

    #[tauri::command]
    pub async fn share_authors(
        sync: State<'_, Started<SyncState>>,
        share_id: String,
    ) -> Result<Authors> {
        let sync = sync.get()?;
        sync.shares
            .authors(&share_id)
            .await
            .map_err(CommandError::from)
    }

    #[tauri::command]
    pub async fn share_authors_held(
        sync: State<'_, Started<SyncState>>,
        share_id: String,
    ) -> Result<Option<Authors>> {
        let sync = sync.get()?;
        sync.shares
            .authors_held(&share_id)
            .await
            .map_err(CommandError::from)
    }

    #[tauri::command]
    pub async fn share_invite(
        sync: State<'_, Started<SyncState>>,
        share_id: String,
        ask: InviteAsk,
    ) -> Result<InviteCode> {
        let sync = sync.get()?;
        sync.shares
            .invite(&share_id, &ask)
            .await
            .map_err(CommandError::from)
    }

    #[tauri::command]
    pub async fn share_cancel_invite(
        sync: State<'_, Started<SyncState>>,
        share_id: String,
        invite: String,
    ) -> Result<()> {
        let sync = sync.get()?;
        sync.shares
            .cancel_invite(&share_id, &invite)
            .await
            .map_err(CommandError::from)
    }

    #[tauri::command]
    pub async fn share_edit_member(
        sync: State<'_, Started<SyncState>>,
        share_id: String,
        member: String,
        name: Option<String>,
        role: Option<ShareRole>,
    ) -> Result<MemberState> {
        let sync = sync.get()?;
        sync.shares
            .edit_member(&share_id, &member, &MemberEdit { name, role })
            .await
            .map_err(CommandError::from)
    }

    #[tauri::command]
    pub async fn share_remove_member(
        sync: State<'_, Started<SyncState>>,
        share_id: String,
        member: String,
    ) -> Result<()> {
        let sync = sync.get()?;
        sync.shares
            .remove_member(&share_id, &member)
            .await
            .map_err(CommandError::from)
    }

    #[tauri::command]
    pub async fn share_remove_device(
        sync: State<'_, Started<SyncState>>,
        share_id: String,
        device: String,
    ) -> Result<()> {
        let sync = sync.get()?;
        sync.shares
            .remove_device(&share_id, &device)
            .await
            .map_err(CommandError::from)
    }

    #[tauri::command]
    pub async fn share_stage(
        sync: State<'_, Started<SyncState>>,
        share_id: String,
        stage: ShareStage,
    ) -> Result<()> {
        let sync = sync.get()?;
        sync.shares
            .stage(&share_id, stage)
            .await
            .map_err(CommandError::from)
    }

    #[tauri::command]
    pub async fn share_end(sync: State<'_, Started<SyncState>>, share_id: String) -> Result<()> {
        let sync = sync.get()?;
        sync.shares
            .end(&sync.client, &share_id)
            .await
            .map_err(CommandError::from)
    }

    #[tauri::command]
    pub async fn share_forget(sync: State<'_, Started<SyncState>>, share_id: String) -> Result<()> {
        let sync = sync.get()?;
        sync.shares
            .forget(&share_id)
            .await
            .map_err(CommandError::from)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};
    use std::fs;
    use std::sync::Arc;
    use tauri::ipc::InvokeBody;
    use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, INVOKE_KEY};
    use tauri::webview::InvokeRequest;
    use tauri::{App, WebviewWindow, WebviewWindowBuilder};
    use tempfile::TempDir;
    use webboard_core::sync::{MemoryTokens, SyncClient};

    struct Harness {
        _app: App<tauri::test::MockRuntime>,
        webview: WebviewWindow<tauri::test::MockRuntime>,
        tmp: TempDir,
    }

    fn harness() -> Harness {
        let tmp = TempDir::new().expect("temp dir");
        let client = SyncClient::new(
            tmp.path().to_path_buf(),
            Arc::new(MemoryTokens::new()),
            webboard_core::sync::http_client().expect("http client"),
        );
        #[cfg(any(
            all(target_os = "macos", feature = "store-sync"),
            not(any(mobile, feature = "store"))
        ))]
        let shares = webboard_core::share::ShareClient::new(
            tmp.path().to_path_buf(),
            Arc::new(MemoryTokens::new()),
            webboard_core::sync::http_client().expect("http client"),
        );
        let app = mock_builder()
            .manage(crate::commands::Started::new(Ok(SyncState::new(
                tmp.path().to_path_buf(),
                client,
                #[cfg(any(
                    all(target_os = "macos", feature = "store-sync"),
                    not(any(mobile, feature = "store"))
                ))]
                shares,
            ))))
            .invoke_handler(tauri::generate_handler![
                sync_setup,
                sync_pair_code,
                sync_pair_join,
                sync_ticket,
                sync_devices,
                sync_remove_device,
                sync_status,
                sync_mark_revoked,
                sync_reset,
                sync_purge_plan,
                sync_create_account,
                sync_link_claim,
                sync_link_code,
                sync_entitlement,
                sync_delete_account,
                sync_turn_on,
                #[cfg(any(
                    all(target_os = "macos", feature = "store-sync"),
                    not(any(mobile, feature = "store"))
                ))]
                share_list,
                #[cfg(any(
                    all(target_os = "macos", feature = "store-sync"),
                    not(any(mobile, feature = "store"))
                ))]
                share_set_aside,
                #[cfg(any(
                    all(target_os = "macos", feature = "store-sync"),
                    not(any(mobile, feature = "store"))
                ))]
                share_clear_ended_tokens,
                #[cfg(any(
                    all(target_os = "macos", feature = "store-sync"),
                    not(any(mobile, feature = "store"))
                ))]
                share_start,
                #[cfg(any(
                    all(target_os = "macos", feature = "store-sync"),
                    not(any(mobile, feature = "store"))
                ))]
                share_adopt,
                #[cfg(any(
                    all(target_os = "macos", feature = "store-sync"),
                    not(any(mobile, feature = "store"))
                ))]
                share_claim,
                #[cfg(any(
                    all(target_os = "macos", feature = "store-sync"),
                    not(any(mobile, feature = "store"))
                ))]
                share_ticket,
                #[cfg(any(
                    all(target_os = "macos", feature = "store-sync"),
                    not(any(mobile, feature = "store"))
                ))]
                share_view,
                #[cfg(any(
                    all(target_os = "macos", feature = "store-sync"),
                    not(any(mobile, feature = "store"))
                ))]
                share_authors,
                #[cfg(any(
                    all(target_os = "macos", feature = "store-sync"),
                    not(any(mobile, feature = "store"))
                ))]
                share_authors_held,
                #[cfg(any(
                    all(target_os = "macos", feature = "store-sync"),
                    not(any(mobile, feature = "store"))
                ))]
                share_invite,
                #[cfg(any(
                    all(target_os = "macos", feature = "store-sync"),
                    not(any(mobile, feature = "store"))
                ))]
                share_cancel_invite,
                #[cfg(any(
                    all(target_os = "macos", feature = "store-sync"),
                    not(any(mobile, feature = "store"))
                ))]
                share_edit_member,
                #[cfg(any(
                    all(target_os = "macos", feature = "store-sync"),
                    not(any(mobile, feature = "store"))
                ))]
                share_remove_member,
                #[cfg(any(
                    all(target_os = "macos", feature = "store-sync"),
                    not(any(mobile, feature = "store"))
                ))]
                share_remove_device,
                #[cfg(any(
                    all(target_os = "macos", feature = "store-sync"),
                    not(any(mobile, feature = "store"))
                ))]
                share_stage,
                #[cfg(any(
                    all(target_os = "macos", feature = "store-sync"),
                    not(any(mobile, feature = "store"))
                ))]
                share_end,
                #[cfg(any(
                    all(target_os = "macos", feature = "store-sync"),
                    not(any(mobile, feature = "store"))
                ))]
                share_forget
            ])
            .build(mock_context(noop_assets()))
            .expect("mock app");
        let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .expect("mock webview");
        Harness {
            _app: app,
            webview,
            tmp,
        }
    }

    fn invoke(h: &Harness, cmd: &str, args: Value) -> std::result::Result<Value, Value> {
        let request = InvokeRequest {
            cmd: cmd.into(),
            callback: tauri::ipc::CallbackFn(0),
            error: tauri::ipc::CallbackFn(1),
            url: crate::commands::PAGE_URL.parse().expect("url"),
            body: InvokeBody::Json(args),
            headers: tauri::http::HeaderMap::new(),
            invoke_key: INVOKE_KEY.to_string(),
        };
        get_ipc_response(&h.webview, request)
            .map(|body| body.deserialize::<Value>().expect("a JSON answer"))
    }

    const HOST: &str = "This build syncs only with webboard.rokass.org.";
    const NOT_JOINED: &str = "This device is not in a space yet. Set up sync or join with a code.";

    #[test]
    fn status_without_a_space() {
        let h = harness();
        assert_eq!(
            invoke(&h, "sync_status", json!({})),
            Ok(json!({ "space": null, "revoked": false }))
        );
        assert_eq!(invoke(&h, "sync_reset", json!({})), Ok(Value::Null));
    }

    #[test]
    fn setup_and_join_read_the_device_id_then_refuse_another_host() {
        let h = harness();
        assert_eq!(
            invoke(
                &h,
                "sync_setup",
                json!({ "server": "https://example.org", "secret": "s3cr3t", "deviceName": "Mac" })
            ),
            Err(json!({ "code": "sync.host", "message": HOST }))
        );
        assert!(h.tmp.path().join("device.json").is_file());
        assert_eq!(
            invoke(
                &h,
                "sync_pair_join",
                json!({ "server": "https://example.org", "code": "ABCD2345", "deviceName": "Mac" })
            ),
            Err(json!({ "code": "sync.host", "message": HOST }))
        );
        assert!(!h.tmp.path().join("sync.json").exists());
    }

    #[test]
    fn a_corrupt_device_file_stops_setup_with_its_own_code() {
        let h = harness();
        fs::write(h.tmp.path().join("device.json"), "{").expect("write");
        for (cmd, args) in [
            (
                "sync_setup",
                json!({ "server": "https://example.org", "secret": "s3cr3t", "deviceName": "Mac" }),
            ),
            (
                "sync_pair_join",
                json!({ "server": "https://example.org", "code": "ABCD2345", "deviceName": "Mac" }),
            ),
        ] {
            let e = invoke(&h, cmd, args).expect_err("a corrupt device.json");
            assert_eq!(e["code"], "device.corrupt", "{e}");
            assert!(
                e["message"]
                    .as_str()
                    .is_some_and(|m| m.starts_with("device.json is not valid: ")),
                "{e}"
            );
        }
        assert!(!h.tmp.path().join("sync.json").exists());
    }

    #[test]
    fn token_using_commands_need_a_space() {
        let h = harness();
        let not_joined = Err(json!({ "code": "sync.not_joined", "message": NOT_JOINED }));
        assert_eq!(invoke(&h, "sync_pair_code", json!({})), not_joined.clone());
        assert_eq!(
            invoke(&h, "sync_ticket", json!({ "doc": "ix-sp000000000" })),
            not_joined.clone()
        );
        assert_eq!(invoke(&h, "sync_devices", json!({})), not_joined.clone());
        assert_eq!(
            invoke(&h, "sync_remove_device", json!({ "id": "dev00000000" })),
            not_joined.clone()
        );
        assert_eq!(
            invoke(&h, "sync_purge_plan", json!({ "doc": "pl0000000001" })),
            not_joined.clone()
        );
        assert_eq!(invoke(&h, "sync_link_code", json!({})), not_joined.clone());
        assert_eq!(
            invoke(&h, "sync_entitlement", json!({})),
            not_joined.clone()
        );
        assert_eq!(
            invoke(&h, "sync_delete_account", json!({})),
            not_joined.clone()
        );
        assert_eq!(invoke(&h, "sync_turn_on", json!({})), not_joined.clone());
        assert_eq!(invoke(&h, "sync_mark_revoked", json!({})), not_joined);
    }

    #[test]
    fn create_account_and_link_claim_read_the_device_id_then_refuse_another_host() {
        let h = harness();
        assert_eq!(
            invoke(
                &h,
                "sync_create_account",
                json!({ "server": "https://example.org", "deviceName": "Mac" })
            ),
            Err(json!({ "code": "sync.host", "message": HOST }))
        );
        assert!(h.tmp.path().join("device.json").is_file());
        assert_eq!(
            invoke(
                &h,
                "sync_link_claim",
                json!({ "server": "https://example.org", "code": "K7M2Q-9QXD4", "deviceName": "Mac" })
            ),
            Err(json!({ "code": "sync.host", "message": HOST }))
        );
        assert!(!h.tmp.path().join("sync.json").exists());
    }

    #[test]
    fn the_device_names_this_platform_and_channel() {
        let platform = crate::platform::device_platform();
        assert!(["ios", "macos", "linux", "windows"].contains(&platform));
        assert_eq!(
            crate::platform::channel(),
            if cfg!(any(
                target_os = "ios",
                all(target_os = "macos", feature = "store")
            )) {
                "store"
            } else {
                "direct"
            }
        );
    }

    #[cfg(any(
        all(target_os = "macos", feature = "store-sync"),
        not(any(mobile, feature = "store"))
    ))]
    #[test]
    fn share_commands_answer_without_tokens_and_name_an_unknown_share() {
        let h = harness();
        assert_eq!(invoke(&h, "share_list", json!({})), Ok(json!([])));
        assert_eq!(
            invoke(&h, "share_clear_ended_tokens", json!({})),
            Ok(json!(null))
        );
        fs::write(h.tmp.path().join("shares.json"), "{").expect("write");
        let e = invoke(&h, "share_list", json!({})).expect_err("a damaged list");
        assert_eq!(e["code"], "share.corrupt", "{e}");
        assert_eq!(invoke(&h, "share_set_aside", json!({})), Ok(Value::Null));
        assert_eq!(invoke(&h, "share_list", json!({})), Ok(json!([])));
        let membership = json!({
            "server": "https://webboard.rokass.org", "shareId": "s-shareAAAAAA", "plan": "planAAAAAAA",
            "memberId": "memberAAAAA", "deviceId": "deviceAAAAA", "kind": "guest", "role": "viewer", "state": "ended"
        });
        fs::write(
            h.tmp.path().join("shares.json"),
            json!({ "v": 1, "shares": [membership] }).to_string(),
        )
        .expect("write");
        assert_eq!(invoke(&h, "share_list", json!({})), Ok(json!([membership])));
        let ended =
            Err(json!({ "code": "share.ended", "message": "The owner has ended this share." }));
        let id = "s-shareAAAAAA";
        for (cmd, args) in [
            ("share_ticket", json!({ "shareId": id })),
            ("share_view", json!({ "shareId": id })),
            ("share_authors", json!({ "shareId": id })),
            (
                "share_invite",
                json!({ "shareId": id, "ask": { "kind": "person", "name": "Ben", "role": "viewer" } }),
            ),
            (
                "share_invite",
                json!({ "shareId": id, "ask": { "kind": "device" } }),
            ),
            (
                "share_cancel_invite",
                json!({ "shareId": id, "invite": "0123456789abcdef" }),
            ),
            (
                "share_edit_member",
                json!({ "shareId": id, "member": "memberBBBBB", "role": "editor" }),
            ),
            (
                "share_remove_member",
                json!({ "shareId": id, "member": "memberBBBBB" }),
            ),
            (
                "share_remove_device",
                json!({ "shareId": id, "device": "deviceBBBBB" }),
            ),
        ] {
            assert_eq!(invoke(&h, cmd, args), ended.clone(), "{cmd}");
        }
        assert_eq!(
            invoke(&h, "share_authors_held", json!({ "shareId": id })),
            Ok(Value::Null)
        );
        let names = json!({
            "members": [{ "id": "memberAAAAA", "name": "Noor", "removed": false }],
            "authors": [{ "member": "memberAAAAA", "spans": [[2_063_065_126, 12, 5]] }]
        });
        let mut stored = names.clone();
        stored["v"] = json!(1);
        stored["next"] = json!(9);
        fs::write(
            h.tmp.path().join("share-authors-s-shareAAAAAA.json"),
            stored.to_string(),
        )
        .expect("write");
        assert_eq!(
            invoke(&h, "share_authors_held", json!({ "shareId": id })),
            Ok(names)
        );
        assert_eq!(
            invoke(&h, "share_forget", json!({ "shareId": id })),
            Ok(Value::Null)
        );
        let unknown = Err(
            json!({ "code": "share.unknown", "message": "This shared plan is not known on this computer." }),
        );
        assert_eq!(
            invoke(&h, "share_forget", json!({ "shareId": id })),
            unknown.clone()
        );
        assert_eq!(
            invoke(
                &h,
                "share_stage",
                json!({ "shareId": id, "stage": "shared" })
            ),
            unknown
        );
    }

    #[cfg(any(
        all(target_os = "macos", feature = "store-sync"),
        not(any(mobile, feature = "store"))
    ))]
    #[test]
    fn a_reset_deletes_the_names_of_the_plans_this_computer_shared() {
        let h = harness();
        let shared = |id: &str, holder: Value| {
            let mut m = json!({
                "server": "https://webboard.rokass.org", "shareId": id, "plan": "planAAAAAAA",
                "memberId": "memberAAAAA", "deviceId": "deviceAAAAA", "state": "live"
            });
            m.as_object_mut()
                .expect("an object")
                .extend(holder.as_object().expect("an object").clone());
            m
        };
        let shares = json!({ "v": 1, "shares": [
            shared("s-shareAAAAAA", json!({ "kind": "owner", "space": "sp000000000", "stage": "shared" })),
            shared("s-shareBBBBBB", json!({ "kind": "guest", "role": "viewer" }))
        ] });
        let at = |name: &str| h.tmp.path().join(name);
        let names = json!({ "v": 1, "next": 0, "members": [], "authors": [] }).to_string();
        fs::write(at("shares.json"), shares.to_string()).expect("write");
        fs::write(at("share-authors-s-shareAAAAAA.json"), &names).expect("write");
        fs::write(at("share-authors-s-shareBBBBBB.json"), &names).expect("write");
        fs::write(
            at("sync.json"),
            json!({ "server": "https://webboard.rokass.org", "spaceId": "sp000000000", "deviceId": "devA0000000", "deviceName": "Mac", "account": "sp000000000", "revoked": true }).to_string(),
        )
        .expect("write");
        assert_eq!(invoke(&h, "sync_reset", json!({})), Ok(Value::Null));
        assert!(!at("sync.json").exists());
        assert!(!at("share-authors-s-shareAAAAAA.json").exists());
        assert!(at("share-authors-s-shareBBBBBB.json").exists());
        assert_eq!(
            invoke(&h, "share_list", json!({})),
            Ok(shares["shares"].clone())
        );
    }

    #[cfg(any(
        all(target_os = "macos", feature = "store-sync"),
        not(any(mobile, feature = "store"))
    ))]
    #[test]
    fn owner_share_commands_need_a_space_and_a_claim_refuses_another_host() {
        let h = harness();
        let not_joined = Err(json!({ "code": "sync.not_joined", "message": NOT_JOINED }));
        let id = "s-shareAAAAAA";
        assert_eq!(
            invoke(
                &h,
                "share_start",
                json!({ "plan": "planAAAAAAA", "ownerName": "Mira", "deviceName": "Mac" })
            ),
            not_joined.clone()
        );
        assert_eq!(
            invoke(
                &h,
                "share_adopt",
                json!({ "shareId": id, "plan": "planAAAAAAA", "deviceName": "Mac" })
            ),
            not_joined.clone()
        );
        assert_eq!(
            invoke(&h, "share_end", json!({ "shareId": id })),
            not_joined
        );
        assert_eq!(
            invoke(
                &h,
                "share_claim",
                json!({ "server": "https://example.org", "code": "ABCD-EFGH-JKLM", "deviceName": "Mac" })
            ),
            Err(json!({ "code": "share.host", "message": HOST }))
        );
        assert!(!h.tmp.path().join("shares.json").exists());
    }
}
