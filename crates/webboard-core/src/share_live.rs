use std::env;
use std::sync::Arc;

use reqwest::header::{AUTHORIZATION, CONNECTION, UPGRADE};
use reqwest::{Response, StatusCode, Upgraded};
use serde_json::{json, Value};
use tempfile::TempDir;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::time::{timeout, Duration};

use crate::share::{
    Holder, InviteAsk, InviteCode, InviteKind, MemberEdit, MemberState, Membership, ShareClient,
    ShareRole, ShareStage, ShareState,
};
use crate::sync::{http_client, Device, MemoryTokens, Provider, SyncClient, SyncError, TokenStore};

const BAD_CODE: &str =
    "The invitation code is wrong, used, cancelled or expired. Ask for a new one.";
const ACCESS_ENDED: &str = "Your access to this shared plan has ended.";
const DEVICE_REMOVED: &str = "This device was removed from the shared plan.";
const ENDED: &str = "The owner has ended this share.";
const NOT_OWNER: &str = "Only the owner of the shared plan may do this.";

fn setting(name: &str) -> String {
    env::var(name).unwrap_or_else(|e| panic!("{name}: {e}"))
}

fn server() -> String {
    let address = setting("WEBBOARD_LOCAL_WORKER");
    let port = address
        .strip_prefix("http://127.0.0.1:")
        .unwrap_or_else(|| panic!("WEBBOARD_LOCAL_WORKER is not http://127.0.0.1:<port>"));
    port.parse::<u16>()
        .unwrap_or_else(|e| panic!("WEBBOARD_LOCAL_WORKER has no port: {e}"));
    address
}

fn refused<T>(code: &'static str, message: &str) -> Result<T, SyncError> {
    Err(SyncError::new(code, message))
}

fn person(name: &str, role: ShareRole) -> InviteAsk {
    InviteAsk::Person {
        name: name.into(),
        role,
    }
}

struct Computer {
    _home: TempDir,
    name: &'static str,
    tokens: Arc<MemoryTokens>,
    space: SyncClient,
    shares: ShareClient,
}

impl Computer {
    fn new(name: &'static str) -> Self {
        let home = TempDir::new().expect("temp dir");
        let tokens = Arc::new(MemoryTokens::new());
        let http = || http_client().expect("http client");
        Self {
            name,
            space: SyncClient::new(home.path().to_path_buf(), tokens.clone(), http()),
            shares: ShareClient::new(home.path().to_path_buf(), tokens.clone(), http()),
            tokens,
            _home: home,
        }
    }

    async fn owner(name: &'static str, device: &str) -> Self {
        let computer = Self::new(name);
        computer
            .space
            .setup(&server(), &setting("WEBBOARD_LOCAL_SECRET"), device, name)
            .await
            .expect("set up the space");
        computer
    }

    async fn guest(name: &'static str, code: &InviteCode) -> (Self, Membership) {
        let computer = Self::new(name);
        let membership = computer.claim(&code.code).await.expect("claim");
        (computer, membership)
    }

    async fn claim(&self, code: &str) -> Result<Membership, SyncError> {
        self.shares.claim(&server(), code, self.name).await
    }

    async fn share(&self, plan: &str) -> Membership {
        self.shares
            .start(&self.space, plan, "Mira", self.name)
            .await
            .expect("share the plan")
    }

    async fn invite(&self, share: &str, name: &str, role: ShareRole) -> InviteCode {
        self.shares
            .invite(share, &person(name, role))
            .await
            .expect("invite")
    }

    async fn space_token(&self) -> String {
        let space = self
            .space
            .status()
            .await
            .expect("status")
            .space
            .expect("a space");
        self.token(&space.space_id).expect("a space token")
    }

    fn token(&self, id: &str) -> Option<String> {
        self.tokens.get(id).expect("read the memory token")
    }

    async fn stored(&self) -> Membership {
        let mut shares = self.shares.list().await.expect("list");
        assert_eq!(shares.len(), 1);
        shares.remove(0)
    }

    async fn connect(&self, membership: &Membership) -> Response {
        let ticket = self
            .shares
            .ticket(&membership.share_id)
            .await
            .expect("ticket");
        assert!(ticket.expires_at > 0);
        let response = open_room(membership, &ticket.ticket).await;
        assert_eq!(response.status(), StatusCode::SWITCHING_PROTOCOLS);
        response
    }

