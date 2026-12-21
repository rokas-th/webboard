import Foundation

public typealias SSCallback = @convention(c) (UnsafeMutableRawPointer?, UnsafePointer<CChar>) -> Void

struct SSFailure: Encodable {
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
