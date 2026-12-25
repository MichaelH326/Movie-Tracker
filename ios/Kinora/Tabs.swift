import UIKit
import WebKit

/// The system's tab bar over the pages: glass on iOS 26, where it also gets small while scrolling down. All four tabs show
/// the same web view, which moves to the one that's chosen. The pages decide what's on (web/js/bars.js).
final class Tabs: UITabBarController, UITabBarControllerDelegate {
    private static let all = [("home", "Home", "house"), ("search", "Search", "magnifyingglass"), ("list", "Library", "books.vertical"), ("settings", "Settings", "gearshape")]
    private let web: WKWebView
    private let back = UIButton(type: .system)
    private var keys: [String] { Self.all.map(\.0) }

    init(web: WKWebView) {
        self.web = web
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("not used") }

    override func viewDidLoad() {
        super.viewDidLoad()
        delegate = self
        view.backgroundColor = .clear
        // iPads would put the tabs at the top, where the pages have their own title.
        if #available(iOS 17, *) { traitOverrides.horizontalSizeClass = .compact }
        viewControllers = Self.all.map { _, title, symbol in
            let place = UIViewController()
            place.view.backgroundColor = .clear
            place.tabBarItem = UITabBarItem(title: title, image: UIImage(systemName: symbol), selectedImage: UIImage(systemName: symbol == "magnifyingglass" ? symbol : "\(symbol).fill"))
            return place
        }
        tabBar.tintColor = .label // the pages have no color but the posters'
        if #available(iOS 26, *) { tabBarMinimizeBehavior = .onScrollDown }
        showPages()
        showTabs(false, animated: false) // until the pages say so: a new app opens with signing in

        if #available(iOS 26, *) { back.configuration = .glass() } else { back.configuration = .gray() }
        back.configuration?.image = UIImage(systemName: "chevron.backward", withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .semibold))
        back.configuration?.cornerStyle = .capsule
        back.configuration?.baseForegroundColor = .label
        back.accessibilityLabel = "Back"
        back.isHidden = true
        back.addAction(UIAction { [web] _ in web.evaluateJavaScript("document.querySelector('.nav-back')?.click()") }, for: .touchUpInside)
        back.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(back)
        NSLayoutConstraint.activate([
            back.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 14),
            back.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 4),
            back.widthAnchor.constraint(equalToConstant: 44),
            back.heightAnchor.constraint(equalToConstant: 44),
        ])
    }

    /// What the pages say is on the screen.
    func show(tab: String, tabs: Bool, back: Bool, dot: Bool) {
        if let index = keys.firstIndex(of: tab), index != selectedIndex {
            cover()
            UIView.performWithoutAnimation {
                selectedIndex = index
                showPages()
            }
        }
        viewControllers?.last?.tabBarItem.badgeValue = dot ? "" : nil
        showTabs(tabs, animated: true)
        guard self.back.isHidden == back else { return }
        UIView.transition(with: self.back, duration: 0.2, options: .transitionCrossDissolve) { self.back.isHidden = !back }
    }

    private func showTabs(_ shown: Bool, animated: Bool) {
        if #available(iOS 18, *) {
            if isTabBarHidden == shown { setTabBarHidden(!shown, animated: animated) }
        } else {
            tabBar.isHidden = !shown
        }
    }

    /// Puts the web view into the chosen tab, from under the status bar to the bottom of the screen, behind the glass.
    private func showPages(in place: UIViewController? = nil) {
        guard let place = place ?? selectedViewController, web.superview !== place.view else { return }
        web.translatesAutoresizingMaskIntoConstraints = false
        place.view.addSubview(web)
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: place.view.safeAreaLayoutGuide.topAnchor),
            web.leadingAnchor.constraint(equalTo: place.view.safeAreaLayoutGuide.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: place.view.safeAreaLayoutGuide.trailingAnchor),
            web.bottomAnchor.constraint(equalTo: place.view.bottomAnchor),
        ])
        place.setContentScrollView(web.scrollView, for: .bottom)
    }

    /// A web view that moves is empty for a moment, and so is the tab it moves to. A picture of the page stands in, above both
    /// tabs and behind the glass.
    private func cover() {
        guard web.window != nil, web.bounds.height > 0 else { return }
        let picture = UIImageView(image: UIGraphicsImageRenderer(bounds: web.bounds).image { _ in
            web.drawHierarchy(in: web.bounds, afterScreenUpdates: false)
        })
        picture.frame = view.convert(web.bounds, from: web)
        if let bar = view.subviews.first(where: { tabBar.isDescendant(of: $0) }) {
            view.insertSubview(picture, belowSubview: bar)
        } else {
            view.insertSubview(picture, belowSubview: back)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { picture.removeFromSuperview() }
    }

    func tabBarController(_ tabBarController: UITabBarController, shouldSelect viewController: UIViewController) -> Bool {
        if viewController !== selectedViewController { cover() }
        return true
    }

    /// The system fades from one tab to the next. Both have the same pages, which would go dark for a moment.
    func tabBarController(_ tabBarController: UITabBarController, animationControllerForTransitionFrom from: UIViewController, to: UIViewController) -> UIViewControllerAnimatedTransitioning? {
        AtOnce { [weak self] in self?.showPages(in: to) }
    }

    func tabBarController(_ tabBarController: UITabBarController, didSelect viewController: UIViewController) {
        showPages()
        // The page's own link knows the rest: the tab you're on goes back to its start, or to the top.
        web.evaluateJavaScript("document.querySelector('.tabbar [data-key=\"\(keys[selectedIndex])\"]')?.click()")
    }
}