    async fn write(&self, membership: &Membership, client: u8) -> Upgraded {
        let mut room = self
            .connect(membership)
            .await
            .upgrade()
            .await
            .expect("the open room");
        let update = [
            &[1, 1, client, 0, 40, 1, 5][..],
            b"probe",
            &[1, client, 1, 119, 4],
            b"Dome",
            &[0],
        ]
        .concat();
        let size = u8::try_from(update.len()).expect("a short change");
        let message = [&[0, 2, size][..], &update].concat();
        let head = [0x82, 0x80 | (size + 3), 0, 0, 0, 0];
        room.write_all(&[&head[..], &message].concat())
            .await
            .expect("send the change");
        room.flush().await.expect("send the change");
        let mut answer = Vec::new();
        while answer != message {
            let read = async {
                let mut head = [0; 2];
                room.read_exact(&mut head).await?;
                assert!(head[0] == 0x82 && head[1] < 126, "{head:?}");
                answer = vec![0; usize::from(head[1])];
                room.read_exact(&mut answer).await
            };
            timeout(Duration::from_secs(10), read)
                .await
                .expect("the change comes back")
                .expect("read the room");
        }
        room
    }

    async fn names(&self, share: &str) -> Value {
        json!(self.shares.authors(share).await.expect("names"))
    }
}

async fn open_room(membership: &Membership, ticket: &str) -> Response {
    reqwest::Client::new()
        .get(format!(
            "{}/parties/room/{}.{}",
            server(),
            membership.share_id,
            membership.plan
        ))
        .query(&[("ticket", ticket)])
        .header(CONNECTION, "Upgrade")
        .header(UPGRADE, "websocket")
        .header("Sec-WebSocket-Version", "13")
        .header("Sec-WebSocket-Key", "dGhlIHNhbXBsZSBub25jZQ==")
        .send()
        .await
        .expect("reach the room")
}

#[tokio::test]
#[ignore = "needs a local Worker: see WEBBOARD_LOCAL_WORKER"]
async fn an_owner_sets_up_a_space_shares_a_plan_and_reads_it() {
    let plan = "planOwnAAAA";
    let stranger = Computer::new("Mac");
    assert_eq!(
        stranger
            .space
            .setup(&server(), "not the secret", "devOwnBBBBB", "Mac")
            .await,
        refused("sync.unauthorized", "The setup secret is not correct.")
    );
    let mac = Computer::owner("Mac", "devOwnAAAAA").await;
    let first = mac.share(plan).await;
    let space = mac.space.status().await.expect("status").space.expect("in");
    assert_eq!(
        first.holder,
        Holder::Owner {
            space: space.space_id,
            stage: ShareStage::Filling
        }
    );
    assert_eq!((first.plan.as_str(), first.state), (plan, ShareState::Live));
    let view = mac.shares.view(&first.share_id).await.expect("view");
    assert_eq!((view.plan.as_str(), view.role), (plan, ShareRole::Owner));
    assert_eq!(view.invites, Some(vec![]));
    let [owner] = view.members.as_slice() else {
        panic!("{:?}", view.members);
    };
    assert_eq!(
        (&owner.id, owner.name.as_str(), owner.role, owner.removed),
        (&first.member_id, "Mira", ShareRole::Owner, false)
    );
    let [device] = owner.devices.as_slice() else {
        panic!("{:?}", owner.devices);
    };
    assert_eq!(
        (&device.id, device.name.as_str()),
        (&first.device_id, "Mac")
    );

    let answer = reqwest::Client::new()
        .post(format!("{}/v1/shares", server()))
        .header(AUTHORIZATION, format!("Bearer {}", mac.space_token().await))
        .json(&json!({ "plan": plan, "ownerName": "Mira", "deviceName": "Mac" }))
        .send()
        .await
        .expect("share again");
    assert_eq!(answer.status(), StatusCode::CONFLICT);
    assert_eq!(
        answer.json::<Value>().await.expect("json"),
        json!({ "error": "already_shared", "message": "This plan is already shared.", "shareId": first.share_id })
    );

    let before = mac.token(&first.share_id);
    let again = mac.share(plan).await;
    assert_eq!(
        (&again.share_id, &again.member_id),
        (&first.share_id, &first.member_id)
    );
    assert_ne!(again.device_id, first.device_id);
    assert_ne!(mac.token(&first.share_id), before);
    assert_eq!(mac.stored().await, again);
    let view = mac.shares.view(&first.share_id).await.expect("view");
    assert_eq!(view.members[0].devices.len(), 1);
    assert_eq!(view.members[0].devices[0].id, again.device_id);
}

