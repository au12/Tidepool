import SwiftUI

/// Sign in to a Tidepool server with your music account (and a two-step code if it asks).
struct SignInView: View {
    @Environment(AppSession.self) private var session
    @State private var server = AppSession.shared.lastServer
    @State private var username = ""
    @State private var password = ""
    @State private var code = ""
    @State private var mfaToken: String?
    @State private var busy = false
    @State private var error: String?
    @FocusState private var focus: Field?
    enum Field { case server, username, password, code }

    var body: some View {
        VStack(spacing: 22) {
            VStack(spacing: 10) {
                TidepoolMark(size: 64)
                    .shadow(color: .black.opacity(0.25), radius: 10, y: 4)
                Text("Tidepool").font(.largeTitle.weight(.bold))
                Text(mfaToken == nil ? "Sign in with your music account." : "Enter the 6-digit code from your authenticator app, or a recovery code.")
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
            }

            Form {
                if mfaToken == nil {
                    TextField("Server", text: $server, prompt: Text("music.example.com"))
                        .focused($focus, equals: .server)
                        .onSubmit { focus = .username }
                    TextField("Username", text: $username)
                        .textContentType(.username)
                        .focused($focus, equals: .username)
                        .onSubmit { focus = .password }
                    SecureField("Password", text: $password)
                        .textContentType(.password)
                        .focused($focus, equals: .password)
                        .onSubmit(submit)
                } else {
                    TextField("Code", text: $code)
                        .textContentType(.oneTimeCode)
                        .focused($focus, equals: .code)
                        .onSubmit(submit)
                }
            }
            .formStyle(.columns)
            .autocorrectionDisabled()
            .frame(width: 340)

            if let error {
                Text(error)
                    .font(.callout)
                    .foregroundStyle(.red)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 380)
            }

            HStack {
                if mfaToken != nil {
                    Button("Back") { mfaToken = nil; code = ""; error = nil }
                }
                Button(action: submit) {
                    if busy { ProgressView().controlSize(.small) } else { Text(mfaToken == nil ? "Sign In" : "Verify") }
                }
                .keyboardShortcut(.defaultAction)
                .controlSize(.large)
                .disabled(busy)
            }

            if mfaToken == nil {
                Text("Use the address you open Tidepool with in your browser.")
                    .font(.footnote)
                    .foregroundStyle(.tertiary)
            }
        }
        .padding(40)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(.background)
        .onAppear { focus = server.isEmpty ? .server : .username }
    }

    private func submit() {
        guard !busy else { return }
        error = nil
        guard let url = AppSession.normalize(server) else { error = "Enter your Tidepool address."; return }
        busy = true
        Task {
            defer { busy = false }
            do {
                if let token = mfaToken {
                    try await session.submitCode(server: url, mfaToken: token, code: code.trimmingCharacters(in: .whitespaces))
                } else {
                    guard !username.isEmpty, !password.isEmpty else { error = "Enter your username and password."; return }
                    switch try await session.login(server: url, username: username.trimmingCharacters(in: .whitespaces), password: password) {
                    case .done: break
                    case .needsCode(let t): mfaToken = t; focus = .code
                    }
                }
                if session.isSignedIn { await Favorites.shared.refresh() }
            } catch APIError.offline {
                error = "Couldn't reach \(url.host ?? "the server"). Check the address and your connection."
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}
