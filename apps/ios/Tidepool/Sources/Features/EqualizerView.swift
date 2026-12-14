import SwiftUI

/// Equalizer: a headphone correction from AutoEq, or ten sliders.
struct EqualizerView: View {
    @Environment(Equalizer.self) private var eq
    @State private var query = ""
    @State private var results: [EqSearchResult] = []
    @State private var searching = false
    @State private var error: String?

    var body: some View {
        @Bindable var eq = eq
        List {
            Section {
                Toggle(isOn: $eq.enabled) { Label("Equalizer", systemImage: "slider.vertical.3") }
                HStack {
                    Text("Profile").foregroundStyle(Theme.ink2)
                    Spacer()
                    Text(eq.profileName).foregroundStyle(Theme.ink).lineLimit(1)
                }
            } footer: {
                Text("Applies to everything this iPhone plays, streamed or downloaded. Not to speakers or Chromecasts.")
            }

            Section {
                ForEach(Array(Equalizer.bands.enumerated()), id: \.offset) { i, f in
                    HStack(spacing: 10) {
                        Text(f >= 1000 ? "\(Int(f / 1000))k" : "\(Int(f))").font(.caption.monospacedDigit()).foregroundStyle(Theme.ink2).frame(width: 34, alignment: .trailing)
                        Slider(value: Binding(get: { eq.custom[i] }, set: { eq.setCustom(band: i, gain: ($0 * 2).rounded() / 2) }), in: -12...12)
                        Text(String(format: "%+.1f", eq.custom[i])).font(.caption.monospacedDigit()).foregroundStyle(Theme.ink3).frame(width: 40)
                    }
                }
                HStack {
                    Button(eq.isCustom ? "Flat" : "Use sliders") { if eq.isCustom { eq.resetCustom() } else { eq.useCustom() } }
                    Spacer()
                }
            } header: {
                Text("Custom")
            }

            Section {
                if searching { ProgressView().frame(maxWidth: .infinity) }
                if let error { Text(error).font(.footnote).foregroundStyle(Theme.coral) }
                ForEach(results) { r in
                    Button { pick(r) } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(r.name).foregroundStyle(Theme.ink)
                            Text("Measured by \(r.source)").font(.caption).foregroundStyle(Theme.ink3)
                        }
                    }
                }
            } header: {
                Text("Headphones (AutoEq)")
            } footer: {
                Text("Search for your headphones or earbuds to apply a correction measured for them, so they sound closer to neutral.")
            }
        }
        .searchable(text: $query, prompt: "AirPods Pro, HD 600…")
        .onSubmit(of: .search) { Task { await search() } }
        .scrollContentBackground(.hidden)
        .background(PoolBackground(tint: Theme.glass, strength: 0.1))
        .navigationTitle("Equalizer")
    }

    private func search() async {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard q.count >= 2 else { return }
        searching = true
        defer { searching = false }
        do {
            results = try await eq.search(q)
            error = results.isEmpty ? "No measurements found for “\(q)”." : nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func pick(_ r: EqSearchResult) {
        Task {
            do {
                eq.apply(try await eq.profile(r))
                Haptics.success()
                Toast.show("Using \(r.name)")
            } catch {
                Toast.show(error.localizedDescription)
            }
        }
    }
}
