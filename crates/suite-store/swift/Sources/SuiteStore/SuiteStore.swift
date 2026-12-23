import Foundation
import StoreKit
#if os(iOS)
import UIKit
#else
import AppKit
#endif

public typealias SSCallback = @convention(c) (UnsafeMutableRawPointer?, UnsafePointer<CChar>) -> Void

struct SSFailure: Encodable, Error {
    let code: String
    let detail: String
}

enum SSReply<T: Encodable>: Encodable {
    case ok(T)
    case err(SSFailure)

    enum Key: String, CodingKey {
        case ok
        case err
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: Key.self)
        switch self {
        case .ok(let value):
            try container.encode(value, forKey: .ok)
        case .err(let failure):
            try container.encode(failure, forKey: .err)
        }
    }
}

func ssDeliver<T: Encodable>(_ reply: SSReply<T>, _ context: UnsafeMutableRawPointer?, _ callback: SSCallback) {
    let json: String
    do {
        json = String(decoding: try JSONEncoder().encode(reply), as: UTF8.self)
    } catch {
        let failure = SSReply<String>.err(SSFailure(code: "licence.system", detail: String(describing: error)))
        json = String(decoding: try! JSONEncoder().encode(failure), as: UTF8.self)
    }
    json.withCString { callback(context, $0) }
}

struct SSAnswer: @unchecked Sendable {
    let context: UnsafeMutableRawPointer?
    let callback: SSCallback

    func ok<T: Encodable>(_ value: T) {
        ssDeliver(SSReply.ok(value), context, callback)
    }

    func fail(_ failure: SSFailure) {
        ssDeliver(SSReply<String>.err(failure), context, callback)
    }

    func fail(_ error: Error) {
        fail(ssFailure(error))
    }
}

struct SSView: @unchecked Sendable {
    let pointer: UnsafeMutableRawPointer
}

func ssFailure(_ error: Error) -> SSFailure {
    let detail = "\(String(describing: error)): \(error.localizedDescription)"
    if let failure = error as? SSFailure {
        return failure
    }
    if let purchase = error as? Product.PurchaseError {
        switch purchase {
        case .purchaseNotAllowed:
            return SSFailure(code: "licence.not_allowed", detail: detail)
        case .productUnavailable:
            return SSFailure(code: "licence.unavailable", detail: detail)
        default:
            return SSFailure(code: "licence.system", detail: detail)
        }
    }
    if let store = error as? StoreKitError {
        switch store {
        case .networkError:
            return SSFailure(code: "licence.network", detail: detail)
        case .notAvailableInStorefront:
            return SSFailure(code: "licence.unavailable", detail: detail)
        case .notEntitled:
            return SSFailure(code: "licence.not_allowed", detail: detail)
        default:
            return SSFailure(code: "licence.system", detail: detail)
        }
    }
    if error is URLError {
        return SSFailure(code: "licence.network", detail: detail)
    }
    if error is VerificationResult<Transaction>.VerificationError {
        return SSFailure(code: "licence.unverified", detail: detail)
    }
    return SSFailure(code: "licence.system", detail: detail)
}

struct SSPong: Encodable {
    let echo: String
    let platform: String
}

@_cdecl("ss_ping")
public func ssPing(_ text: UnsafePointer<CChar>, _ context: UnsafeMutableRawPointer?, _ callback: SSCallback) {
    #if os(iOS)
    let platform = "iOS"
    #else
    let platform = "macOS"
    #endif
    ssDeliver(SSReply.ok(SSPong(echo: String(cString: text), platform: platform)), context, callback)
}

struct SSPeriod: Encodable {
    let unit: String
    let value: Int
}

struct SSProduct: Encodable {
    let id: String
    let name: String
    let displayPrice: String
    let period: SSPeriod?
}

struct SSSigned: Encodable {
    let jws: String
    let transactionId: UInt64
    let productId: String
}

struct SSPurchase: Encodable {
    let outcome: String
    let transaction: SSSigned?
}

struct SSEntitled: Encodable {
    let transactions: [SSSigned]
    let unverified: Int
}

enum SSState: String, Encodable {
    case subscribed
    case inGracePeriod
    case inBillingRetry
    case expired
    case revoked

    var rank: Int {
        switch self {
        case .subscribed:
            return 0
        case .inGracePeriod:
            return 1
        case .inBillingRetry:
            return 2
        case .expired:
            return 3
        case .revoked:
            return 4
        }
    }
}

struct SSStatus: Encodable {
    let productId: String
    let transactionId: UInt64
    let state: SSState
    let expiresAt: Int64?
    let revokedAt: Int64?
    let revocationReason: String?
    let willAutoRenew: Bool
    let gracePeriodEndsAt: Int64?
}

