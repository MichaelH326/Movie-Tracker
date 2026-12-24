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
        tap(page.links["Settings"], wait: 20)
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
