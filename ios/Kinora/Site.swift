import UIKit
import WebKit

/// Kinora's server. Its host lets only browsers in: whoever comes without its cookie gets a small page whose script sets
/// one, good for six hours and for the same browser name only. So the app opens that page in a web view, out of sight,
/// and then asks with the cookie it got. This is what web/js/host.js does in a browser.
@MainActor
final class Site {
    nonisolated static let host = "kinora.xo.je"
    private static let address = URL(string: "https://\(host)")!
    private static let cookieName = "__test"

    /// The name for the pages, for the visit below and for every request.
    let agent: String
    /// Where the visit's web view goes, behind everything else. Outside a window its scripts may not run.
    weak var host: UIView?

    private let session: URLSession
    private let cookieFile = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("visit")
    private lazy var cookie = try? String(contentsOf: cookieFile, encoding: .utf8)
    private var visiting: Task<Void, Error>?

    init() {
        let version = UIDevice.current.systemVersion.replacingOccurrences(of: ".", with: "_")
        let device = UIDevice.current.userInterfaceIdiom == .pad ? "iPad; CPU OS \(version)" : "iPhone; CPU iPhone OS \(version)"
        agent = "Mozilla/5.0 (\(device) like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Kinora/1.0"
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false // the one it needs is added by hand
        configuration.httpCookieAcceptPolicy = .never
        configuration.timeoutIntervalForRequest = 20
        session = URLSession(configuration: configuration)
    }

    /// Passes a page's request on to the server.
    func ask(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        guard let url = request.url, var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { throw URLError(.badURL) }
        parts.scheme = "https"
        parts.host = Site.host
        guard let address = parts.url else { throw URLError(.badURL) }
        var out = URLRequest(url: address)
        out.httpMethod = request.httpMethod
        out.httpBody = request.httpBody ?? request.httpBodyStream.map(Site.read)
        for name in ["Accept", "Content-Type"] {
            if let value = request.value(forHTTPHeaderField: name) { out.setValue(value, forHTTPHeaderField: name) }
        }

        let used = cookie
        let first = try await send(out)
        guard Site.isCheck(first) else { return first }
        try await visit(insteadOf: used)
        let second = try await send(out) // the check stood in front of the server, so nothing is done twice
        guard !Site.isCheck(second) else { throw URLError(.badServerResponse) }
        return second
    }

    private func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        var request = request
        request.setValue(agent, forHTTPHeaderField: "User-Agent")
        if let cookie { request.setValue("\(Site.cookieName)=\(cookie)", forHTTPHeaderField: "Cookie") }
        let (data, response) = try await session.data(for: request)
        guard let response = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        return (data, response)
    }

    private static func isCheck(_ answer: (Data, HTTPURLResponse)) -> Bool {
        answer.1.value(forHTTPHeaderField: "Content-Type")?.contains("text/html") == true && answer.0.range(of: Data("/aes.js".utf8)) != nil
    }

    /// Gets a new cookie. Requests that find out together share one visit.
    private func visit(insteadOf old: String?) async throws {
        if cookie != old { return } // another request was first
        if let visiting { return try await visiting.value }
        let visit = Task { try await fetchCookie() }
        visiting = visit
        defer { visiting = nil }
        try await visit.value
    }

    private func fetchCookie() async throws {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        let web = WKWebView(frame: CGRect(x: 0, y: 0, width: 1, height: 1), configuration: configuration)
        web.customUserAgent = agent
        web.isUserInteractionEnabled = false
        web.accessibilityElementsHidden = true
        host?.insertSubview(web, at: 0)
        defer { web.removeFromSuperview() }
        web.load(URLRequest(url: Site.address.appendingPathComponent("api/meta")))
        for _ in 0..<100 {
            try await Task.sleep(nanoseconds: 100_000_000)
            let cookies = await configuration.websiteDataStore.httpCookieStore.allCookies()
            if let found = cookies.first(where: { $0.name == Site.cookieName }) {
                cookie = found.value
                try? found.value.write(to: cookieFile, atomically: true, encoding: .utf8)
                return
            }
        }
        throw URLError(.timedOut)
    }

    private static func read(_ stream: InputStream) -> Data {
        stream.open()
        defer { stream.close() }
        var data = Data(), buffer = [UInt8](repeating: 0, count: 65536)
        while true {
            let n = stream.read(&buffer, maxLength: buffer.count)
            if n <= 0 { return data }
            data.append(buffer, count: n)
        }
    }
}