enum SSField: String, Encodable {
    case state
    case revocationReason
}

struct SSUnreadable: Encodable {
    let productId: String
    let transactionId: UInt64
    let revokedAt: Int64?
    let field: SSField
    let value: Int
}

struct SSStatuses: Encodable {
    let statuses: [SSStatus]
    let unverified: Int
    let unreadable: [SSUnreadable]
}

struct SSRestored: Encodable {
    let outcome: String
    let entitled: SSEntitled?
}

func ssPeriod(_ period: Product.SubscriptionPeriod) throws -> SSPeriod {
    switch period.unit {
    case .day:
        return SSPeriod(unit: "day", value: period.value)
    case .week:
        return SSPeriod(unit: "week", value: period.value)
    case .month:
        return SSPeriod(unit: "month", value: period.value)
    case .year:
        return SSPeriod(unit: "year", value: period.value)
    @unknown default:
        throw SSFailure(code: "licence.system", detail: "StoreKit named a subscription period unit this app does not know: \(period.unit)")
    }
}

func ssSigned(_ result: VerificationResult<Transaction>) throws -> SSSigned {
    switch result {
    case .verified(let transaction):
        return SSSigned(jws: result.jwsRepresentation, transactionId: transaction.id, productId: transaction.productID)
    case .unverified(let transaction, let error):
        throw SSFailure(
            code: "licence.unverified",
            detail: "StoreKit could not verify transaction \(transaction.id) of \(transaction.productID): \(String(describing: error))"
        )
    }
}

func ssEntitled() async -> SSEntitled {
    var transactions: [SSSigned] = []
    var unverified = 0
    for await result in Transaction.currentEntitlements {
        switch result {
        case .verified(let transaction):
            transactions.append(SSSigned(jws: result.jwsRepresentation, transactionId: transaction.id, productId: transaction.productID))
        case .unverified:
            unverified += 1
        }
    }
    return SSEntitled(transactions: transactions, unverified: unverified)
}

func ssIds(_ ids: UnsafePointer<CChar>) throws -> [String] {
    do {
        return try JSONDecoder().decode([String].self, from: Data(String(cString: ids).utf8))
    } catch {
        throw SSFailure(code: "licence.system", detail: "The product ids are not a JSON list of text: \(error)")
    }
}

func ssMilliseconds(_ date: Date) -> Int64 {
    Int64((date.timeIntervalSince1970 * 1000).rounded())
}

func ssState(_ state: Product.SubscriptionInfo.RenewalState) -> SSState? {
    switch state {
    case .subscribed:
        return .subscribed
    case .inGracePeriod:
        return .inGracePeriod
    case .inBillingRetryPeriod:
        return .inBillingRetry
    case .expired:
        return .expired
    case .revoked:
        return .revoked
    default:
        return nil
    }
}

func ssRevocationReason(_ reason: Transaction.RevocationReason) -> String? {
    switch reason {
    case .developerIssue:
        return "developerIssue"
    case .other:
        return "other"
    default:
        return nil
    }
}

enum SSReading {
    case readable(SSStatus)
    case unreadable([SSUnreadable])
}

func ssSubscription(
    _ state: Product.SubscriptionInfo.RenewalState,
    _ transaction: Transaction,
    _ renewal: Product.SubscriptionInfo.RenewalInfo
) -> SSReading {
    let known = ssState(state)
    let reason = transaction.revocationReason.map { (raw: $0.rawValue, name: ssRevocationReason($0)) }
    let revokedAt = transaction.revocationDate.map(ssMilliseconds)
    let unread = { (field: SSField, value: Int) in
        SSUnreadable(productId: transaction.productID, transactionId: transaction.id, revokedAt: revokedAt, field: field, value: value)
    }
    var unreadable: [SSUnreadable] = []
    if known == nil {
        unreadable.append(unread(.state, state.rawValue))
    }
    if let reason, reason.name == nil {
        unreadable.append(unread(.revocationReason, reason.raw))
    }
    guard let known, unreadable.isEmpty else {
        return .unreadable(unreadable)
    }
    return .readable(SSStatus(
        productId: transaction.productID,
        transactionId: transaction.id,
        state: known,
        expiresAt: transaction.expirationDate.map(ssMilliseconds),
        revokedAt: revokedAt,
        revocationReason: reason?.name,
        willAutoRenew: renewal.willAutoRenew,
        gracePeriodEndsAt: renewal.gracePeriodExpirationDate.map(ssMilliseconds)
    ))
}

