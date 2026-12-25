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
        case "bars":
            let on = { (name: String) in details[name] as? Bool ?? false }
            screen.showBars(tab: text("tab"), tabs: on("tabs"), back: on("back"), dot: on("dot"))
            return true
        case "menu":
            let number = { (name: String) in details[name] as? Double ?? 0 }
            let groups = (details["groups"] as? [[[String: Any]]] ?? []).map { $0.compactMap(Menu.Item.init) }
            return await screen.menu(groups, title: text("title"), at: CGRect(x: number("x"), y: number("y"), width: number("width"), height: number("height"))) ?? -1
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
            return try await reader.page(of: text("url"), agent: screen.agent)
        case "read":
            return try await reader.text(at: text("url"), agent: screen.agent)
        case "watch":
            return try await reader.watch(link: text("url"), in: screen.view)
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
