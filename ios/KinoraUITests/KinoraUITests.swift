import XCTest

/// Uses the app as a person would, with the live catalog. Nothing is written to the server.
@MainActor
final class KinoraUITests: XCTestCase {
    private let app = XCUIApplication()
    private var page: XCUIElementQuery { app.webViews }

    override func setUp() async throws {
        continueAfterFailure = false
    }

    func testAFilmStaysInTheLibrary() {
        app.launch()
        // A new app offers signing in once.
        tap(page.buttons["Continue without an account"], wait: 30)
        XCTAssert(page.staticTexts["New releases"].firstMatch.waitForExistence(timeout: 30), "Home has its rows")
        sleep(4) // the posters
        picture("1-home")

        tap(page.links["Search"])
        let field = page.searchFields.firstMatch
        XCTAssert(field.waitForExistence(timeout: 10))
        field.tap()
        field.typeText("inception\n")
        let film = page.links.matching(NSPredicate(format: "label BEGINSWITH 'Inception'")).firstMatch
        XCTAssert(film.waitForExistence(timeout: 20), "the catalog was searched")
        sleep(2)
        picture("2-search")
        film.tap()
        tap(page.buttons["Watched"], wait: 20)
        let nine = page.descendants(matching: .any)["9 out of 10"].firstMatch
        XCTAssert(nine.waitForExistence(timeout: 10), "it asks for a rating")
        sleep(2)
        picture("3-watched")
        nine.tap()
        sleep(1)
        openLibrary()
        picture("4-library")

        // Left and opened again, as after a restart of the phone.
        XCUIDevice.shared.press(.home)
        sleep(3)
        app.terminate()
        app.launch()
        openLibrary()

        // iOS has cleared the pages' storage: the app's own copy brings the library back.
        app.terminate()
        app.launchArguments = ["-emptyStorage"]
        app.launch()
        openLibrary()
    }