func ssOnePerProduct(_ found: [SSStatus]) -> [SSStatus] {
    Dictionary(grouping: found, by: \.productId).values
        .compactMap { $0.max { ($1.state.rank, $0.expiresAt ?? 0) < ($0.state.rank, $1.expiresAt ?? 0) } }
        .sorted { $0.productId < $1.productId }
}

func ssStatuses(_ wanted: Set<String>) async throws -> SSStatuses {
    var groups: Set<String> = []
    for id in wanted {
        if let group = await Transaction.latest(for: id)?.unsafePayloadValue.subscriptionGroupID {
            groups.insert(group)
        }
    }
    var found: [SSStatus] = []
    var unreadable: [SSUnreadable] = []
    var unverified = 0
    for group in groups {
        for status in try await Product.SubscriptionInfo.status(for: group) {
            guard case .verified(let transaction) = status.transaction, case .verified(let renewal) = status.renewalInfo else {
                unverified += 1
                continue
            }
            guard wanted.contains(transaction.productID) else {
                continue
            }
            switch ssSubscription(status.state, transaction, renewal) {
            case .readable(let status):
                found.append(status)
            case .unreadable(let fields):
                unreadable.append(contentsOf: fields)
            }
        }
    }
    return SSStatuses(statuses: ssOnePerProduct(found), unverified: unverified, unreadable: unreadable)
}

@_cdecl("ss_products")
public func ssProducts(_ ids: UnsafePointer<CChar>, _ context: UnsafeMutableRawPointer?, _ callback: SSCallback) {
    let answer = SSAnswer(context: context, callback: callback)
    let wanted: [String]
    do {
        wanted = try ssIds(ids)
    } catch {
        answer.fail(error)
        return
    }
    Task {
        do {
            let products = try await Product.products(for: wanted)
            answer.ok(try products.map { product in
                SSProduct(
                    id: product.id,
                    name: product.displayName,
                    displayPrice: product.displayPrice,
                    period: try product.subscription.map { try ssPeriod($0.subscriptionPeriod) }
                )
            })
        } catch {
            answer.fail(error)
        }
    }
}

@MainActor
func ssPresenter(_ view: SSView) throws -> SSPresenter {
    #if os(iOS)
    let controller = Unmanaged<UIViewController>.fromOpaque(view.pointer).takeUnretainedValue()
    guard let scene = controller.view.window?.windowScene else {
        throw SSFailure(code: "licence.system", detail: "The webview's view controller is in no window scene, so StoreKit has nowhere to show its sheet.")
    }
    return SSPresenter(scene: scene)
    #else
    return SSPresenter(window: Unmanaged<NSWindow>.fromOpaque(view.pointer).takeUnretainedValue())
    #endif
}

#if os(iOS)
struct SSPresenter {
    let scene: UIWindowScene

    @MainActor
    func purchase(_ product: Product, _ options: Set<Product.PurchaseOption>) async throws -> Product.PurchaseResult {
        try await product.purchase(confirmIn: scene, options: options)
    }

    @MainActor
    func manage() async throws {
        if ProcessInfo.processInfo.isiOSAppOnMac {
            throw SSFailure(code: "licence.unavailable", detail: "The App Store has no subscription sheet for an iPhone or iPad app running on a Mac.")
        }
        try await AppStore.showManageSubscriptions(in: scene)
    }
}
#else
struct SSPresenter {
    let window: NSWindow

    @MainActor
    func purchase(_ product: Product, _ options: Set<Product.PurchaseOption>) async throws -> Product.PurchaseResult {
        if #available(macOS 15.2, *) {
            return try await product.purchase(confirmIn: window, options: options)
        }
        return try await product.purchase(options: options)
    }

    @MainActor
    func manage() async throws {
        throw SSFailure(code: "licence.unavailable", detail: "A Mac app manages the subscription on the App Store's subscriptions page.")
    }
}
#endif

func ssOnMain(_ name: String, _ answer: SSAnswer, _ view: UnsafeMutableRawPointer, _ work: @escaping @MainActor (SSPresenter) async throws -> Void) {
    guard Thread.isMainThread else {
        answer.fail(SSFailure(code: "licence.system", detail: "\(name) was called off the main thread, where StoreKit cannot show its sheet."))
        return
    }
    let held = SSView(pointer: view)
    MainActor.assumeIsolated {
        let presenter: SSPresenter
        do {
            presenter = try ssPresenter(held)
        } catch {
            answer.fail(error)
            return
        }
        Task { @MainActor in
            do {
                try await work(presenter)
            } catch {
                answer.fail(error)
            }
        }
    }
}

