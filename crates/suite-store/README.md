# suite-store

A Rust interface to StoreKit 2 for the apps of the suite: products, purchase, subscription state, restore. The crate names no product: every call takes the ids from the app. Only the StoreKit tests hold ids, those of the first app and one invented id.

## The trait

```rust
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
```

`AppleStore` implements it. Test code implements it with a fake that answers `Pending::ready(...)`.

`purchase` and `manage` start on the main thread; `Ui` holds the live `NSWindow` (macOS) or `UIViewController` (iOS). `Pending::wait` blocks, so call it on another thread: waiting on the main thread stops StoreKit's sheet. `manage` works on iOS only.

Call `listen` once at launch. It delivers renewals, refunds and purchases approved later. An app without a server calls `finish` itself after it has recorded a purchase; an unfinished transaction comes back at the next launch.

## The account token

| `account_token` | result |
|---|---|
| `None` | the purchase carries no `appAccountToken` |
| `Some(uuid)` | the purchase carries it, and it is in the signed transaction |
| `Some` of anything else, also `Some("")` | refused with `licence.system`; nothing is bought |

## Subscription state

`status(ids)` answers `Statuses { statuses, unverified, unreadable }`:

```json
{
  "statuses": [
    {
      "productId": "org.example.month",
      "transactionId": 2000000000000001,
      "state": "subscribed",
      "expiresAt": 1798761600000,
      "willAutoRenew": true
    }
  ],
  "unverified": 0,
  "unreadable": [
    { "productId": "org.example.other", "transactionId": 9, "field": "state", "value": 0 }
  ]
}
```

That is the bridge's JSON, where an absent date is left out. `Statuses` is also `Serialize`; from Rust an absent date is written as `null`. Dates are milliseconds since 1970.

**Unlock only on a `statuses` entry whose state the app accepts. Never unlock on `entitlements` alone, and never on `unreadable`.**

| field | meaning |
|---|---|
| `state` | `subscribed`, `inGracePeriod`, `inBillingRetry`, `expired`, `revoked` |
| `expiresAt` | end of the current period |
| `revokedAt`, `revocationReason` | set after a refund or revocation; the reason is `developerIssue` or `other`; any other reason, such as the bundle upgrade newer systems report, arrives in `unreadable` with its raw value |
| `willAutoRenew` | false once the customer has turned renewal off |
| `gracePeriodEndsAt` | set only in the grace period, which has to be enabled in App Store Connect |

- Apple counts `subscribed` and `inGracePeriod` as entitled. Decide by `state`, not by comparing `expiresAt` with the clock: in the test session `expiresAt` equals `gracePeriodEndsAt` during the grace period. Whether the App Store does the same is not known.
- An id that was never bought has no entry.
- StoreKit keeps one status for a subscription group, under the product now held. Pass all ids of the group; after a change of plan the old id has no entry.
- With Family Sharing StoreKit can hold two statuses for one product. The entry is the one with the best state, in the order of the table, then the later end.
- A status whose transaction or renewal info fails verification is left out and counted in `unverified`.
- A subscription with a state or revocation reason this crate does not know is only in `unreadable`, never in `statuses`. `field` is `state` or `revocationReason`, `value` the raw number from StoreKit. The entry also names its `transactionId` and, when StoreKit gives one, `revokedAt`: a transaction an app counts that turns up here with `revokedAt` was refunded or revoked for a reason this crate cannot name. The other subscriptions are answered as usual.
- In the local test service an Ask to Buy purchase that is pending or declined is, after a restore, in `unreadable` with the state 0, which the SDK does not name. `entitlements` lists the same purchase as verified. Check the behaviour in the sandbox before a release.
- Offline behaviour is not covered by the tests. An error from StoreKit is returned, not turned into an empty answer.

## Errors

`Error::Store { code, detail }` has one of `licence.not_allowed`, `licence.unavailable`, `licence.network`, `licence.unverified`, `licence.system`. A cancelled purchase or restore is an outcome, not an error.

## Building

Pin the dependency to a commit:

```toml
[target.'cfg(target_vendor = "apple")'.dependencies]
suite-store = { git = "https://github.com/rokas-th/webboard", rev = "<commit>" }
```

`AppleStore` always exists on iOS. On macOS it needs the feature `macos`; without it the crate has the types and the trait only and builds no Swift. The feature does nothing on other systems.

`build.rs` compiles the Swift package in `swift/` with `swift-rs` and links it statically. This needs a Mac with Xcode and the SDK 27 or later. The minimum systems are macOS 15.0 and iOS 27.0, set in both `build.rs` and `swift/Package.swift`.

On macOS the app's own `build.rs` has to add the path of the Swift runtime, because a dependency cannot set it for the final binary:

```rust
println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
```

An iOS app built through an Xcode project links `StoreKit.framework` there.

## Tests

```sh
cargo test -p suite-store --features macos --no-fail-fast
xcodebuild test -project crates/suite-store/storekit-tests/StoreTests.xcodeproj -scheme StoreTests -destination "platform=macOS"
```

The second command runs the C functions against a local StoreKit test session, with the products in `storekit-tests/Tests/PlaceholderPrices.storekit`. It needs no simulator, no account and no network, and opens no window. A change to a `@_cdecl` function in `SuiteStore.swift` also goes into `storekit-tests/Tests/SuiteStoreBridge.h` and the `extern "C"` block in `src/lib.rs`.