private final class AtOnce: NSObject, UIViewControllerAnimatedTransitioning {
    private let move: () -> Void

    init(move: @escaping () -> Void) {
        self.move = move
    }

    func transitionDuration(using context: UIViewControllerContextTransitioning?) -> TimeInterval { 0 }

    func animateTransition(using context: UIViewControllerContextTransitioning) {
        if let to = context.viewController(forKey: .to) {
            to.view.frame = context.finalFrame(for: to)
            context.containerView.addSubview(to.view)
            move()
            to.view.layoutIfNeeded()
        }
        context.completeTransition(true)
    }
}

/// Opens a menu of the system's at a place on the page: glass on iOS 26, growing out of the button that was tapped.
@MainActor
final class Menu: UIButton {
    private var answer: CheckedContinuation<Int?, Never>?

    struct Item {
        let id: Int, label: String, symbol: String, on: Bool, danger: Bool

        init?(_ from: [String: Any]) {
            guard let id = from["id"] as? Int, let label = from["label"] as? String else { return nil }
            self.id = id
            self.label = label
            symbol = from["symbol"] as? String ?? ""
            on = from["on"] as? Bool ?? false
            danger = from["danger"] as? Bool ?? false
        }
    }

    /// The number of the item that was chosen, or nil when it was closed.
    static func choose(from groups: [[Item]], title: String, at place: CGRect, on view: UIView, over screen: UIViewController) async -> Int? {
        guard #available(iOS 17.4, *) else { return await sheet(groups.flatMap { $0 }, title: title, at: place, on: view, over: screen) }
        let button = Menu(frame: place)
        button.isAccessibilityElement = false
        view.addSubview(button)
        defer { button.removeFromSuperview() }
        return await withCheckedContinuation { answer in
            button.answer = answer
            button.menu = UIMenu(title: title, children: groups.map { group in
                UIMenu(options: .displayInline, children: group.map { item in
                    UIAction(title: item.label, image: UIImage(systemName: item.symbol), attributes: item.danger ? .destructive : [], state: item.on ? .on : .off) { [weak button] _ in button?.finish(item.id) }
                })
            })
            button.preferredMenuElementOrder = .fixed // the same order when it opens upwards
            button.showsMenuAsPrimaryAction = true
            button.performPrimaryAction()
        }
    }

    private func finish(_ id: Int?) {
        answer?.resume(returning: id)
        answer = nil
    }

    override func contextMenuInteraction(_ interaction: UIContextMenuInteraction, willEndFor configuration: UIContextMenuConfiguration, animator: UIContextMenuInteractionAnimating?) {
        super.contextMenuInteraction(interaction, willEndFor: configuration, animator: animator)
        // The chosen item reports by itself, before or after this.
        if let animator { animator.addCompletion { [weak self] in self?.finish(nil) } } else { finish(nil) }
    }

    /// Before iOS 17.4 a menu only opens under a finger.
    private static func sheet(_ items: [Item], title: String, at place: CGRect, on view: UIView, over screen: UIViewController) async -> Int? {
        await withCheckedContinuation { answer in
            let sheet = UIAlertController(title: title, message: nil, preferredStyle: .actionSheet)
            for item in items {
                sheet.addAction(UIAlertAction(title: item.on ? "\(item.label) ✓" : item.label, style: item.danger ? .destructive : .default) { _ in answer.resume(returning: item.id) })
            }
            sheet.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in answer.resume(returning: nil) })
            sheet.popoverPresentationController?.sourceView = view
            sheet.popoverPresentationController?.sourceRect = place
            screen.present(sheet, animated: true)
        }
    }
}
