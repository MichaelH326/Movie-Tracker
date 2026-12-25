import CoreSpotlight
import UIKit
import UserNotifications

/// What the phone itself knows of the library: its films in the phone's search, and a reminder on the day a planned one
/// comes out. The pages send both whenever the library changes (web/js/phone.js). Nothing leaves the phone.
@MainActor
enum Phone {
    private static let center = UNUserNotificationCenter.current()
    private static let most = 60 // iOS keeps 64 at once

    /// Asks once; after that iOS answers for the person.
    static func mayNotify() async -> Bool {
        (try? await center.requestAuthorization(options: [.alert, .sound])) ?? false
    }

    /// Films as { id, title, about }, and the ones to come as { id, title, date }. `on` is whether reminders are.
    /// Answers whether the phone would show them.
    static func keep(films: [[String: String]], coming: [[String: String]], on: Bool) async -> Bool {
        await remind(coming, on: on, saved: Set(films.compactMap { $0["id"] }))
        await index(films)
        return await center.notificationSettings().authorizationStatus != .denied
    }

    private static func remind(_ coming: [[String: String]], on: Bool, saved: Set<String>) async {
        // On the day itself a film is no longer to come for the pages. Its reminder may still be waiting for ten o'clock.
        let old = await center.pendingNotificationRequests().filter { request in
            let day = (request.trigger as? UNCalendarNotificationTrigger)?.nextTriggerDate()
            return !on || !saved.contains(request.identifier) || !(day.map(Calendar.current.isDateInToday) ?? false)
        }
        center.removePendingNotificationRequests(withIdentifiers: old.map(\.identifier))
        for film in coming.sorted(by: { $0["date"] ?? "" < $1["date"] ?? "" }).prefix(most) {
            guard let id = film["id"], let title = film["title"], let trigger = moment(on: film["date"] ?? "") else { continue }
            let content = UNMutableNotificationContent()
            content.title = title
            content.body = "Out today. It’s in your Plan to watch."
            content.sound = .default
            content.userInfo = ["page": "title/\(id)"]
            try? await center.add(UNNotificationRequest(identifier: id, content: content, trigger: trigger))
        }
    }

    /// Ten in the morning of a day written as 2026-12-18.
    private static func moment(on date: String) -> UNNotificationTrigger? {
        #if DEBUG
        if CommandLine.arguments.contains("-remindSoon") { return UNTimeIntervalNotificationTrigger(timeInterval: 12, repeats: false) }
        #endif
        let parts = date.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return UNCalendarNotificationTrigger(dateMatching: DateComponents(calendar: Calendar(identifier: .gregorian), year: parts[0], month: parts[1], day: parts[2], hour: 10), repeats: false)
    }

    private static func index(_ films: [[String: String]]) async {
        let items = films.compactMap { film -> CSSearchableItem? in
            guard let id = film["id"], let title = film["title"] else { return nil }
            let about = CSSearchableItemAttributeSet(contentType: .movie)
            about.title = title
            about.contentDescription = film["about"]
            let item = CSSearchableItem(uniqueIdentifier: id, domainIdentifier: "library", attributeSet: about)
            item.expirationDate = .distantFuture
            return item
        }
        let phone = CSSearchableIndex.default()
        try? await phone.deleteSearchableItems(withDomainIdentifiers: ["library"])
        if !items.isEmpty { try? await phone.indexSearchableItems(items) }
    }
}
