import SwiftUI
import Observation

@Observable @MainActor
final class Toast {
    static let shared = Toast()
    private(set) var message: String?
    private var hideTask: Task<Void, Never>?

    static func show(_ message: String) {
        shared.message = message
        shared.hideTask?.cancel()
        shared.hideTask = Task {
            try? await Task.sleep(for: .seconds(2.8))
            if !Task.isCancelled { withAnimation { shared.message = nil } }
        }
    }
}

struct ToastOverlay: View {
    @State private var toast = Toast.shared
    var body: some View {
        VStack {
            if let m = toast.message {
                Text(m)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(Theme.ink)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 11)
                    .background(.ultraThinMaterial, in: Capsule())
                    .overlay(Capsule().strokeBorder(Theme.lineStrong, lineWidth: 0.5))
                    .padding(.top, 8)
                    .padding(.horizontal, 24)
                    .transition(.move(edge: .top).combined(with: .opacity))
            }
            Spacer()
        }
        .animation(.spring(duration: 0.35), value: toast.message)
        .allowsHitTesting(false)
    }
}
