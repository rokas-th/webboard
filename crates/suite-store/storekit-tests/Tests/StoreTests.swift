import AppKit
import StoreKit
import StoreKitTest
import XCTest
@testable import SuiteStore

private let syncMonth = "org.rokass.webboard.sync.month"
private let syncYear = "org.rokass.webboard.sync.year"
private let suiteMonth = "org.rokass.webboard.suite.month"
private let suiteYear = "org.rokass.webboard.suite.year"
private let otherMonth = "org.example.other.month"
private let linkId = "0F5C1D7E-3B2A-4C6D-8E9F-A0B1C2D3E4F5"

private struct Refusal: Decodable, Error {
    let code: String
    let detail: String
}

private enum Reply<T: Decodable>: Decodable {
    case ok(T)
    case err(Refusal)

    enum Key: String, CodingKey {
        case ok
        case err
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: Key.self)
        if container.contains(.err) {
            self = .err(try container.decode(Refusal.self, forKey: .err))
        } else {
            self = .ok(try container.decode(T.self, forKey: .ok))
        }
    }

    func value() throws -> T {
        switch self {
        case .ok(let value):
            return value
        case .err(let refusal):
            throw refusal
        }
    }
}

private struct Period: Decodable, Equatable {
    let unit: String
    let value: Int
}

private struct StoreProduct: Decodable {
    let id: String
    let name: String
    let displayPrice: String
    let period: Period?
}

private struct Signed: Decodable {
    let jws: String
    let transactionId: UInt64
    let productId: String
}

private struct Purchase: Decodable {
    let outcome: String
    let transaction: Signed?
}

private struct Entitled: Decodable {
    let transactions: [Signed]
    let unverified: Int
}

private struct Status: Decodable {
    let productId: String
    let transactionId: UInt64
    let state: String
    let expiresAt: Int64?
    let revokedAt: Int64?
    let revocationReason: String?
    let willAutoRenew: Bool
    let gracePeriodEndsAt: Int64?
}

private struct Unreadable: Decodable, Equatable {
    let productId: String
    let transactionId: UInt64
    let revokedAt: Int64?
    let field: String
    let value: Int
}

private struct Statuses: Decodable {
    let statuses: [Status]
    let unverified: Int
    let unreadable: [Unreadable]
}

private struct Restored: Decodable {
    let outcome: String
    let entitled: Entitled?
}

private struct Claims: Decodable {
    let productId: String
    let appAccountToken: String?
}

private struct SessionRefused: Error {}

private final class Waiter {
    let continuation: CheckedContinuation<Data, Never>

    init(_ continuation: CheckedContinuation<Data, Never>) {
        self.continuation = continuation
    }
}

private final class Updates: @unchecked Sendable {
    static let shared: Updates = {
        let updates = Updates()
        ss_listen(Unmanaged.passRetained(updates).toOpaque()) { context, json in
            Unmanaged<Updates>.fromOpaque(context!).takeUnretainedValue().append(Data(String(cString: json).utf8))
        }
        return updates
    }()

    private let lock = NSLock()
    private var received: [Data] = []

    private func append(_ json: Data) {
        lock.withLock { received.append(json) }
    }

    var count: Int {
        lock.withLock { received.count }
    }

    func after(_ start: Int) throws -> [Signed] {
        try lock.withLock { Array(received.dropFirst(start)) }
            .map { try JSONDecoder().decode(Reply<Signed>.self, from: $0).value() }
    }
}

@MainActor
final class StoreTests: XCTestCase {
    private var session: SKTestSession!
    private var window: NSWindow!

    override func setUp() async throws {
        let file = try XCTUnwrap(Bundle(for: StoreTests.self).url(forResource: "PlaceholderPrices", withExtension: "storekit"))
        session = try SKTestSession(contentsOf: file)
        session.resetToDefaultState()
        session.disableDialogs = true
        guard session.disableDialogs else {
            throw SessionRefused()
        }
        session.clearTransactions()
        _ = Updates.shared
        window = NSWindow(contentRect: .zero, styleMask: .borderless, backing: .buffered, defer: true)
        window.isReleasedWhenClosed = false
    }

