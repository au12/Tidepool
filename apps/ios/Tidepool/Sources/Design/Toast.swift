import SwiftUI
import Observation

@Observable @MainActor
final class Toast {
    static let shared = Toast()
    private(set) var message: String?
    /// One thing to tap (Undo).
    private(set) var action: (label: String, run: () -> Void)?
    private var hideTask: Task<Void, Never>?

    static func show(_ message: String, action: String? = nil, _ run: @escaping () -> Void = {}) {
        shared.message = message
        shared.action = action.map { ($0, run) }
        shared.hideTask?.cancel()
        shared.hideTask = Task {
            try? await Task.sleep(for: .seconds(action == nil ? 2.8 : 7))
            if !Task.isCancelled { shared.hide() }
        }
    }

    func hide() {
        withAnimation { message = nil; action = nil }
    }
}

struct ToastOverlay: View {
    @State private var toast = Toast.shared
    var body: some View {
        VStack {
            if let m = toast.message {
                HStack(spacing: 14) {
                    Text(m)
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(Theme.ink)
                        .multilineTextAlignment(.center)
                    if let action = toast.action {
                        Button(action.label) { toast.hide(); action.run() }
                            .font(.subheadline.weight(.bold))
                            .foregroundStyle(Theme.glass)
                            .buttonStyle(.plain)
                    }
                }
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
        .allowsHitTesting(toast.action != nil)
    }
}
