import Foundation
import UniformTypeIdentifiers
import WebKit

/// Everything under kinora://app: the site's own files, which `npm run build:ios` puts in the app, and /api, which is
/// passed on to Kinora's server. To the pages it looks as if they were on the site.
///
/// Never change the scheme or the host: what people saved belongs to that address.
@MainActor
final class Pages: NSObject, WKURLSchemeHandler {
    nonisolated static let scheme = "kinora"
    nonisolated static let home = "kinora://app/"

    private let site: Site
    private let files = Bundle.main.resourceURL!.appendingPathComponent("www", isDirectory: true).standardizedFileURL
    private var running: [ObjectIdentifier: Task<Void, Never>] = [:]

    init(site: Site) {
        self.site = site
    }

    /// Whether an address is the app itself rather than something it links to, like a poll's calendar file.
    static func isApp(_ url: URL) -> Bool {
        url.scheme == scheme && ["", "/"].contains(url.path)
    }

    /// The same address on the site, for one that only makes sense outside the app.
    static func publicAddress(of url: URL) -> URL? {
        guard url.scheme == scheme, var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return url }
        parts.scheme = "https"
        parts.host = Site.host
        return parts.url
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        let id = ObjectIdentifier(task)
        running[id] = Task {
            let result: Result<(Data, HTTPURLResponse), Error>
            do { result = .success(try await answer(task.request)) } catch { result = .failure(error) }
            // WebKit stops the app when a request it has given up on is answered.
            guard running.removeValue(forKey: id) != nil else { return }
            switch result {
            case let .success((data, response)):
                task.didReceive(response)
                task.didReceive(data)
                task.didFinish()
            case let .failure(error):
                task.didFailWithError(error)
            }
        }
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        running.removeValue(forKey: ObjectIdentifier(task))?.cancel()
    }

    private func answer(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        guard let url = request.url else { throw URLError(.badURL) }
        if url.path.hasPrefix("/api/") {
            let (data, response) = try await site.ask(request)
            return (data, reply(url, response.statusCode, response.value(forHTTPHeaderField: "Content-Type") ?? "application/json"))
        }
        if url.path == KeptCopy.path {
            guard let data = KeptCopy.load() else { return (Data(), reply(url, 404, "application/json")) }
            return (data, reply(url, 200, "application/json"))
        }
        let file = files.appendingPathComponent(Pages.isApp(url) ? "index.html" : url.path).standardizedFileURL
        guard file.path.hasPrefix(files.path + "/"), let data = try? Data(contentsOf: file, options: .mappedIfSafe) else {
            return (Data(), reply(url, 404, "text/plain"))
        }
        return (data, reply(url, 200, Pages.type(of: file)))
    }

    private func reply(_ url: URL, _ status: Int, _ type: String) -> HTTPURLResponse {
        HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": type, "Cache-Control": "no-cache"])!
    }

    private static func type(of file: URL) -> String {
        switch file.pathExtension {
        case "html": return "text/html; charset=utf-8"
        case "js": return "text/javascript; charset=utf-8"
        case "woff2": return "font/woff2"
        case "webmanifest": return "application/manifest+json"
        default: return UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        }
    }
}
