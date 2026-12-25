import SafariServices
import UIKit
import WebKit

/// The app's one screen: Kinora's pages, which are part of the app (Pages.swift), below the status bar.
final class WebScreen: UIViewController {
    private let start: URL
    private let site = Site()
    private var web: WKWebView!
    private var dark = true
    private var ready = false
    private var waiting: String?
    var agent: String { site.agent }

    init(page: String?) {
        start = URL(string: "\(Pages.home)#/\(page ?? "")")!
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("not used") }

    override var preferredStatusBarStyle: UIStatusBarStyle { dark ? .lightContent : .darkContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(named: "Ground")
        site.host = view

        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(Pages(site: site), forURLScheme: Pages.scheme)
        configuration.userContentController.addScriptMessageHandler(Bridge(screen: self), contentWorld: .page, name: "kinora")
        configuration.userContentController.addUserScript(WKUserScript(source: KeptCopy.restore, injectionTime: .atDocumentStart, forMainFrameOnly: true))

        web = WKWebView(frame: .zero, configuration: configuration)
        web.customUserAgent = site.agent
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        web.isOpaque = false // no white flash before the first page
        web.backgroundColor = .clear
        web.scrollView.contentInsetAdjustmentBehavior = .never // the pages leave room for the home indicator themselves
        #if DEBUG
        if #available(iOS 16.4, *) { web.isInspectable = true }
        #endif

        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            web.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            web.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
        #if DEBUG
        // For the tests: as if iOS had cleared the pages' storage.
        if CommandLine.arguments.contains("-emptyStorage") {
            WKWebsiteDataStore.default().removeData(ofTypes: [WKWebsiteDataTypeLocalStorage], modifiedSince: .distantPast) { [web, start] in web?.load(URLRequest(url: start)) }
            return
        }
        #endif
        web.load(URLRequest(url: start))
    }

    #if DEBUG
    /// For the tests: the share sheet as another app would open it.
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard let link = UserDefaults.standard.string(forKey: "share").flatMap(URL.init), !ready else { return }
        Task { _ = await share([link], without: []) }
    }
    #endif

    /// The page that's open, or nil before the first one.
    var page: String? {
        guard ready, let place = web.url?.fragment(percentEncoded: true) else { return nil }
        return String(place.drop { $0 == "/" })
    }

    /// Opens a page, once the pages have started.
    func go(to page: String) {
        guard ready else { waiting = page; return }
        if presentedViewController is SFSafariViewController { dismiss(animated: true) }
        web.callAsyncJavaScript("location.hash = '#/' + page", arguments: ["page": page], in: nil, in: .page)
    }

    /// The pages' own theme, for what's around them. They send it as soon as they start.
    func show(color: UIColor, dark: Bool) {
        self.dark = dark
        view.backgroundColor = color
        setNeedsStatusBarAppearanceUpdate()
        ready = true
        if let page = waiting {
            waiting = nil
            go(to: page)
        }
    }

    func keepCopy() {
        var background = UIBackgroundTaskIdentifier.invalid
        let finish = {
            UIApplication.shared.endBackgroundTask(background)
            background = .invalid
        }
        background = UIApplication.shared.beginBackgroundTask(expirationHandler: finish)
        web.evaluateJavaScript(KeptCopy.read) { text, _ in
            if let text = text as? String { KeptCopy.save(text) }
            finish()
        }
    }

    /// A page that isn't Kinora's: in its own app when there is one (Netflix, IMDb, YouTube), otherwise in Safari over this one.
    func openOutside(_ address: URL) {
        guard let url = Pages.publicAddress(of: address) else { return }
        guard ["http", "https"].contains(url.scheme?.lowercased()) else {
            if url.scheme?.lowercased() == "mailto" { UIApplication.shared.open(url) }
            return
        }
        UIApplication.shared.open(url, options: [.universalLinksOnly: true]) { [weak self] opened in
            if !opened { self?.present(SFSafariViewController(url: url), animated: true) }
        }
    }

    /// The share sheet. Answers whether something was done with it.
    func share(_ items: [Any], without excluded: [String] = ["\(Bundle.main.bundleIdentifier ?? "").share"]) async -> Bool {
        guard presentedViewController == nil else { return false }
        return await withCheckedContinuation { (answer: CheckedContinuation<Bool, Never>) in
            var waiting: CheckedContinuation<Bool, Never>? = answer // it may report more than once
            let sheet = UIActivityViewController(activityItems: items, applicationActivities: nil)
            sheet.excludedActivityTypes = excluded.map { UIActivity.ActivityType($0) }
            sheet.completionWithItemsHandler = { _, completed, _, _ in
                waiting?.resume(returning: completed)
                waiting = nil
            }
            // iPads show it as a bubble, which needs a place to point at.
            sheet.popoverPresentationController?.sourceView = view
            sheet.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
            sheet.popoverPresentationController?.permittedArrowDirections = []
            present(sheet, animated: true)
        }
    }
}

extension WebScreen: WKNavigationDelegate, WKUIDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, let frame = action.targetFrame else { return decisionHandler(.allow) } // a new window: below
        if url.scheme == Pages.scheme, !frame.isMainFrame || Pages.isApp(url) { return decisionHandler(.allow) }
        decisionHandler(.cancel)
        if frame.isMainFrame { openOutside(url) }
    }

    /// Links that open in a new tab on the web.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url { openOutside(url) }
        return nil
    }

    /// iOS stops the pages' process when memory is short. Everything is saved, so they start again where they were.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard presentedViewController == nil else { return completionHandler(false) }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        present(alert, animated: true)
    }
}
