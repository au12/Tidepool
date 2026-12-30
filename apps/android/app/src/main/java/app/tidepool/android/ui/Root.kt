package app.tidepool.android.ui

import androidx.compose.ui.Alignment
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.ui.zIndex
import androidx.compose.ui.unit.dp
import app.tidepool.android.ui.screens.CastVolumePill
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.LibraryMusic
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Snackbar
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import androidx.activity.compose.BackHandler
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.SongPlaylists
import app.tidepool.android.ui.components.PlaylistSheetHost
import app.tidepool.android.core.Toasts
import app.tidepool.android.playback.PlayerConnection
import app.tidepool.android.ui.screens.AlbumGridScreen
import app.tidepool.android.ui.screens.AlbumScreen
import app.tidepool.android.ui.screens.ArtistScreen
import app.tidepool.android.ui.screens.ArtistsScreen
import app.tidepool.android.ui.screens.DiscoverAlbumScreen
import app.tidepool.android.ui.screens.DiscoverBrowseScreen
import app.tidepool.android.ui.screens.PlaylistEditScreen
import app.tidepool.android.ui.screens.GenreScreen
import app.tidepool.android.ui.screens.GenresScreen
import app.tidepool.android.ui.screens.HomeSectionsScreen
import app.tidepool.android.ui.screens.DiscoverScreen
import app.tidepool.android.ui.screens.DownloadsScreen
import app.tidepool.android.ui.screens.FavoritesScreen
import app.tidepool.android.ui.screens.HomeScreen
import app.tidepool.android.ui.screens.LibraryScreen
import app.tidepool.android.ui.screens.LoginScreen
import app.tidepool.android.ui.screens.MiniPlayer
import app.tidepool.android.ui.screens.NowPlayingScreen
import app.tidepool.android.ui.screens.PlaylistScreen
import app.tidepool.android.ui.screens.PlaylistsScreen
import app.tidepool.android.ui.screens.RequestsScreen
import app.tidepool.android.ui.screens.SearchScreen
import app.tidepool.android.ui.screens.SettingsScreen
import app.tidepool.android.ui.theme.Pool
import app.tidepool.android.ui.components.ReplaceQueueDialog
import app.tidepool.android.ui.screens.EqualizerScreen
import app.tidepool.android.ui.screens.FamilyPlaylistScreen
import app.tidepool.android.ui.screens.FamilyScreen
import app.tidepool.android.ui.screens.RadioScreen
import app.tidepool.android.ui.screens.BrowseScreen
import app.tidepool.android.ui.screens.SongsScreen
import app.tidepool.android.ui.screens.TidalArtistScreen
import app.tidepool.android.ui.screens.TidalTracksScreen
import app.tidepool.android.ui.screens.TodayScreen

private data class TabItem(val route: String, val label: String, val icon: ImageVector)

private val tabs = listOf(
    TabItem("home", "Home", Icons.Rounded.Home),
    TabItem("search", "Search", Icons.Rounded.Search),
    TabItem("library", "Library", Icons.Rounded.LibraryMusic),
    TabItem("discover", "Discover", Icons.Rounded.AutoAwesome),
)

@Composable
fun TidepoolRoot() {
    val app = TidepoolApp.instance
    val token by app.prefs.token.collectAsState()
    Crossfade(token != null, label = "auth") { signedIn ->
        if (signedIn) {
            LaunchedEffect(Unit) {
                PlayerConnection.connect()
                app.favorites.refresh()
            }
            MainScaffold()
        } else {
            LoginScreen()
        }
    }
}

/** The song a playlist's page opens at. */
private val songArgument = navArgument("song") { type = NavType.StringType; nullable = true; defaultValue = null }

