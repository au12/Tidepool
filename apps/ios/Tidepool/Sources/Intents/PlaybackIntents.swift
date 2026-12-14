import AppIntents
import Foundation

// Playback controls for widget buttons, Shortcuts and Siri. Compiled into the app and the widget
// extension; as audio playback intents they always run inside the app (started in the background
// if needed), so the widget's copy never does the work itself.

struct TogglePlaybackIntent: AudioPlaybackIntent {
    static var title: LocalizedStringResource = "Play or Pause"
    static var description = IntentDescription("Plays or pauses Tidepool.")

    func perform() async throws -> some IntentResult {
        #if !WIDGET_EXTENSION
        await MainActor.run { Player.shared.togglePlayPause() }
        #endif
        return .result()
    }
}

struct NextTrackIntent: AudioPlaybackIntent {
    static var title: LocalizedStringResource = "Next Song"
    static var description = IntentDescription("Skips to the next song.")

    func perform() async throws -> some IntentResult {
        #if !WIDGET_EXTENSION
        await MainActor.run { Player.shared.next() }
        #endif
        return .result()
    }
}

struct PreviousTrackIntent: AudioPlaybackIntent {
    static var title: LocalizedStringResource = "Previous Song"
    static var description = IntentDescription("Goes back a song.")

    func perform() async throws -> some IntentResult {
        #if !WIDGET_EXTENSION
        await MainActor.run { Player.shared.previous() }
        #endif
        return .result()
    }
}

struct ShuffleFavoritesIntent: AudioPlaybackIntent {
    static var title: LocalizedStringResource = "Shuffle My Favorites"
    static var description = IntentDescription("Shuffles the songs you've favorited.")

    func perform() async throws -> some IntentResult {
        #if !WIDGET_EXTENSION
        try await MusicActions.shuffleFavorites()
        #endif
        return .result()
    }
}

struct ShuffleAllIntent: AudioPlaybackIntent {
    static var title: LocalizedStringResource = "Shuffle All Music"
    static var description = IntentDescription("Shuffles your whole library.")

    func perform() async throws -> some IntentResult {
        #if !WIDGET_EXTENSION
        await MainActor.run { Player.shared.shuffleAll() }
        #endif
        return .result()
    }
}
