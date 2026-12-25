import UIKit
import WebKit

/// What the pages can ask the app for: call() in web/js/native.js.
@MainActor
final class Bridge: NSObject, WKScriptMessageHandlerWithReply {
    private weak var screen: WebScreen?
    private let google = GoogleSignIn()
    private let reader = Reader()

    init(screen: WebScreen) {
        self.screen = screen
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.protocol == Pages.scheme,
              let details = message.body as? [String: Any], let what = details["what"] as? String else { return replyHandler(nil, "unknown") }
        Task {
            do { replyHandler(try await answer(what, details), nil) } catch let problem as Problem { replyHandler(nil, problem.rawValue) } catch { replyHandler(nil, "failed") }
        }
    }

    static func note(_ s: String) {
        let f = URL(fileURLWithPath: "/tmp/clip.log")
        if !FileManager.default.fileExists(atPath: f.path) { try? Data().write(to: f) }
        if let h = try? FileHandle(forWritingTo: f) { h.seekToEndOfFile(); h.write(Data((s + "\n").utf8)); try? h.close() }
    }
    private static func log(_ what: String, _ work: () async throws -> [String: Any]) async throws -> [String: Any] {
        let start = Date()
        do { let r = try await work(); note("\(what) \(Int(Date().timeIntervalSince(start)))s \(String(data: (try? JSONSerialization.data(withJSONObject: r)) ?? Data(), encoding: .utf8)!)"); return r } catch { note("\(what) FAILED \(error)"); throw error }
    }

    private func answer(_ what: String, _ details: [String: Any]) async throws -> Any? {
        guard let screen else { throw Problem.failed }
        let text = { (name: String) in details[name] as? String ?? "" }
        switch what {
        case "tick":
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            return true
        case "theme":
            guard let color = UIColor(hex: text("color")) else { throw Problem.failed }
            screen.show(color: color, dark: details["dark"] as? Bool ?? true)
            return true
        case "open":
            guard let url = URL(string: text("url")) else { throw Problem.failed }
            screen.openOutside(url)
            return true
        case "share":
            guard let url = URL(string: text("url")) else { throw Problem.failed }
            return await screen.share(text("text").isEmpty ? [url] : ["\(text("text"))\n\(text("url"))"])
        case "file":
            guard let data = Data(base64Encoded: text("data")) else { throw Problem.failed }
            let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
            defer { try? FileManager.default.removeItem(at: folder) }
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let file = folder.appendingPathComponent((text("name") as NSString).lastPathComponent)
            try data.write(to: file)
            return await screen.share([file])
        case "page":
            do { let p = try await reader.page(of: text("url"), agent: screen.agent); Self.note("PAGE \(text("url")) \(p.count) og:\(p.contains("og:title")) data:\(p.contains("__UNIVERSAL_DATA"))"); return p } catch { Self.note("PAGE \(text("url")) \(error)"); throw error }
        case "read":
            do { let p = try await reader.text(at: text("url"), agent: screen.agent); Self.note("READ \(text("url").prefix(60)) \(p.prefix(1500))"); return p } catch { Self.note("READ \(text("url").prefix(60)) \(error)"); throw error }
        case "watch":
            return try await Self.log("watch " + text("url")) { try await self.reader.watch(link: text("url"), in: screen.view) }
        case "pick":
            return try await reader.choose(over: screen)
        case "google":
            return try await google.signIn(client: text("client"), scope: text("scope"), nonce: text("nonce"), email: text("email"), over: screen.view.window)
        default:
            throw Problem.failed
        }
    }
}

/// The words web/js/account.js and web/js/views/clip.js know.
enum Problem: String, Error {
    case cancelled, offline, unreadable, failed
}

extension UIColor {
    /// "#0e0e10"
    convenience init?(hex: String) {
        guard hex.hasPrefix("#"), hex.count == 7, let n = Int(hex.dropFirst(), radix: 16) else { return nil }
        self.init(red: CGFloat(n >> 16 & 255) / 255, green: CGFloat(n >> 8 & 255) / 255, blue: CGFloat(n & 255) / 255, alpha: 1)
    }
}
