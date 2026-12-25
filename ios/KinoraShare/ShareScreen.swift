import UIKit
import UniformTypeIdentifiers

/// "Kinora" in other apps' share sheets. A video's link opens the app where it finds the films named in it, and a link to
/// a film on IMDb opens that film. There's nothing to fill in, so it only shows itself when that doesn't work.
final class ShareScreen: UIViewController {
    private var started = false

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !started else { return }
        started = true
        Task {
            guard let link = await sharedLink() else { return tell("Nothing for Kinora here", "Share a video from Instagram, TikTok or Facebook, or a film’s page on IMDb.") }
            open(link)
        }
    }

    /// The first thing shared that Kinora knows what to do with, as an address of the app's own (Scene in App.swift).
    private func sharedLink() async -> (app: URL, shared: String)? {
        let things = (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }
        for thing in things {
            for type in [UTType.url, .plainText] where thing.hasItemConformingToTypeIdentifier(type.identifier) {
                let item = try? await thing.loadItem(forTypeIdentifier: type.identifier)
                guard let text = (item as? URL)?.absoluteString ?? item as? String else { continue }
                for word in text.split(whereSeparator: \.isWhitespace).map(String.init) {
                    if let app = Self.address(for: word) { return (app, word) }
                }
            }
        }
        return nil
    }

    private static func address(for link: String) -> URL? {
        guard let url = URL(string: link), ["http", "https"].contains(url.scheme?.lowercased()), let host = url.host?.lowercased() else { return nil }
        let on = { (site: String) in host == site || host.hasSuffix(".\(site)") }
        var address = URLComponents()
        address.scheme = "je.xo.kinora"
        if ["instagram.com", "instagr.am", "tiktok.com", "facebook.com", "fb.watch", "fb.com"].contains(where: on) {
            address.host = "clip"
            // Everything but letters and digits is escaped, so the link's own ? and & stay part of it.
            address.percentEncodedQuery = "url=\(link.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "")"
        } else if on("imdb.com"), let id = url.pathComponents.first(where: { $0.range(of: "^tt[0-9]+$", options: .regularExpression) != nil }) {
            address.host = "imdb"
            address.path = "/\(id)"
        } else { return nil }
        return address.url
    }

    /// Extensions have no way of their own to open their app. Going up to the application works, but Apple doesn't promise
    /// it, so there's another way out: the link is copied, and the app has a place to paste it.
    private func open(_ link: (app: URL, shared: String)) {
        let paste = { [weak self] in
            UIPasteboard.general.string = link.shared
            self?.tell("The link is copied", "Open Kinora, then Search and From a video, and paste it there.")
        }
        var next: UIResponder? = self
        while let responder = next {
            if let application = responder as? UIApplication {
                application.open(link.app, options: [:]) { [weak self] opened in
                    if opened { self?.extensionContext?.completeRequest(returningItems: nil) } else { paste() }
                }
                return
            }
            next = responder.next
        }
        paste()
    }

    private func tell(_ title: String, _ message: String) {
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak self] _ in
            self?.extensionContext?.completeRequest(returningItems: nil)
        })
        present(alert, animated: true)
    }
}
