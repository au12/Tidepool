import SwiftUI

struct LoginView: View {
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
        ZStack {
            PoolBackground(tint: Theme.glass, strength: 0.18)
            ScrollView {
                VStack(spacing: 28) {
                    Spacer(minLength: 40)
                    VStack(spacing: 14) {
                        StarfishShape()
                            .fill(LinearGradient(colors: [Theme.coralLight, Theme.coralDeep], startPoint: .topLeading, endPoint: .bottomTrailing))
                            .frame(width: 70, height: 70)
                            .shadow(color: Theme.coral.opacity(0.4), radius: 20, y: 8)
                        Text("Tidepool").font(Theme.display(40, .heavy)).foregroundStyle(Theme.ink)
                        Text(mfaToken == nil ? "Sign in with your music account" : "Enter the 6-digit code from your authenticator app, or a recovery code.")
                            .font(.callout).foregroundStyle(Theme.ink2).multilineTextAlignment(.center)
                    }
                    VStack(spacing: 12) {
                        if mfaToken == nil {
                            field("Server address", text: $server, icon: "globe", field: .server)
                                .keyboardType(.URL).textContentType(.URL)
                            field("Username", text: $username, icon: "person", field: .username)
                                .textContentType(.username)
                            SecureField("", text: $password, prompt: Text("Password").foregroundStyle(Theme.ink3))
                                .textContentType(.password)
                                .focused($focus, equals: .password)
                                .submitLabel(.go)
                                .onSubmit(submit)
                                .modifier(FieldStyle(icon: "lock"))
                        } else {
                            field("Code", text: $code, icon: "number", field: .code)
                                .keyboardType(.numberPad).textContentType(.oneTimeCode)
                        }
                    }
                    if let error {
                        Text(error).font(.footnote.weight(.medium)).foregroundStyle(Theme.coral).multilineTextAlignment(.center)
                    }
                    Button(action: submit) {
                        HStack {
                            if busy { ProgressView().tint(Theme.glassInk) }
                            Text(mfaToken == nil ? "Sign in" : "Verify").font(.headline)
                        }
                        .frame(maxWidth: .infinity, minHeight: 52)
                        .foregroundStyle(Theme.glassInk)
                        .background(Theme.glass, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    }
                    .buttonStyle(SquishStyle())
                    .disabled(busy)
                    if mfaToken != nil {
                        Button("Back") { mfaToken = nil; code = ""; error = nil }.foregroundStyle(Theme.ink2)
                    } else {
                        Text("Use the same address you open Tidepool with in the browser, like music.example.com.")
                            .font(.footnote).foregroundStyle(Theme.ink3).multilineTextAlignment(.center)
                    }
                }
                .padding(.horizontal, 28)
                .frame(maxWidth: 460)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .onAppear { focus = server.isEmpty ? .server : .username }
    }

    private func field(_ placeholder: String, text: Binding<String>, icon: String, field: Field) -> some View {
        TextField("", text: text, prompt: Text(placeholder).foregroundStyle(Theme.ink3))
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .focused($focus, equals: field)
            .submitLabel(field == .code ? .go : .next)
            .onSubmit {
                switch field {
                case .server: focus = .username
                case .username: focus = .password
                default: submit()
                }
            }
            .modifier(FieldStyle(icon: icon))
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
                    Haptics.success()
                } else {
                    guard !username.isEmpty, !password.isEmpty else { error = "Enter your username and password."; return }
                    switch try await session.login(server: url, username: username.trimmingCharacters(in: .whitespaces), password: password) {
                    case .done: Haptics.success()
                    case .needsCode(let t): mfaToken = t; focus = .code
                    }
                }
            } catch APIError.offline {
                error = "Couldn't reach \(url.host ?? "the server"). Check the address and your connection."
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}

private struct FieldStyle: ViewModifier {
    let icon: String
    func body(content: Content) -> some View {
        HStack(spacing: 12) {
            Image(systemName: icon).foregroundStyle(Theme.ink3).frame(width: 20)
            content.foregroundStyle(Theme.ink)
        }
        .padding(.horizontal, 16)
        .frame(height: 54)
        .background(Theme.surface.opacity(0.8), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Theme.line, lineWidth: 1))
    }
}
