import Foundation

/// A second copy of what the pages save. iOS may clear a web view's storage when the device is short of space, and a
/// library without an account is nowhere else. Written each time the app is left, and read only when the pages start
/// without a library. An emptied library is still a library, so clearing it isn't undone.
enum KeptCopy {
    static let path = "/kept"
    private static let file = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("library.json")

    /// Before any of the pages' own scripts. 'kinora:v1' is KEY in web/js/store.js.
    static let restore = """
    if (!localStorage.getItem('kinora:v1')) {
      try {
        const kept = new XMLHttpRequest();
        kept.open('GET', '\(path)', false);
        kept.send();
        if (kept.status === 200) for (const [key, value] of Object.entries(JSON.parse(kept.responseText))) localStorage.setItem(key, value);
      } catch { /* a new start, then */ }
    }
    """
    static let read = "localStorage.getItem('kinora:v1') && JSON.stringify(localStorage)"

    static func load() -> Data? { try? Data(contentsOf: file) }

    static func save(_ text: String) {
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? Data(text.utf8).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
}
