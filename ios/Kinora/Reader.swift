import AVFoundation
import LinkPresentation
import PhotosUI
import UIKit
import UniformTypeIdentifiers
import Vision
import WebKit

/// Reads what a video says: the caption, the cover and the words in the picture of a link, a screenshot or a saved video.
/// web/js/clip.js finds the films in it. The words are read on the device.
@MainActor
final class Reader: NSObject, PHPickerViewControllerDelegate {
    private static let sites = ["instagram.com", "instagr.am", "tiktok.com", "facebook.com", "fb.watch", "fb.com"]
    private var choosing: CheckedContinuation<[PHPickerResult], Never>?

    // MARK: A link

    private static func allowed(_ address: String) throws -> (URL, host: String) {
        guard let url = URL(string: address), ["http", "https"].contains(url.scheme), let host = url.host?.lowercased(),
              sites.contains(where: { host == $0 || host.hasSuffix(".\($0)") }) else { throw Problem.unreadable }
        return (url, host)
    }

    /// Links from a Share button are short, and lead to the real one.
    private static func whole(_ link: URL) async throws -> URL {
        if link.path.range(of: #"/(video|photo|reel|reels|p|tv|videos)/[\w-]+"#, options: .regularExpression) != nil, !link.path.hasPrefix("/share/") { return link }
        do { return try await URLSession.shared.data(from: link).1.url ?? link } catch let error as URLError where error.code == .notConnectedToInternet { throw Problem.offline } catch { return link }
    }

    /// The caption and the words on the cover.
    func read(link address: String) async throws -> [String: Any] {
        let (url, host) = try Self.allowed(address)
        if host.hasSuffix("tiktok.com"), let video = try await tiktok(await Self.whole(url)) { return video }
        return try await preview(url)
    }

    /// TikTok gives the caption and cover of a public video to anyone who wants to embed it (developers.tiktok.com/doc/embed-videos).
    private func tiktok(_ url: URL) async throws -> [String: Any]? {
        var parts = URLComponents(url: url, resolvingAgainstBaseURL: false)
        parts?.query = nil
        var ask = URLComponents(string: "https://www.tiktok.com/oembed")!
        ask.queryItems = [URLQueryItem(name: "url", value: parts?.string ?? url.absoluteString)]
        guard let (data, _) = try? await URLSession.shared.data(from: ask.url!), let all = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let caption = all["title"] as? String else { return nil }
        var lines: [String] = []
        if let cover = (all["thumbnail_url"] as? String).flatMap(URL.init(string:)), let (picture, _) = try? await URLSession.shared.data(from: cover), let image = UIImage(data: picture)?.cgImage {
            lines = await Self.words(in: [image])
        }
        return ["caption": caption, "lines": lines]
    }

    /// The title and picture that a link shows in Messages. On Instagram and Facebook the title holds the caption.
    private func preview(_ url: URL) async throws -> [String: Any] {
        let provider = LPMetadataProvider()
        provider.timeout = 20
        let data: LPLinkMetadata
        do { data = try await provider.startFetchingMetadata(for: url) } catch {
            let cause = ((error as NSError).userInfo[NSUnderlyingErrorKey] as? NSError)?.code
            Bridge.note("preview error \(error)")
            throw cause == NSURLErrorNotConnectedToInternet ? Problem.offline : Problem.unreadable
        }
        var lines: [String] = []
        if let image = await Self.image(from: data.imageProvider)?.cgImage { lines = await Self.words(in: [image]) }
        let caption = data.title ?? ""
        // A private or deleted post answers with the site's own name.
        if lines.isEmpty, ["", "instagram", "facebook", "tiktok", "login • instagram", "log in to facebook"].contains(caption.lowercased()) { throw Problem.unreadable }
        return ["caption": caption, "lines": lines]
    }

    private static func image(from provider: NSItemProvider?) async -> UIImage? {
        guard let provider, provider.canLoadObject(ofClass: UIImage.self) else { return nil }
        return await withCheckedContinuation { answer in
            _ = provider.loadObject(ofClass: UIImage.self) { image, _ in answer.resume(returning: image as? UIImage) }
        }
    }

    // MARK: The video behind a link

    /// Plays it out of sight in the site's own player for other pages, and reads the words that come by. Nothing is kept.
    func watch(link address: String, in place: UIView) async throws -> [String: Any] {
        guard let player = Self.player(for: try await Self.whole(try Self.allowed(address).0)) else { throw Problem.unreadable }
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = []
        let web = WKWebView(frame: CGRect(x: 0, y: 0, width: 400, height: 712), configuration: configuration)
        web.isUserInteractionEnabled = false
        web.accessibilityElementsHidden = true
        place.insertSubview(web, at: 0)
        defer {
            web.stopLoading()
            web.removeFromSuperview()
        }
        web.load(URLRequest(url: player))

        var length = 0.0
        for _ in 0..<30 where length == 0 {
            try await Task.sleep(nanoseconds: 500_000_000)
            length = (try? await web.callAsyncJavaScript(Self.findVideo, contentWorld: .defaultClient) as? Double) ?? 0
        }
        Bridge.note("page \(web.url?.absoluteString ?? "-") length \(length) " + ((try? await web.evaluateJavaScript("document.title+' | '+document.querySelectorAll('video').length+' videos '+document.querySelectorAll('iframe').length+' iframes '+[...document.querySelectorAll('video')].map(v=>v.readyState+' '+v.duration+' '+(v.error&&v.error.message)+' '+(v.currentSrc||'').slice(0,60)).join()") as? String) ?? "?"))
        if let png = try? await web.takeSnapshot(configuration: nil).pngData() { try? png.write(to: URL(fileURLWithPath: "/tmp/clip-\(Int(Date().timeIntervalSince1970)).png")) }
        let caption = (try? await web.evaluateJavaScript("document.body.innerText") as? String) ?? ""
        var lines: [String] = []
        if length > 0 {
            let until = Date().addingTimeInterval(45), step = max(1.2, length / 60)
            for second in stride(from: min(0.6, length / 2), to: length, by: step) where Date() < until {
                _ = try? await web.callAsyncJavaScript(Self.seek, arguments: ["second": second], contentWorld: .defaultClient)
                lines += await Self.words(on: web).filter { !lines.contains($0) }
            }
        } else {
            lines = await Self.words(on: web) // pictures, or a page that says why not
        }
        if caption.isEmpty, lines.isEmpty { throw Problem.unreadable }
        return ["caption": caption, "lines": lines]
    }

    private static func player(for url: URL) -> URL? {
        let parts = url.path.split(separator: "/").map(String.init), host = url.host?.lowercased() ?? ""
        let after = { (names: Set<String>) in parts.firstIndex(where: names.contains).flatMap { parts.indices.contains($0 + 1) ? parts[$0 + 1] : nil } }
        if host.hasSuffix("tiktok.com") {
            return after(["video", "photo"]).flatMap { URL(string: "https://www.tiktok.com/player/v1/\($0)?autoplay=1&muted=1&description=1") }
        }
        if host.contains("instagr") {
            return after(["reel", "reels", "p", "tv"]).flatMap { URL(string: "https://www.instagram.com/reel/\($0)/embed/captioned/") }
        }
        var facebook = URLComponents(string: "https://www.facebook.com/plugins/video.php")
        facebook?.queryItems = [URLQueryItem(name: "href", value: url.absoluteString), URLQueryItem(name: "show_text", value: "true"), URLQueryItem(name: "autoplay", value: "true"), URLQueryItem(name: "mute", value: "1")]
        return facebook?.url
    }

    /// Fills the view with the video, once there is one. Answers how long it is, in seconds.
    private static let findVideo = """
    const v = document.querySelector('video');
    if (!v) return 0;
    v.muted = true;
    if (v.readyState < 2) { v.play().catch(() => {}); return 0; }
    v.pause();
    v.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;max-width:none;max-height:none;transform:none;z-index:2147483647;object-fit:contain;background:#000';
    return isFinite(v.duration) ? v.duration : 0;
    """
    private static let seek = """
    const v = document.querySelector('video');
    v.pause();
    await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); setTimeout(done, 2500); v.currentTime = second; });
    return true;
    """

    private static func words(on web: WKWebView) async -> [String] {
        guard let image = try? await web.takeSnapshot(configuration: nil).cgImage else { return [] }
        return await words(in: [image])
    }

    // MARK: Screenshots and saved videos

    /// The system's own picker, which needs no permission: the app only gets what's chosen.
    func choose(over screen: UIViewController) async throws -> [String: Any] {
        guard choosing == nil, screen.presentedViewController == nil else { throw Problem.failed }
        var options = PHPickerConfiguration()
        options.selectionLimit = 10
        options.filter = .any(of: [.images, .videos])
        let picker = PHPickerViewController(configuration: options)
        picker.delegate = self
        picker.isModalInPresentation = true // Cancel is the way out, so that there's always an answer
        let chosen = await withCheckedContinuation { answer in
            choosing = answer
            screen.present(picker, animated: true)
        }
        guard !chosen.isEmpty else { throw Problem.cancelled }
        var lines: [String] = []
        for item in chosen.map(\.itemProvider) {
            if item.hasItemConformingToTypeIdentifier(UTType.movie.identifier) {
                if let file = await Self.file(from: item) {
                    lines += await Self.words(inVideo: file)
                    try? FileManager.default.removeItem(at: file)
                }
            } else if let image = await Self.image(from: item)?.cgImage {
                lines += await Self.words(in: [image])
            }
        }
        var seen = Set<String>()
        return ["caption": "", "lines": lines.filter { seen.insert($0.lowercased()).inserted }]
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        choosing?.resume(returning: results)
        choosing = nil
    }

    private static func file(from provider: NSItemProvider) async -> URL? {
        await withCheckedContinuation { answer in
            _ = provider.loadFileRepresentation(forTypeIdentifier: UTType.movie.identifier) { url, _ in
                // The file is gone once this returns.
                let copy = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString).appendingPathExtension(url?.pathExtension ?? "mov")
                answer.resume(returning: url.flatMap { try? FileManager.default.copyItem(at: $0, to: copy) }.map { copy })
            }
        }
    }

    // MARK: Words

    /// One picture a second, for up to two minutes.
    nonisolated private static func words(inVideo file: URL) async -> [String] {
        let video = AVURLAsset(url: file)
        guard let length = try? await video.load(.duration).seconds, length.isFinite else { return [] }
        let frames = AVAssetImageGenerator(asset: video)
        frames.appliesPreferredTrackTransform = true
        frames.maximumSize = CGSize(width: 1280, height: 1280)
        var lines: [String] = []
        for second in stride(from: 0.5, to: min(max(length, 1), 120), by: 1) {
            guard let (image, _) = try? await frames.image(at: CMTime(seconds: second, preferredTimescale: 600)) else { continue }
            lines += await words(in: [image]).filter { !lines.contains($0) }
        }
        return lines
    }

    nonisolated private static func words(in images: [CGImage]) async -> [String] {
        await Task.detached(priority: .userInitiated) {
            images.flatMap { image -> [String] in
                let request = VNRecognizeTextRequest()
                request.recognitionLevel = .accurate
                try? VNImageRequestHandler(cgImage: image).perform([request])
                return (request.results ?? []).compactMap { $0.topCandidates(1).first }.filter { $0.confidence > 0.4 }.map(\.string)
            }
        }.value
    }
}
