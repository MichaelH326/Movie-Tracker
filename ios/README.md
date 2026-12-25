# Kinora for iPhone and iPad

A small native app around the same pages as the website. The pages are inside the app, so it opens at once and without a
connection; accounts, sync codes and the catalog are the site's own.

## Run it

You need a Mac with Xcode 16 or later, and Node 22.

```bash
npm run build:ios      # the pages, into ios/www/. Again after every change in web/
open ios/Kinora.xcodeproj
```

Choose your iPhone at the top of Xcode and your Apple account under Kinora → Signing & Capabilities → Team, then press Run.
With a free Apple account the app works for seven days, then has to be put on the phone again. Choose the same team for
**KinoraShare**. If Xcode says the bundle identifier is taken, add something to it, and use the same beginning for
KinoraShare's (`je.xo.kinora.share`).

GitHub builds and tests the app when a pull request changes it (`.github/workflows/ios.yml`). The draft release
**iPhone app** then has screenshots and `Kinora-unsigned.ipa`, which has to be signed before a phone accepts it.

## How it works

| File | What it does |
|---|---|
| `Kinora/WebScreen.swift` | The one screen: the pages, links to other apps and Safari, the share sheet |
| `Kinora/Pages.swift` | Answers for `kinora://app`: files from the app, `/api` from the server |
| `Kinora/Site.swift` | Asks the server, and gets past its host's browser check the way a browser does |
| `Kinora/KeptCopy.swift` | A second copy of the library, for when iOS clears a web view's storage |
| `Kinora/Bridge.swift` | What the pages can ask for; the other side is `web/js/native.js` |
| `Kinora/Reader.swift` | Reads the caption of an Instagram, TikTok or Facebook link, and the words shown in the video, in a screenshot or in a saved video |
| `Kinora/Phone.swift` | Reminders on release days, and the library in the phone's own search |
| `KinoraShare/` | Kinora in other apps' share sheets: opens the app at a video from Instagram, TikTok or Facebook, or a film from IMDb |
| `Kinora/GoogleSignIn.swift` | Google's sign-in page, in the sheet iOS has for it |

Never change `kinora://app`: iOS keeps people's libraries under that address. Changes to the website reach the app with its next version.

## Continue with Google

Hidden until the app has a client of its own at Google:

1. In the Firebase console, open the project's settings, press **Add app**, choose iOS and enter the bundle ID `je.xo.kinora`.
2. Download `GoogleService-Info.plist` and find `CLIENT_ID` in it. It ends in `.apps.googleusercontent.com` and isn't a secret.
3. Put it in `googleAppClient` in `web/js/firebase-config.js` and run `npm run build:ios` again.

Until then people sign in with their email and password. Those who use Google can add a password on the website, under
Settings → Manage account.

## Before the App Store

- An Apple Developer Program membership.
- **Sign in with Apple**, or something else that meets Apple's guideline 4.8, if Continue with Google is on.
- **Pictures:** most posters are copyrighted, and Apple asks for the right to show what's in an app (guideline 5.2).
- **The share sheet:** Apple has no official way for a share extension to open its app. `ShareScreen.swift` uses the common
  one, and copies the link when that fails. If a review objects, only that function has to change.
- **The host:** the site's free host is meant for browsers. The app relies on its browser check staying as it is, so a host
  with a normal API is safer before many people depend on it.
- Apple turns down apps that are only a website (guideline 4.2). Working offline, the share sheet and the icon's shortcuts help, but it's their decision.
