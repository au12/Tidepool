import SwiftUI

/// The menu bar: a Controls menu like Music's, and places in the View menu.
struct TidepoolCommands: Commands {
    var body: some Commands {
        CommandGroup(replacing: .newItem) {
            Button("New Playlist…") { Nav.shared.newPlaylistSongs = [] }
                .keyboardShortcut("n")
            Divider()
            SongInfoItems()
        }

        CommandGroup(after: .undoRedo) {
            UndoTagEditItem()
        }

        // Replaces the text system's Find menu, which has nothing to find in here.
        CommandGroup(replacing: .textEditing) {
            Button("Find") {
                Nav.shared.selection = .search
                Nav.shared.focusSearch += 1
            }
            .keyboardShortcut("f")
        }

        CommandGroup(before: .windowList) {
            Button("Mini Player") { MiniPlayerController.shared.toggle() }
                .keyboardShortcut("m", modifiers: [.command, .option])
            Divider()
        }

        CommandMenu("Controls") {
            ControlsMenu()
        }

        CommandGroup(before: .sidebar) {
            Button("Home") { Nav.shared.selection = .home }.keyboardShortcut("1")
            Button("Albums") { Nav.shared.selection = .albums }.keyboardShortcut("2")
            Button("Artists") { Nav.shared.selection = .artists }.keyboardShortcut("3")
            Button("Songs") { Nav.shared.selection = .songs }.keyboardShortcut("4")
            Button("Playlists") { Nav.shared.selection = .playlists }.keyboardShortcut("5")
            Button("Favorites") { Nav.shared.selection = .favorites }.keyboardShortcut("6")
            Divider()
            QueueToggleItem()
            Divider()
        }
    }
}

/// Its own view so the titles follow the player (Play or Pause, the repeat state).
private struct ControlsMenu: View {
    @State private var player = Player.shared
    @State private var nav = Nav.shared

    var body: some View {
        Button(player.isPlaying ? "Pause" : "Play") { player.togglePlayPause() }
            .disabled(!player.hasQueue)
        Divider()
        Button("Next") { player.next() }
            .keyboardShortcut(.rightArrow)
            .disabled(!player.hasQueue)
        Button("Previous") { player.previous() }
            .keyboardShortcut(.leftArrow)
            .disabled(!player.hasQueue)
        Divider()
        Button("Volume Up") { player.volume = min(1, player.volume + 0.1) }
            .keyboardShortcut(.upArrow)
        Button("Volume Down") { player.volume = max(0, player.volume - 0.1) }
            .keyboardShortcut(.downArrow)
        Divider()
        Toggle("Shuffle", isOn: Binding(get: { player.shuffle }, set: { _ in player.toggleShuffle() }))
            .keyboardShortcut("s", modifiers: [.command, .option])
        Picker("Repeat", selection: Binding(get: { player.repeatMode }, set: { mode in
            while player.repeatMode != mode { player.cycleRepeat() }
        })) {
            Text("Off").tag(RepeatMode.off)
            Text("All").tag(RepeatMode.all)
            Text("One").tag(RepeatMode.one)
        }
        Button("Shuffle All Music") { player.shuffleAll() }
        Divider()
        Button("Go to Current Song") {
            if let s = player.current { nav.goToAlbum(of: s) }
        }
        .keyboardShortcut("l")
        .disabled(player.current?.albumId == nil)
        Button("Start Radio from Current Song") {
            if let s = player.current { player.startRadio(from: s) }
        }
        .disabled(player.current == nil || player.current?.isPreview == true)
        Divider()
        Menu("Sleep Timer") {
            Button("Off") { player.sleep(minutes: nil) }
            ForEach([15, 30, 45, 60, 90], id: \.self) { m in
                Button("\(m) minutes") { player.sleep(minutes: m) }
            }
            Button("End of This Song") { player.sleepAfterThisSong() }
        }
    }
}

/// File → Get Info (⌘I) and Find and Replace for the songs selected in the list on screen.
private struct SongInfoItems: View {
    @State private var nav = Nav.shared
    @State private var editor = TagEditor.shared

    var body: some View {
        Button("Get Info") { nav.getInfoSongs = nav.selectedSongs }
            .keyboardShortcut("i")
            .disabled(nav.selectedSongs.isEmpty)
        Button("Find and Replace in Tags…") { nav.findReplaceSongs = nav.selectedSongs }
            .keyboardShortcut("f", modifiers: [.command, .option])
            .disabled(nav.selectedSongs.isEmpty || !editor.canEdit)
    }
}

/// Edit → Undo for the last tag edit (the files are put back as they were).
private struct UndoTagEditItem: View {
    @State private var editor = TagEditor.shared

    var body: some View {
        Button(editor.lastOp.map { "Undo \($0.summary)" } ?? "Undo Tag Edit") { editor.undoLast() }
            .disabled(editor.lastOp?.canUndo != true || editor.saving)
    }
}

private struct BrowserToggleItem: View {
    @AppStorage("mac.songs.columnBrowser") private var showBrowser = true
    var body: some View {
        Button(showBrowser ? "Hide Column Browser" : "Show Column Browser") {
            showBrowser.toggle()
            Nav.shared.selection = .songs
        }
        .keyboardShortcut("b")
    }
}

private struct QueueToggleItem: View {
    @State private var nav = Nav.shared
    var body: some View {
        Button(nav.showQueue && nav.inspectorTab == .queue ? "Hide Up Next" : "Show Up Next") { nav.togglePanel(.queue) }
            .keyboardShortcut("u", modifiers: [.command, .option])
        Button(nav.showQueue && nav.inspectorTab == .info ? "Hide Info" : "Show Info") { nav.togglePanel(.info) }
            .keyboardShortcut("i", modifiers: [.command, .option])
        BrowserToggleItem()
    }
}