#[tokio::test]
#[ignore = "needs a local Worker: see WEBBOARD_LOCAL_WORKER"]
async fn a_sixth_live_invite_is_refused_until_one_is_cancelled() {
    let mac = Computer::owner("Mac", "devInvAAAAA").await;
    let share = mac.share("planInvAAAA").await.share_id;
    let editor = mac.invite(&share, "Ben", ShareRole::Editor).await;
    let viewer = mac.invite(&share, "Ada", ShareRole::Viewer).await;
    for name in ["Cleo", "Dov", "Edda"] {
        mac.invite(&share, name, ShareRole::Viewer).await;
    }
    let sixth = person("Finn", ShareRole::Editor);
    assert_eq!(
        mac.shares.invite(&share, &sixth).await,
        refused("share.limit", "This shared plan already has 5 open invitations. Use one, cancel one or wait until one expires.")
    );
    let open = mac
        .shares
        .view(&share)
        .await
        .expect("view")
        .invites
        .expect("invites");
    assert_eq!(open.len(), 5);
    for (code, name, role) in [
        (&editor, "Ben", ShareRole::Editor),
        (&viewer, "Ada", ShareRole::Viewer),
    ] {
        let shown = open.iter().find(|i| i.id == code.id).expect("listed");
        assert_eq!(
            (shown.kind, shown.role, shown.name.as_deref()),
            (InviteKind::Person, Some(role), Some(name))
        );
        assert_eq!((&shown.member, shown.expires_at), (&None, code.expires_at));
    }
    assert_eq!(mac.shares.cancel_invite(&share, &viewer.id).await, Ok(()));
    assert_eq!(
        mac.shares.cancel_invite(&share, &viewer.id).await,
        refused(
            "share.not_found",
            "There is no open invitation with this id."
        )
    );
    assert_eq!(
        Computer::new("Laptop").claim(&viewer.code).await,
        refused("share.bad_code", BAD_CODE)
    );
    mac.shares
        .invite(&share, &sixth)
        .await
        .expect("a free place");
}

#[tokio::test]
#[ignore = "needs a local Worker: see WEBBOARD_LOCAL_WORKER"]
async fn a_guest_without_a_space_claims_a_code_once() {
    let mac = Computer::owner("Mac", "devClaAAAAA").await;
    let share = mac.share("planClaAAAA").await.share_id;
    let code = mac.invite(&share, "Ben", ShareRole::Editor).await;
    let (laptop, joined) = Computer::guest("Laptop", &code).await;
    assert_eq!(
        (joined.server.as_str(), &joined.share_id, joined.state),
        (server().as_str(), &share, ShareState::Live)
    );
    assert_eq!(joined.plan, "planClaAAAA");
    assert_eq!(
        joined.holder,
        Holder::Guest {
            role: ShareRole::Editor,
            owner_name: None
        }
    );
    assert_eq!(laptop.stored().await, joined);
    let token = laptop.token(&share).expect("a share token");
    assert!(token.starts_with(&format!("{share}.")));
    assert_eq!(laptop.space.status().await.expect("status").space, None);

    let other = Computer::new("Desktop");
    assert_eq!(
        other.claim(&code.code).await,
        refused("share.bad_code", BAD_CODE)
    );
    for _ in 0..5 {
        assert_eq!(
            other.claim("0000-0000-0000").await,
            refused("share.bad_code", BAD_CODE)
        );
    }
    assert_eq!(
        other.claim("0000-0000-0000").await,
        refused(
            "share.rate_limited",
            "Too many wrong invitation codes. Try again in 10 minutes."
        )
    );
    assert_eq!(other.shares.list().await, Ok(vec![]));
    assert_eq!(other.token(&share), None);
}