@Composable
private fun MainScaffold() {
    val nav = rememberNavController()
    Nav.controller = nav
    val snackbar = remember { SnackbarHostState() }
    val toast by Toasts.message.collectAsState()
    LaunchedEffect(toast) { 
        val t = toast ?: return@LaunchedEffect
        val r = snackbar.showSnackbar(t.text, t.action?.label, duration = if (t.action != null) SnackbarDuration.Long else SnackbarDuration.Short)
        if (r == SnackbarResult.ActionPerformed) t.action?.run?.invoke()
     }
    val playerOpen by Nav.playerOpen.collectAsState()
    val hasQueue by PlayerConnection.hasQueue.collectAsState()
    val stack by nav.currentBackStack.collectAsState()
    // The section a page belongs to is the nearest tab below it in the back stack, so the tab
    // stays highlighted on its sub-pages (Library → Artists → an artist still lights Library).
    val section = stack.asReversed().firstNotNullOfOrNull { e -> tabs.firstOrNull { it.route == e.destination.route }?.route } ?: "home"

    var barHeight by remember { mutableStateOf(0.dp) }
    Box(Modifier.fillMaxSize()) {
        Scaffold(
            containerColor = Pool.bg,
            bottomBar = {
                Column {
                    AnimatedVisibility(hasQueue, enter = slideInVertically { it } + fadeIn(), exit = slideOutVertically { it } + fadeOut()) {
                        MiniPlayer { Nav.playerOpen.value = true }
                    }
                    NavigationBar(containerColor = Pool.bg.copy(alpha = 0.97f), tonalElevation = androidx.compose.ui.unit.Dp(0f)) {
                        tabs.forEach { t ->
                            val selected = section == t.route
                            NavigationBarItem(
                                selected = selected,
                                onClick = {
                                    // Always the top of that section, whether it's the one you're in or another.
                                    Nav.playerOpen.value = false
                                    if (selected && nav.popBackStack(t.route, inclusive = false)) return@NavigationBarItem
                                    nav.navigate(t.route) {
                                        popUpTo(nav.graph.findStartDestination().id) { inclusive = t.route == "home" }
                                        launchSingleTop = true
                                    }
                                },
                                icon = { Icon(t.icon, null) },
                                label = { Text(t.label) },
                                colors = NavigationBarItemDefaults.colors(
                                    selectedIconColor = Pool.glassInk,
                                    selectedTextColor = Pool.glass,
                                    indicatorColor = Pool.glass,
                                    unselectedIconColor = Pool.ink3,
                                    unselectedTextColor = Pool.ink3,
                                ),
                            )
                        }
                    }
                }
            },
        ) { padding ->
            barHeight = padding.calculateBottomPadding()
            NavHost(nav, startDestination = "home", modifier = Modifier.padding(bottom = padding.calculateBottomPadding())) {
                composable("home") { HomeScreen() }
                composable("search") { SearchScreen() }
                composable("library") { LibraryScreen() }
                composable("discover") { TodayScreen() }
                composable("deck?source={source}", listOf(navArgument("source") { type = NavType.StringType; nullable = true; defaultValue = null })) {
                    DiscoverScreen(it.arguments?.getString("source"))
                }
                composable("browse/{path}/{title}") { BrowseScreen(it.arguments?.getString("path") ?: "explore", it.arguments?.getString("title") ?: "") }
                composable("tidalPlaylist/{id}") { TidalTracksScreen("playlist", it.arguments?.getString("id") ?: "") }
                composable("tidalMix/{id}") { TidalTracksScreen("mix", it.arguments?.getString("id") ?: "") }
                composable("tidalArtist/{id}") { TidalArtistScreen(it.arguments?.getString("id") ?: "") }
                composable("songs") { SongsScreen() }
                composable("album/{id}") { AlbumScreen(it.arguments?.getString("id") ?: "") }
                composable("artist/{id}") { ArtistScreen(it.arguments?.getString("id") ?: "") }
                composable("playlist/{id}?song={song}", listOf(songArgument)) { PlaylistScreen(it.arguments?.getString("id") ?: "", it.arguments?.getString("song")) }
                composable("albums/{type}/{title}", listOf(navArgument("type") { type = NavType.StringType }, navArgument("title") { type = NavType.StringType })) {
                    AlbumGridScreen(it.arguments?.getString("type") ?: "newest", it.arguments?.getString("title") ?: "Albums")
                }
                composable("artists") { ArtistsScreen() }
                composable("playlists") { PlaylistsScreen() }
                composable("favorites") { FavoritesScreen() }
                composable("downloads") { DownloadsScreen() }
                composable("settings") { SettingsScreen() }
                composable("discoverBrowse") { DiscoverBrowseScreen() }
                composable("genres") { GenresScreen() }
                composable("genre/{name}") { GenreScreen(it.arguments?.getString("name") ?: "") }
                composable("homeSections") { HomeSectionsScreen() }
                composable("playlistEdit/{id}") { PlaylistEditScreen(it.arguments?.getString("id") ?: "") }
                composable("discoverAlbum/{id}") { DiscoverAlbumScreen(it.arguments?.getString("id") ?: "") }
                composable("requests") { RequestsScreen() }
                composable("family") { FamilyScreen() }
                composable("familyPlaylist/{id}?song={song}", listOf(songArgument)) { FamilyPlaylistScreen(it.arguments?.getString("id") ?: "", it.arguments?.getString("song")) }
                composable("radio") { RadioScreen() }
                composable("equalizer") { EqualizerScreen() }
            }
        }

        ReplaceQueueDialog()
        LaunchedEffect(Unit) { SongPlaylists.restore(); SongPlaylists.refreshIfStale() }

        // The phone's volume buttons while casting: the speaker's volume, at the top of the screen.
        CastVolumePill(Modifier.align(Alignment.TopCenter).statusBarsPadding().padding(top = 8.dp).zIndex(2f))

        AnimatedVisibility(playerOpen, enter = slideInVertically(tween(320)) { it }, exit = slideOutVertically(tween(260)) { it }) {
            BackHandler { Nav.playerOpen.value = false }
            NowPlayingScreen { Nav.playerOpen.value = false }
        }

        // Messages go above everything, or they'd be hidden behind Now Playing.
        SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter).then(if (playerOpen) Modifier.navigationBarsPadding() else Modifier.padding(bottom = barHeight))) {
            Snackbar(it, containerColor = Pool.surface2, contentColor = Pool.ink, actionColor = Pool.glass)
        }
        PlaylistSheetHost()
    }
}