    override func tearDown() async throws {
        let onScreen = try XCTUnwrap(CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]])
        XCTAssertFalse(onScreen.contains { $0[kCGWindowOwnerPID as String] as? pid_t == getpid() })
        session.clearTransactions()
        session.resetToDefaultState()
    }

    private func ask<T: Decodable>(
        _ type: T.Type,
        _ invoke: (UnsafeMutableRawPointer, @escaping ss_callback) -> Void
    ) async throws -> T {
        let json = await withCheckedContinuation { continuation in
            invoke(Unmanaged.passRetained(Waiter(continuation)).toOpaque()) { context, json in
                Unmanaged<Waiter>.fromOpaque(context!).takeRetainedValue()
                    .continuation.resume(returning: Data(String(cString: json).utf8))
            }
        }
        return try JSONDecoder().decode(Reply<T>.self, from: json).value()
    }

    private func products(_ ids: [String]) async throws -> [StoreProduct] {
        let json = String(decoding: try JSONEncoder().encode(ids), as: UTF8.self)
        return try await ask([StoreProduct].self) { ss_products(json, $0, $1) }
    }

    private func purchase(_ id: String, token: String? = linkId) async throws -> Purchase {
        let ui = Unmanaged.passUnretained(window!).toOpaque()
        return try await ask(Purchase.self) { ss_purchase(id, token, ui, $0, $1) }
    }

    private func bought(_ id: String, token: String? = linkId) async throws -> Signed {
        let purchase = try await purchase(id, token: token)
        XCTAssertEqual(purchase.outcome, "purchased")
        return try XCTUnwrap(purchase.transaction)
    }

    private func entitlements() async throws -> Entitled {
        try await ask(Entitled.self) { ss_entitlements($0, $1) }
    }

    private func status(_ ids: [String]) async throws -> Statuses {
        let json = String(decoding: try JSONEncoder().encode(ids), as: UTF8.self)
        return try await ask(Statuses.self) { ss_status(json, $0, $1) }
    }

    private func onlyStatus(_ id: String) async throws -> Status {
        let answer = try await status([syncMonth, syncYear, suiteMonth, suiteYear])
        XCTAssertEqual(answer.unverified, 0)
        XCTAssertEqual(answer.unreadable, [])
        XCTAssertEqual(answer.statuses.map(\.productId), [id])
        return try XCTUnwrap(answer.statuses.first)
    }

    private func claims(_ signed: Signed) throws -> Claims {
        let parts = signed.jws.split(separator: ".")
        XCTAssertEqual(parts.count, 3)
        let payload = try XCTUnwrap(parts.dropFirst().first)
        let base64 = payload.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        let padded = base64.padding(toLength: (base64.count + 3) / 4 * 4, withPad: "=", startingAt: 0)
        return try JSONDecoder().decode(Claims.self, from: XCTUnwrap(Data(base64Encoded: padded)))
    }

    private func now() -> Int64 {
        Int64(Date().timeIntervalSince1970 * 1000)
    }

    private func restore() async throws -> Restored {
        try await ask(Restored.self) { ss_restore($0, $1) }
    }

    private func finish(_ id: UInt64) async throws -> Bool {
        try await ask(Bool.self) { ss_finish(id, $0, $1) }
    }

    private func refusal(_ work: () async throws -> Void) async throws -> Refusal {
        do {
            try await work()
        } catch let refusal as Refusal {
            return refusal
        }
        return try XCTUnwrap(nil, "the bridge did not refuse")
    }

    private func until(_ what: String, seconds: Int = 10, _ holds: () async throws -> Bool) async throws {
        for _ in 0..<seconds * 10 {
            if try await holds() {
                return
            }
            try await Task.sleep(for: .milliseconds(100))
        }
        XCTFail("not reached within \(seconds) s: \(what)")
    }

    func testProductsLoadWithTheFourIds() async throws {
        let ids = [syncMonth, syncYear, suiteMonth, suiteYear]
        let found = Dictionary(uniqueKeysWithValues: try await products(ids + ["org.example.absent"]).map { ($0.id, $0) })
        XCTAssertEqual(Set(found.keys), Set(ids))
        XCTAssertEqual(found[syncMonth]?.period, Period(unit: "month", value: 1))
        XCTAssertEqual(found[syncYear]?.period, Period(unit: "year", value: 1))
        XCTAssertEqual(found[suiteMonth]?.period, Period(unit: "month", value: 1))
        XCTAssertEqual(found[suiteYear]?.period, Period(unit: "year", value: 1))
        XCTAssertTrue(found.values.allSatisfy { !$0.name.isEmpty && !$0.displayPrice.isEmpty })
    }

    func testAPurchaseIsSignedAndCarriesTheLinkId() async throws {
        let signed = try await bought(syncMonth)
        XCTAssertEqual(signed.productId, syncMonth)
        let claims = try claims(signed)
        XCTAssertEqual(claims.productId, syncMonth)
        XCTAssertEqual(claims.appAccountToken?.lowercased(), linkId.lowercased())
    }

    func testAPurchaseWithoutATokenCarriesNone() async throws {
        let signed = try await bought(syncMonth, token: nil)
        let claims = try claims(signed)
        XCTAssertEqual(claims.productId, syncMonth)
        XCTAssertNil(claims.appAccountToken)
    }

    func testATokenThatIsNoUuidIsRefusedAndBuysNothing() async throws {
        for token in ["", "link-0001"] {
            let refused = try await refusal { _ = try await purchase(syncMonth, token: token) }
            XCTAssertEqual(refused.code, "licence.system")
            XCTAssertEqual(refused.detail, "The account's link id \(token) is not a UUID, so it cannot be the purchase's app account token.")
        }
        XCTAssertEqual(session.allTransactions().count, 0)
    }

    func testStatusIsEmptyBeforeAPurchase() async throws {
        let answer = try await status([syncMonth, "org.example.absent"])
        XCTAssertEqual(answer.statuses.count, 0)
        XCTAssertEqual(answer.unverified, 0)
    }

    func testStatusAfterAPurchase() async throws {
        let signed = try await bought(syncMonth, token: nil)
        let held = try await onlyStatus(syncMonth)
        XCTAssertEqual(held.transactionId, signed.transactionId)
        XCTAssertEqual(held.state, "subscribed")
        XCTAssertTrue(held.willAutoRenew)
        let days = Double(try XCTUnwrap(held.expiresAt) - now()) / 86_400_000
        XCTAssertTrue((27...32).contains(days), "\(days) days")
        XCTAssertNil(held.revokedAt)
        XCTAssertNil(held.revocationReason)
        XCTAssertNil(held.gracePeriodEndsAt)
        let other = try await status([suiteYear])
        XCTAssertEqual(other.statuses.count, 0)
    }

    func testAnAskToBuyPurchaseIsUnreadableBesideAValidSubscription() async throws {
        let valid = try await bought(otherMonth, token: nil)
        session.askToBuyEnabled = true
        let purchase = try await purchase(suiteMonth, token: nil)
        XCTAssertEqual(purchase.outcome, "pending")
        _ = try await restore()
        try await assertOnlySuiteMonthIsUnreadable(beside: valid)
        let asked = try XCTUnwrap(session.allTransactions().first { $0.pendingAskToBuyConfirmation })
        try session.declineAskToBuyTransaction(identifier: asked.identifier)
        _ = try await restore()
        try await assertOnlySuiteMonthIsUnreadable(beside: valid)
    }

    private func assertOnlySuiteMonthIsUnreadable(beside valid: Signed) async throws {
        let answer = try await status([suiteMonth, otherMonth])
        XCTAssertEqual(answer.statuses.map(\.productId), [otherMonth])
        XCTAssertEqual(answer.statuses.map(\.transactionId), [valid.transactionId])
        XCTAssertEqual(answer.statuses.map(\.state), ["subscribed"])
        let asked = try XCTUnwrap(answer.unreadable.first)
        XCTAssertNotEqual(asked.transactionId, valid.transactionId)
        XCTAssertEqual(answer.unreadable, [Unreadable(productId: suiteMonth, transactionId: asked.transactionId, revokedAt: nil, field: "state", value: 0)])
        XCTAssertEqual(answer.unverified, 0)
    }

    func testStatusAfterExpiry() async throws {
        _ = try await bought(syncMonth)
        try session.expireSubscription(productIdentifier: syncMonth)
        _ = try await restore()
        let held = try await onlyStatus(syncMonth)
        XCTAssertEqual(held.state, "expired")
        XCTAssertFalse(held.willAutoRenew)
        XCTAssertLessThanOrEqual(try XCTUnwrap(held.expiresAt), now())
        XCTAssertNil(held.revokedAt)
    }

    func testStatusAfterARefund() async throws {
        let signed = try await bought(syncMonth)
        let start = now()
        try session.refundTransaction(identifier: UInt(signed.transactionId))
        _ = try await restore()
        let held = try await onlyStatus(syncMonth)
        XCTAssertEqual(held.transactionId, signed.transactionId)
        XCTAssertEqual(held.state, "revoked")
        XCTAssertTrue((start - 2_000...now() + 2_000).contains(try XCTUnwrap(held.revokedAt)))
        XCTAssertTrue(["developerIssue", "other"].contains(try XCTUnwrap(held.revocationReason)))
    }

    func testStatusWithAutoRenewOff() async throws {
        let signed = try await bought(syncMonth)
        try session.disableAutoRenewForTransaction(identifier: UInt(signed.transactionId))
        _ = try await restore()
        let held = try await onlyStatus(syncMonth)
        XCTAssertEqual(held.state, "subscribed")
        XCTAssertFalse(held.willAutoRenew)
        XCTAssertGreaterThan(try XCTUnwrap(held.expiresAt), now())
    }

    func testStatusInTheGracePeriod() async throws {
        session.shouldEnterBillingRetryOnRenewal = true
        session.billingGracePeriodIsEnabled = true
        session.timeRate = .oneRenewalEveryTenSeconds
        _ = try await bought(syncMonth)
        let before = try await onlyStatus(syncMonth)
        let paid = try XCTUnwrap(before.expiresAt)
        var held: Status?
        try await until("the grace period", seconds: 30) {
            _ = try await restore()
            held = try await onlyStatus(syncMonth)
            return held?.state == "inGracePeriod"
        }
        let grace = try XCTUnwrap(held)
        let end = try XCTUnwrap(grace.gracePeriodEndsAt)
        XCTAssertGreaterThan(end, paid)
        XCTAssertGreaterThan(end, now())
        XCTAssertTrue(grace.willAutoRenew)
        XCTAssertEqual(grace.expiresAt, end)
    }

    func testStatusInBillingRetryWithoutAGracePeriod() async throws {
        session.shouldEnterBillingRetryOnRenewal = true
        session.timeRate = .oneRenewalEveryTenSeconds
        _ = try await bought(syncMonth)
        var held: Status?
        try await until("the billing retry", seconds: 30) {
            _ = try await restore()
            held = try await onlyStatus(syncMonth)
            return held?.state == "inBillingRetry"
        }
        XCTAssertNil(try XCTUnwrap(held).gracePeriodEndsAt)
    }

    func testAnUnverifiedStatusIsCountedAndNotReturned() async throws {
        _ = try await bought(syncMonth)
        try await session.setSimulatedError(.verification(.invalidSignature), forAPI: .verification)
        let answer = try await status([syncMonth])
        XCTAssertEqual(answer.statuses.count, 0)
        XCTAssertEqual(answer.unverified, 1)
    }

    func testAnUnknownStateOrReasonHasNoName() {
        XCTAssertNil(ssState(.init(rawValue: 99)))
        XCTAssertNil(ssRevocationReason(.init(rawValue: 98)))
        XCTAssertEqual(ssRevocationReason(.developerIssue), "developerIssue")
        XCTAssertEqual(ssRevocationReason(.other), "other")
    }

    func testOfTwoStatusesForOneProductTheOneThatEntitlesIsKept() {
        func entry(_ id: UInt64, _ state: SSState, _ end: Int64) -> SSStatus {
            SSStatus(
                productId: syncMonth, transactionId: id, state: state, expiresAt: end, revokedAt: nil,
                revocationReason: nil, willAutoRenew: true, gracePeriodEndsAt: nil
            )
        }
        let own = entry(1, .expired, 900)
        let shared = entry(2, .subscribed, 500)
        let longer = entry(3, .subscribed, 700)
        XCTAssertEqual(ssOnePerProduct([own, shared]).map(\.transactionId), [2])
        XCTAssertEqual(ssOnePerProduct([shared, own]).map(\.transactionId), [2])
        XCTAssertEqual(ssOnePerProduct([longer, shared, own]).map(\.transactionId), [3])
    }

    func testEntitlementsListAPurchase() async throws {
        let before = try await entitlements()
        XCTAssertEqual(before.transactions.count, 0)
        let signed = try await bought(suiteYear)
        let after = try await entitlements()
        XCTAssertEqual(after.transactions.map(\.transactionId), [signed.transactionId])
        XCTAssertEqual(after.transactions.map(\.productId), [suiteYear])
        XCTAssertEqual(after.unverified, 0)
    }

    func testFinishFinishesOnceAndRestoreStillReturnsThePurchase() async throws {
        let signed = try await bought(syncYear)
        let first = try await finish(signed.transactionId)
        XCTAssertTrue(first)
        let second = try await finish(signed.transactionId)
        XCTAssertFalse(second)
        let restored = try await restore()
        XCTAssertEqual(restored.outcome, "synced")
        XCTAssertEqual(restored.entitled?.transactions.map(\.transactionId), [signed.transactionId])
        XCTAssertEqual(restored.entitled?.transactions.first?.jws.isEmpty, false)
    }

    func testAnExpiredSubscriptionIsNoLongerListedAfterARestore() async throws {
        let signed = try await bought(syncMonth)
        let listed = try await entitlements()
        XCTAssertEqual(listed.transactions.map(\.transactionId), [signed.transactionId])
        try session.expireSubscription(productIdentifier: syncMonth)
        let restored = try await restore()
        XCTAssertEqual(restored.outcome, "synced")
        XCTAssertEqual(restored.entitled?.transactions.count, 0)
        let left = try await entitlements()
        XCTAssertEqual(left.transactions.count, 0)
    }

    func testARefundedSubscriptionIsNoLongerListedAfterARestore() async throws {
        let signed = try await bought(syncMonth)
        let listed = try await entitlements()
        XCTAssertEqual(listed.transactions.map(\.transactionId), [signed.transactionId])
        try session.refundTransaction(identifier: UInt(signed.transactionId))
        let restored = try await restore()
        XCTAssertEqual(restored.outcome, "synced")
        XCTAssertEqual(restored.entitled?.transactions.count, 0)
        let left = try await entitlements()
        XCTAssertEqual(left.transactions.count, 0)
    }

    func testEachPurchaseFailureHasItsCode() async throws {
        let offline = StoreKitError.networkError(URLError(.notConnectedToInternet))
        let cases: [(SKTestFailures.Purchase, String)] = [
            (.purchase(.purchaseNotAllowed), "licence.not_allowed"),
            (.purchase(.productUnavailable), "licence.unavailable"),
            (.generic(.notAvailableInStorefront), "licence.unavailable"),
            (.generic(offline), "licence.network"),
            (.generic(.unknown), "licence.system"),
        ]
        for (failure, code) in cases {
            try await session.setSimulatedError(failure, forAPI: .purchase)
            let refused = try await refusal { _ = try await purchase(syncMonth) }
            XCTAssertEqual(refused.code, code, "\(failure): \(refused.detail)")
        }
        let held = try await entitlements()
        XCTAssertEqual(held.transactions.count, 0)
    }

    func testACancelledPurchaseIsAnOutcome() async throws {
        try await session.setSimulatedError(.generic(.userCancelled), forAPI: .purchase)
        let purchase = try await purchase(syncMonth)
        XCTAssertEqual(purchase.outcome, "cancelled")
        XCTAssertNil(purchase.transaction)
    }

    func testAProductTheStoreDoesNotOfferIsUnavailable() async throws {
        let refused = try await refusal { _ = try await purchase("org.example.absent") }
        XCTAssertEqual(refused.code, "licence.unavailable")
    }

    func testEachProductRequestFailureHasItsCode() async throws {
        let cases: [(StoreKitError, String)] = [
            (.notAvailableInStorefront, "licence.unavailable"),
            (.notEntitled, "licence.not_allowed"),
            (.unknown, "licence.system"),
        ]
        for (failure, code) in cases {
            try await session.setSimulatedError(.generic(failure), forAPI: .loadProducts)
            let refused = try await refusal { _ = try await products([syncMonth]) }
            XCTAssertEqual(refused.code, code, "\(failure): \(refused.detail)")
        }
    }

    func testAnUnverifiedPurchaseIsRefusedAndCounted() async throws {
        try await session.setSimulatedError(.verification(.invalidSignature), forAPI: .verification)
        let refused = try await refusal { _ = try await purchase(syncMonth) }
        XCTAssertEqual(refused.code, "licence.unverified")
        let held = try await entitlements()
        XCTAssertEqual(held.transactions.count, 0)
        XCTAssertEqual(held.unverified, 1)
    }

    func testARestoreMapsItsFailures() async throws {
        let cases: [(StoreKitError, String)] = [
            (.notAvailableInStorefront, "licence.unavailable"),
            (.notEntitled, "licence.not_allowed"),
            (.unknown, "licence.system"),
        ]
        for (failure, code) in cases {
            try await session.setSimulatedError(.generic(failure), forAPI: .appStoreSync)
            let refused = try await refusal { _ = try await restore() }
            XCTAssertEqual(refused.code, code, "\(failure): \(refused.detail)")
        }
        try await session.setSimulatedError(.generic(.userCancelled), forAPI: .appStoreSync)
        let cancelled = try await restore()
        XCTAssertEqual(cancelled.outcome, "cancelled")
        XCTAssertNil(cancelled.entitled)
    }

    func testAskToBuyIsPendingAndGrantsNothing() async throws {
        session.askToBuyEnabled = true
        let purchase = try await purchase(suiteMonth)
        XCTAssertEqual(purchase.outcome, "pending")
        XCTAssertNil(purchase.transaction)
        XCTAssertEqual(session.allTransactions().map(\.pendingAskToBuyConfirmation), [true])
        let held = try await entitlements()
        XCTAssertEqual(held.transactions.count, 0)
    }

    func testARefundOfAFinishedPurchaseReachesTheListenerOnARestore() async throws {
        let signed = try await bought(syncYear)
        let finished = try await finish(signed.transactionId)
        XCTAssertTrue(finished)
        let start = Updates.shared.count
        try session.refundTransaction(identifier: UInt(signed.transactionId))
        _ = try await restore()
        try await until("the refund reaches ss_listen") {
            try Updates.shared.after(start).contains {
                $0.productId == syncYear && $0.transactionId == signed.transactionId && !$0.jws.isEmpty
            }
        }
    }

    func testManageIsUnavailableOnTheMac() async throws {
        let ui = Unmanaged.passUnretained(window!).toOpaque()
        let refused = try await refusal { _ = try await ask(String?.self) { ss_manage(ui, $0, $1) } }
        XCTAssertEqual(refused.code, "licence.unavailable")
    }
}