    func testTheServerAnswers() {
        app.launch()
        if page.buttons["Continue without an account"].waitForExistence(timeout: 30) { page.buttons["Continue without an account"].tap() }
        tap(page.links.matching(NSPredicate(format: "label BEGINSWITH 'Settings'")).firstMatch, wait: 20) // "(backup due)" once there are a few films
        sleep(1)
        picture("5-settings")

        app.swipeUp() // out from under the tab bar
        app.swipeUp()
        sleep(1)
        let data = page.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'About the movie data'")).firstMatch
        tap(data)
        sleep(1)
        picture("6-movie-data")
        XCTAssert(page.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Kinora catalog'")).firstMatch.waitForExistence(timeout: 10), "the live catalog, not the one in the app")
        app.swipeDown()
        app.swipeDown()

        // A question that is sent as text in the request: a code nobody has.
        tap(page.buttons["Use a sync code"])
        tap(page.buttons["I have a code"])
        let code = page.textFields.firstMatch
        XCTAssert(code.waitForExistence(timeout: 10))
        code.tap()
        code.typeText("00000000000000000000\n")
        let unknown = page.staticTexts.matching(NSPredicate(format: "label CONTAINS 'No synced library has that code'")).firstMatch
        XCTAssert(unknown.waitForExistence(timeout: 30), "the server knows no such code")
    }

    /// The simulator's photos hold TestMedia/video.mp4, which shows three film names one after another.
    func testFilmsFromAVideo() {
        app.launch()
        if page.buttons["Continue without an account"].waitForExistence(timeout: 30) { page.buttons["Continue without an account"].tap() }
        tap(page.links["Search"], wait: 20)
        tap(page.links["From a video"])
        tap(page.buttons["Use a screenshot or saved video"])
        let video = app.images.matching(NSPredicate(format: "label BEGINSWITH 'Video'")).firstMatch
        XCTAssert(video.waitForExistence(timeout: 20), "the photo picker has the video")
        sleep(1)
        picture("7-picker")
        video.tap()
        tap(app.buttons["Add"])
        XCTAssert(page.buttons["Plan to watch 3 films"].waitForExistence(timeout: 60), "all three films were read")
        sleep(3)
        picture("8-films")
        page.buttons["Plan to watch 3 films"].tap()
        for name in ["Whiplash", "Nightcrawler", "The Prestige"] {
            XCTAssert(page.links.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch.waitForExistence(timeout: 10), "\(name) is planned")
        }
    }

    /// Kinora in another app's share sheet: KinoraShare opens the app at what was shared.
    func testSharedFromAnotherApp() {
        app.launchArguments = ["-share", "https://www.imdb.com/title/tt1375666/"]
        app.launch()
        let kinora = app.cells["Kinora"].firstMatch
        if !kinora.waitForExistence(timeout: 20) { picture("9-share-missing") }
        sleep(2)
        picture("9-share")
        tap(kinora)
        XCTAssert(page.staticTexts["Christopher Nolan"].firstMatch.waitForExistence(timeout: 30) || page.links["Christopher Nolan"].firstMatch.exists, "the film's page is open")
        picture("10-shared-film")

        // A video, with the app closed. Nobody has this one, so only the page matters.
        app.terminate()
        app.launchArguments = []
        app.open(URL(string: "je.xo.kinora://clip?url=https%3A%2F%2Fwww%2Etiktok%2Ecom%2F%40kinora%2Fvideo%2F1")!)
        XCTAssert(page.staticTexts["Films from a video"].firstMatch.waitForExistence(timeout: 30), "the page that reads videos is open")
        sleep(6) // the video's own page is behind this one by now, and must not show
        picture("11-shared-video")
    }

    func testAReminderAndThePhonesSearch() {
        let phone = XCUIApplication(bundleIdentifier: "com.apple.springboard"), name = "Spider-Man: Beyond the Spider-Verse"
        app.launchArguments = ["-remindSoon"] // in a few seconds instead of on the day
        app.launch()
        if page.buttons["Continue without an account"].waitForExistence(timeout: 30) { page.buttons["Continue without an account"].tap() }
        tap(page.links["Search"], wait: 20)
        let field = page.searchFields.firstMatch
        XCTAssert(field.waitForExistence(timeout: 10))
        field.tap()
        field.typeText("beyond the spider-verse\n")
        tap(page.links.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch, wait: 20)
        tap(page.buttons["Plan to watch"], wait: 20)
        tap(page.buttons["Remind me"])
        tap(phone.buttons["Allow"])
        XCTAssert(page.staticTexts.matching(NSPredicate(format: "label CONTAINS 'get a reminder on'")).firstMatch.waitForExistence(timeout: 10), "it says when")
        picture("12-reminder-on")

        XCUIDevice.shared.press(.home)
        let reminder = phone.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Out today'")).firstMatch
        XCTAssert(reminder.waitForExistence(timeout: 30), "the reminder came")
        picture("13-reminder")
        reminder.tap()
        XCTAssert(page.staticTexts[name].firstMatch.waitForExistence(timeout: 20), "the reminder opens its film")

        XCUIDevice.shared.press(.home)
        sleep(1)
        tap(phone.descendants(matching: .any)["spotlight-pill"])
        let search = XCUIApplication(bundleIdentifier: "com.apple.Spotlight")
        let words = search.descendants(matching: .any).matching(NSPredicate(format: "elementType IN %@", [XCUIElement.ElementType.textField.rawValue, XCUIElement.ElementType.searchField.rawValue])).firstMatch
        let open = words.waitForExistence(timeout: 10)
        if !open { picture("14-phone-search-missing") }
        XCTAssert(open, "the phone's search is open")
        words.typeText("beyond the spider")
        let found = search.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Plan to watch'")).firstMatch
        let there = found.waitForExistence(timeout: 20)
        picture("14-phone-search")
        XCTAssert(there, "the phone finds the film")
        found.tap()
        XCTAssert(page.staticTexts[name].firstMatch.waitForExistence(timeout: 20), "and opens it")
    }

    private func openLibrary() {
        tap(page.links["Library"], wait: 30)
        tap(page.descendants(matching: .any)["Watched"])
        XCTAssert(page.links.matching(NSPredicate(format: "label BEGINSWITH 'Inception'")).firstMatch.waitForExistence(timeout: 10), "the film is in the library")
        sleep(1)
    }

    private func tap(_ element: XCUIElement, wait: TimeInterval = 10) {
        XCTAssert(element.firstMatch.waitForExistence(timeout: wait), "\(element) is there")
        element.firstMatch.tap()
    }

    private func picture(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