@_cdecl("ss_purchase")
public func ssPurchase(
    _ id: UnsafePointer<CChar>,
    _ accountToken: UnsafePointer<CChar>?,
    _ ui: UnsafeMutableRawPointer,
    _ context: UnsafeMutableRawPointer?,
    _ callback: SSCallback
) {
    let answer = SSAnswer(context: context, callback: callback)
    let productId = String(cString: id)
    var options: Set<Product.PurchaseOption> = []
    if let accountToken {
        let token = String(cString: accountToken)
        guard let account = UUID(uuidString: token) else {
            answer.fail(SSFailure(code: "licence.system", detail: "The account's link id \(token) is not a UUID, so it cannot be the purchase's app account token."))
            return
        }
        options.insert(.appAccountToken(account))
    }
    ssOnMain("ss_purchase", answer, ui) { [options] presenter in
        guard let product = try await Product.products(for: [productId]).first else {
            throw SSFailure(code: "licence.unavailable", detail: "The App Store does not offer \(productId) in this storefront.")
        }
        let result: Product.PurchaseResult
        do {
            result = try await presenter.purchase(product, options)
        } catch StoreKitError.userCancelled {
            answer.ok(SSPurchase(outcome: "cancelled", transaction: nil))
            return
        }
        switch result {
        case .success(let verification):
            answer.ok(SSPurchase(outcome: "purchased", transaction: try ssSigned(verification)))
        case .pending:
            answer.ok(SSPurchase(outcome: "pending", transaction: nil))
        case .userCancelled:
            answer.ok(SSPurchase(outcome: "cancelled", transaction: nil))
        @unknown default:
            throw SSFailure(code: "licence.system", detail: "StoreKit answered the purchase with an outcome this app does not know: \(result)")
        }
    }
}

@_cdecl("ss_entitlements")
public func ssEntitlements(_ context: UnsafeMutableRawPointer?, _ callback: SSCallback) {
    let answer = SSAnswer(context: context, callback: callback)
    Task {
        answer.ok(await ssEntitled())
    }
}

@_cdecl("ss_status")
public func ssStatus(_ ids: UnsafePointer<CChar>, _ context: UnsafeMutableRawPointer?, _ callback: SSCallback) {
    let answer = SSAnswer(context: context, callback: callback)
    let wanted: [String]
    do {
        wanted = try ssIds(ids)
    } catch {
        answer.fail(error)
        return
    }
    Task {
        do {
            answer.ok(try await ssStatuses(Set(wanted)))
        } catch {
            answer.fail(error)
        }
    }
}

@_cdecl("ss_restore")
public func ssRestore(_ context: UnsafeMutableRawPointer?, _ callback: SSCallback) {
    let answer = SSAnswer(context: context, callback: callback)
    Task {
        do {
            try await AppStore.sync()
        } catch StoreKitError.userCancelled {
            answer.ok(SSRestored(outcome: "cancelled", entitled: nil))
            return
        } catch {
            answer.fail(error)
            return
        }
        answer.ok(SSRestored(outcome: "synced", entitled: await ssEntitled()))
    }
}

@_cdecl("ss_finish")
public func ssFinish(_ transactionId: UInt64, _ context: UnsafeMutableRawPointer?, _ callback: SSCallback) {
    let answer = SSAnswer(context: context, callback: callback)
    Task {
        for await result in Transaction.unfinished {
            switch result {
            case .verified(let transaction) where transaction.id == transactionId:
                await transaction.finish()
                answer.ok(true)
                return
            case .unverified(let transaction, let error) where transaction.id == transactionId:
                answer.fail(SSFailure(
                    code: "licence.unverified",
                    detail: "StoreKit could not verify transaction \(transactionId), so it stays unfinished: \(String(describing: error))"
                ))
                return
            default:
                continue
            }
        }
        answer.ok(false)
    }
}

@_cdecl("ss_manage")
public func ssManage(_ ui: UnsafeMutableRawPointer, _ context: UnsafeMutableRawPointer?, _ callback: SSCallback) {
    let answer = SSAnswer(context: context, callback: callback)
    ssOnMain("ss_manage", answer, ui) { presenter in
        try await presenter.manage()
        answer.ok(String?.none)
    }
}

@_cdecl("ss_listen")
public func ssListen(_ context: UnsafeMutableRawPointer?, _ callback: SSCallback) {
    let answer = SSAnswer(context: context, callback: callback)
    Task.detached {
        for await result in Transaction.updates {
            do {
                answer.ok(try ssSigned(result))
            } catch {
                answer.fail(error)
            }
        }
    }
}
