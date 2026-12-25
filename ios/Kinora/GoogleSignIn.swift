import AuthenticationServices
import CryptoKit
import Foundation

/// Google's sign-in page, in the sheet iOS has for it: Google doesn't allow its page inside an app's own web view. The app
/// comes back with a code, which only it can exchange for the proof that Firebase wants (OAuth with PKCE).
@MainActor
final class GoogleSignIn: NSObject, ASWebAuthenticationPresentationContextProviding {
    private var window: ASPresentationAnchor?
    private var session: ASWebAuthenticationSession?

    /// Google's answer: id_token, access_token and scope.
    func signIn(client: String, scope: String, nonce: String, email: String, over window: ASPresentationAnchor?) async throws -> [String: String] {
        guard session == nil, let window, client.hasSuffix(".apps.googleusercontent.com") else { throw Problem.failed }
        self.window = window
        defer { session = nil }

        let scheme = client.split(separator: ".").reversed().joined(separator: ".")
        let back = "\(scheme):/signin"
        let secret = Self.random(), state = Self.random()
        var page = URLComponents(string: "https://accounts.google.com/o/oauth2/v2/auth")!
        page.queryItems = [
            "client_id": client, "redirect_uri": back, "response_type": "code", "scope": scope, "state": state, "nonce": nonce,
            "code_challenge": Self.base64url(Data(SHA256.hash(data: Data(secret.utf8)))), "code_challenge_method": "S256",
            email.isEmpty ? "prompt" : "login_hint": email.isEmpty ? "select_account" : email,
        ].map { URLQueryItem(name: $0.key, value: $0.value) }

        let answer = try await open(page.url!, scheme: scheme)
        let said = Dictionary((URLComponents(url: answer, resolvingAgainstBaseURL: false)?.queryItems ?? []).map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { first, _ in first })
        if said["error"] == "access_denied" { throw Problem.cancelled }
        guard said["state"] == state, let code = said["code"] else { throw Problem.failed }
        return try await exchange(["client_id": client, "code": code, "code_verifier": secret, "grant_type": "authorization_code", "redirect_uri": back])
    }

    private func open(_ page: URL, scheme: String) async throws -> URL {
        try await withCheckedThrowingContinuation { answer in
            let session = ASWebAuthenticationSession(url: page, callbackURLScheme: scheme) { url, error in
                if let url { return answer.resume(returning: url) }
                answer.resume(throwing: (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin ? Problem.cancelled : Problem.failed)
            }
            session.presentationContextProvider = self
            self.session = session
            session.start() // when it can't, it says so above
        }
    }

    private func exchange(_ fields: [String: String]) async throws -> [String: String] {
        var request = URLRequest(url: URL(string: "https://oauth2.googleapis.com/token")!)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        let plain = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
        request.httpBody = Data(fields.map { "\($0.key)=\($0.value.addingPercentEncoding(withAllowedCharacters: plain) ?? "")" }.joined(separator: "&").utf8)
        let data: Data, response: URLResponse
        do { (data, response) = try await URLSession.shared.data(for: request) } catch { throw Problem.offline }
        guard (response as? HTTPURLResponse)?.statusCode == 200, let all = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              all["id_token"] is String else { throw Problem.failed }
        return all.filter { ["id_token", "access_token", "scope"].contains($0.key) }.compactMapValues { $0 as? String }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { window ?? ASPresentationAnchor() }

    private static func random() -> String { base64url(SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }) }
    private static func base64url(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
}
