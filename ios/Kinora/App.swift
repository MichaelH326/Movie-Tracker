import CoreSpotlight
import UIKit
import UserNotifications

@main
final class App: UIResponder, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    /// A film's reminder while the app is open.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler show: @escaping (UNNotificationPresentationOptions) -> Void) {
        show([.banner, .sound])
    }

    /// A tapped reminder opens its film.
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        let scene = UIApplication.shared.connectedScenes.first?.delegate as? Scene
        if let page = response.page { scene?.go(to: page) }
        done()
    }

    func application(_ application: UIApplication, configurationForConnecting session: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
        configuration.delegateClass = Scene.self
        return configuration
    }
}

final class Scene: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private var screen: WebScreen?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let screen = WebScreen(page: options.shortcutItem?.type ?? options.notificationResponse?.page ?? options.urlContexts.first?.url.page
            ?? options.userActivities.lazy.compactMap(\.page).first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = screen
        window.makeKeyAndVisible()
        self.window = window
        self.screen = screen
    }

    /// Search, Library or Pick for me, from holding the app's icon. Each item's type is the page's address (Info.plist).
    func windowScene(_ windowScene: UIWindowScene, performActionFor item: UIApplicationShortcutItem, completionHandler: @escaping (Bool) -> Void) {
        go(to: item.type)
        completionHandler(true)
    }

    /// From another app's share sheet (KinoraShare).
    func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
        if let page = contexts.first?.url.page { go(to: page) }
    }

    /// From the phone's own search.
    func scene(_ scene: UIScene, continue activity: NSUserActivity) {
        if let page = activity.page { go(to: page) }
    }

    func go(to page: String) {
        screen?.go(to: page)
    }

    func sceneDidEnterBackground(_ scene: UIScene) {
        screen?.keepCopy()
    }
}

// The ways into the app that lead to a page. Pages are written as in the address after #/ (web/js/main.js).

private extension UNNotificationResponse {
    var page: String? { notification.request.content.userInfo["page"] as? String }
}

private extension URL {
    /// je.xo.kinora://clip?url=… and je.xo.kinora://imdb/tt1375666. Any app can open these, so only what KinoraShare makes.
    var page: String? {
        guard let parts = URLComponents(url: self, resolvingAgainstBaseURL: false), let host = parts.host else { return nil }
        let page = host + parts.percentEncodedPath + (parts.percentEncodedQuery.map { "?\($0)" } ?? "")
        return page.range(of: "^(clip\\?url=[A-Za-z0-9%]+|imdb/tt[0-9]+)$", options: .regularExpression) == nil ? nil : page
    }
}

private extension NSUserActivity {
    var page: String? {
        guard activityType == CSSearchableItemActionType else { return nil }
        return (userInfo?[CSSearchableItemActivityIdentifier] as? String).map { "title/\($0)" }
    }
}