#[tokio::test]
#[ignore = "needs a local Worker: see WEBBOARD_LOCAL_WORKER"]
async fn tickets_of_every_role_open_the_share_room_once() {
    let mac = Computer::owner("Mac", "devTicAAAAA").await;
    let owned = mac.share("planTicAAAA").await;
    let editor = mac.invite(&owned.share_id, "Ben", ShareRole::Editor).await;
    let viewer = mac.invite(&owned.share_id, "Ada", ShareRole::Viewer).await;
    let (laptop, edits) = Computer::guest("Laptop", &editor).await;
    let (desktop, reads) = Computer::guest("Desktop", &viewer).await;
    mac.connect(&owned).await;
    laptop.connect(&edits).await;
    desktop.connect(&reads).await;

    let view = desktop.shares.view(&reads.share_id).await.expect("view");
    assert_eq!((view.role, view.invites), (ShareRole::Viewer, None));
    assert_eq!(
        desktop.stored().await.holder,
        Holder::Guest {
            role: ShareRole::Viewer,
            owner_name: Some("Mira".into())
        }
    );
    assert_eq!(
        laptop
            .shares
            .view(&edits.share_id)
            .await
            .expect("view")
            .role,
        ShareRole::Editor
    );
    assert_eq!(
        laptop
            .shares
            .invite(&edits.share_id, &person("Cleo", ShareRole::Viewer))
            .await,
        refused("share.not_owner", NOT_OWNER)
    );

    let ticket = desktop
        .shares
        .ticket(&reads.share_id)
        .await
        .expect("ticket")
        .ticket;
    let once = open_room(&reads, &ticket).await;
    assert_eq!(once.status(), StatusCode::SWITCHING_PROTOCOLS);
    let twice = open_room(&reads, &ticket).await;
    assert_eq!(twice.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(
        twice.json::<Value>().await.expect("json"),
        json!({ "error": "unauthorized", "message": "The connection ticket is unknown, used or expired. Connect again." })
    );
}

#[tokio::test]
#[ignore = "needs a local Worker: see WEBBOARD_LOCAL_WORKER"]
async fn a_guest_adds_and_removes_a_second_computer() {
    let mac = Computer::owner("Mac", "devDevAAAAA").await;
    let share = mac.share("planDevAAAA").await.share_id;
    assert_eq!(
        mac.shares.invite(&share, &InviteAsk::Device).await,
        refused("share.owner_device", "The owner opens the shared plan on every device in their own sync space. No code is needed.")
    );
    let invite = mac.invite(&share, "Ben", ShareRole::Editor).await;
    let (laptop, first) = Computer::guest("Laptop", &invite).await;
    let code = laptop
        .shares
        .invite(&share, &InviteAsk::Device)
        .await
        .expect("a device code");
    let (desktop, second) = Computer::guest("Desktop", &code).await;
    assert_eq!(second.member_id, first.member_id);
    assert_ne!(second.device_id, first.device_id);
    assert_eq!(
        second.holder,
        Holder::Guest {
            role: ShareRole::Editor,
            owner_name: None
        }
    );
    let view = mac.shares.view(&share).await.expect("view");
    let ben = view
        .members
        .iter()
        .find(|m| m.id == first.member_id)
        .expect("Ben");
    let names: Vec<&str> = ben.devices.iter().map(|d| d.name.as_str()).collect();
    assert_eq!((view.members.len(), names), (2, vec!["Laptop", "Desktop"]));

    let _open = desktop.connect(&second).await;
    assert_eq!(
        laptop.shares.remove_device(&share, &second.device_id).await,
        Ok(())
    );
    assert_eq!(
        desktop.shares.ticket(&share).await,
        refused("share.revoked", DEVICE_REMOVED)
    );
    assert_eq!(desktop.stored().await.state, ShareState::DeviceRemoved);
    assert_eq!(desktop.token(&share), None);
    laptop.connect(&first).await;
}

#[tokio::test]
#[ignore = "needs a local Worker: see WEBBOARD_LOCAL_WORKER"]
async fn a_second_owner_computer_joins_with_either_code_and_adopts_the_share() {
    let mac = Computer::owner("Mac", "devAdoAAAAA").await;
    let owned = mac.share("planAdoAAAA").await;
    let laptop = Computer::new("Laptop");
    let pairing = mac.space.pair_code().await.expect("pairing code").code;
    let link = mac.space.link_code().await.expect("link code").code;
    let lengths = [&pairing, &link].map(|c| c.replace('-', "").len());
    assert_eq!(lengths, [8, 10]);
    let device = Device::webboard("devAdoBBBBB", "Laptop", "macos", "store");
    let crossed = [
        laptop.space.link_claim(&server(), &pairing, &device).await,
        laptop
            .space
            .pair_join(&server(), &link, &device.id, &device.name)
            .await,
    ];
    assert_eq!(
        crossed.map(|r| r.map_err(|e| e.code)),
        [Err("sync.bad_code"), Err("sync.bad_code")]
    );
    let paired = laptop
        .space
        .pair_join(&server(), &pairing, &device.id, &device.name)
        .await
        .expect("join by pairing code");
    let space = laptop
        .space
        .link_claim(&server(), &link, &device)
        .await
        .expect("join by link code");
    assert_eq!(paired, space);
    let own = mac.space.status().await.expect("status").space.expect("in");
    assert_eq!(space.space_id, own.space_id);
    assert_eq!((&space.account, &space.link_id), (&None, &None));
    assert!(!space.sync_off);
    let restarted = SyncClient::new(
        laptop._home.path().to_path_buf(),
        laptop.tokens.clone(),
        http_client().expect("http client"),
    );
    let status = restarted.status().await.expect("status after a restart");
    assert_eq!(status.space.as_ref(), Some(&space));
    assert!(!status.revoked);
    let held = restarted.entitlement().await.expect("entitlement");
    assert_eq!(held.sources.len(), 1);
    assert_eq!(held.sources[0].provider, Provider::Owner);
    assert_eq!(restarted.turn_on().await.expect("turn on"), space);
    let refused = restarted.delete_account().await.expect_err("no account");
    assert_eq!(
        refused.message,
        "Server answered 400 bad_request: The original sync space cannot be deleted."
    );
    restarted.ticket(&owned.plan).await.expect("a ticket");
    let adopted = laptop
        .shares
        .adopt(&laptop.space, &owned.share_id, &owned.plan, "Laptop")
        .await
        .expect("adopt");
    assert_eq!(adopted.member_id, owned.member_id);
    assert_ne!(adopted.device_id, owned.device_id);
    assert_eq!(
        adopted.holder,
        Holder::Owner {
            space: space.space_id,
            stage: ShareStage::Shared
        }
    );
    mac.connect(&owned).await;
    laptop.connect(&adopted).await;
    let view = laptop.shares.view(&owned.share_id).await.expect("view");
    let names: Vec<&str> = view.members[0]
        .devices
        .iter()
        .map(|d| d.name.as_str())
        .collect();
    assert_eq!(
        (view.role, view.members.len(), names),
        (ShareRole::Owner, 1, vec!["Mac", "Laptop"])
    );
}

#[tokio::test]
#[ignore = "needs a local Worker: see WEBBOARD_LOCAL_WORKER"]
async fn a_rename_and_a_new_role_reach_the_guest_at_its_next_read() {
    let mac = Computer::owner("Mac", "devRolAAAAA").await;
    let share = mac.share("planRolAAAA").await.share_id;
    let invite = mac.invite(&share, "Ben", ShareRole::Editor).await;
    let (laptop, joined) = Computer::guest("Laptop", &invite).await;
    let _open = laptop.connect(&joined).await;
    let member = joined.member_id.as_str();
    let state = |name: &str, role| MemberState {
        member_id: member.into(),
        name: name.into(),
        role,
    };
    let rename = MemberEdit {
        name: Some("Ben Adeyemi".into()),
        role: None,
    };
    assert_eq!(
        mac.shares.edit_member(&share, member, &rename).await,
        Ok(state("Ben Adeyemi", ShareRole::Editor))
    );
    let demote = MemberEdit {
        name: None,
        role: Some(ShareRole::Viewer),
    };
    assert_eq!(
        mac.shares.edit_member(&share, member, &demote).await,
        Ok(state("Ben Adeyemi", ShareRole::Viewer))
    );
    let view = laptop.shares.view(&share).await.expect("view");
    let me = view
        .members
        .iter()
        .find(|m| m.id == member)
        .expect("the guest");
    assert_eq!(
        (view.role, me.name.as_str(), me.role),
        (ShareRole::Viewer, "Ben Adeyemi", ShareRole::Viewer)
    );
    assert_eq!(
        laptop.stored().await.holder,
        Holder::Guest {
            role: ShareRole::Viewer,
            owner_name: Some("Mira".into())
        }
    );
    assert_eq!(
        laptop.shares.edit_member(&share, member, &rename).await,
        refused("share.not_owner", NOT_OWNER)
    );
}

#[tokio::test]
#[ignore = "needs a local Worker: see WEBBOARD_LOCAL_WORKER"]
async fn a_removed_guest_loses_the_token_and_keeps_the_membership_and_the_name() {
    let mac = Computer::owner("Mac", "devRemAAAAA").await;
    let owned = mac.share("planRemAAAA").await;
    let share = owned.share_id.clone();
    let invite = mac.invite(&share, "Ben", ShareRole::Editor).await;
    let (laptop, joined) = Computer::guest("Laptop", &invite).await;
    let named = |removed: bool, authors: Value| {
        json!({
            "members": [
                { "id": owned.member_id, "name": "Mira", "removed": false },
                { "id": joined.member_id, "name": "Ben", "removed": removed },
            ],
            "authors": authors,
        })
    };
    let _filled = mac.write(&owned, b'M').await;
    assert_eq!(mac.names(&share).await, named(false, json!([])));
    let _open = laptop.write(&joined, b'B').await;
    let written = json!([{ "member": joined.member_id, "spans": [[b'B', 0, 1]] }]);
    let told = mac.names(&share).await;
    assert_eq!(told, named(false, written.clone()));
    assert_eq!(laptop.names(&share).await, told);
    assert_eq!(
        mac.shares.remove_member(&share, &joined.member_id).await,
        Ok(())
    );
    assert_eq!(
        laptop.shares.ticket(&share).await,
        refused("share.access_ended", ACCESS_ENDED)
    );
    assert_eq!(
        laptop.stored().await,
        Membership {
            state: ShareState::Removed,
            ..joined.clone()
        }
    );
    assert_eq!(laptop.token(&share), None);
    assert_eq!(
        laptop.shares.view(&share).await,
        refused("share.access_ended", ACCESS_ENDED)
    );
    let view = mac.shares.view(&share).await.expect("view");
    let ben = view
        .members
        .iter()
        .find(|m| m.id == joined.member_id)
        .expect("Ben");
    assert!(ben.removed && ben.devices.is_empty(), "{ben:?}");
    assert_eq!(mac.names(&share).await, named(true, written));
}

#[tokio::test]
#[ignore = "needs a local Worker: see WEBBOARD_LOCAL_WORKER"]
async fn an_ended_share_tells_everyone_and_the_plan_can_be_shared_anew() {
    let plan = "planEndAAAA";
    let mac = Computer::owner("Mac", "devEndAAAAA").await;
    let owned = mac.share(plan).await;
    let share = owned.share_id.as_str();
    let invite = mac.invite(share, "Ben", ShareRole::Editor).await;
    let unused = mac.invite(share, "Ada", ShareRole::Viewer).await;
    let (laptop, joined) = Computer::guest("Laptop", &invite).await;
    let _open = laptop.connect(&joined).await;
    mac.shares
        .stage(share, ShareStage::Ending)
        .await
        .expect("stage");
    assert_eq!(mac.shares.end(&mac.space, share).await, Ok(()));
    assert_eq!(
        laptop.shares.ticket(share).await,
        refused("share.ended", ENDED)
    );
    assert_eq!(
        laptop.stored().await,
        Membership {
            state: ShareState::Ended,
            ..joined
        }
    );
    assert_eq!(laptop.token(share), None);
    assert_eq!(
        Computer::new("Desktop").claim(&unused.code).await,
        refused("share.ended", ENDED)
    );
    assert_eq!(mac.shares.end(&mac.space, share).await, Ok(()));
    assert_eq!(mac.shares.forget(share).await, Ok(()));

    let anew = mac.share(plan).await;
    assert_ne!(anew.share_id, owned.share_id);
    assert_eq!(mac.stored().await, anew);
    mac.connect(&anew).await;
}
