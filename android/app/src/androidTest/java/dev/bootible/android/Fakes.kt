package dev.bootible.android

import android.content.Intent
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.test.platform.app.InstrumentationRegistry
import dev.bootible.android.core.AccountApi
import dev.bootible.android.core.ACCOUNT_FILE
import dev.bootible.android.core.AccountToken
import dev.bootible.android.core.ArchiveInfo
import dev.bootible.android.core.AzaharConfig
import dev.bootible.android.core.AzaharFiles
import dev.bootible.android.core.CocoonFolder
import dev.bootible.android.core.DeviceFacts
import dev.bootible.android.core.Fetched
import dev.bootible.android.core.Download
import dev.bootible.android.core.InstallPrompt
import dev.bootible.android.core.InstallResult
import dev.bootible.android.core.InstalledVersion
import dev.bootible.android.core.KeptFile
import dev.bootible.android.core.KeptProfile
import dev.bootible.android.core.LinkAnswer
import dev.bootible.android.core.LinkStart
import dev.bootible.android.core.LoadedProfileStore
import dev.bootible.android.core.PendingStoreApps
import dev.bootible.android.core.ProfileSave
import dev.bootible.android.core.ProfileSummary
import dev.bootible.android.core.Resolution
import dev.bootible.android.core.SettingsScreen
import dev.bootible.android.core.Saved
import dev.bootible.android.core.SavedProfile
import dev.bootible.android.core.SignInRow
import dev.bootible.android.core.StartAnswer
import dev.bootible.android.core.Taken
import dev.bootible.android.core.TokenStore
import dev.bootible.android.platform.InstallPermission
import dev.bootible.android.ui.SetupModel
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.delay
import org.junit.rules.ExternalResource

/** A device with no network and no real installs: every port is a fake. */
class FakeWorld(
    val facts: DeviceFacts = THOR,
    var permissionGranted: Boolean = true,
) {
    val installed = ConcurrentHashMap<String, InstalledVersion>()
    /** Packages whose download can't be found. */
    val unavailable = mutableSetOf<String>()
    val opened = mutableListOf<String>()
    /** The links handed to Obtainium. */
    val handedToObtainium = mutableListOf<String>()
    var hasPlayStore = true
    /** What is copied: null is nothing. */
    @Volatile
    var copied: String? = null

    /** Azahar's settings files on the device by path (null: the storage can't be
     *  read), and the apps bootible ended before writing. */
    @Volatile
    var azaharFiles: Map<String, String>? = emptyMap()
    val stopped = mutableListOf<String>()

    /** The device's own settings screens it has, and the ones bootible opened. */
    var settingsScreens: Set<SettingsScreen> = SettingsScreen.entries.toSet()
    val settingsOpened = mutableListOf<SettingsScreen>()
    /** The Play Store list kept from before bootible started. */
    var pending = emptySet<String>()
    /** The profile in use when bootible was last open, and what it keeps now. */
    @Volatile
    var loadedProfile: KeptProfile? = null
    /** The apps bootible brought to the front, by package. */
    val appsOpened = mutableListOf<String>()

    /** The account server: what it says to a start, and to each ask after it. */
    @Volatile
    var startAnswer: StartAnswer = StartAnswer.Started(LINK)
    @Volatile
    var linkAnswer: LinkAnswer? = LinkAnswer.Waiting
    /** The device names the app gave when it started a sign-in. */
    val startedAs = mutableListOf<String>()
    /** Whether the server can be reached to end a sign-in, and the tokens it ended. */
    @Volatile
    var signOutReaches = true
    val signedOut = mutableListOf<String>()
    /** What the device has kept: null is signed out. */
    @Volatile
    var kept: AccountToken? = null
    /** The account's saved profiles: the list, and each one by id. */
    @Volatile
    var profileList: Fetched<List<ProfileSummary>> = Fetched.Ok(emptyList())
    @Volatile
    var savedProfiles: Map<String, Fetched<SavedProfile>> = emptyMap()
    /** The saves the app sent, and what the account says to each: by default it
     *  keeps it at the next version. */
    val saves = mutableListOf<ProfileSave>()
    @Volatile
    var saveAnswer: (ProfileSave) -> Saved = { Saved.Ok((it.expectVersion ?: 0) + 1) }
    /** Files on the device, by address: what each says it is, null when it is
     *  no Android app. An address not here can't be opened. */
    val files = ConcurrentHashMap<String, ArchiveInfo>()
    val notApps = mutableSetOf<String>()
    /** The addresses of the files that were installed from. */
    val installedFrom = mutableListOf<String>()
    /** Every install waits on Android's prompt until it has an answer, as a
     *  prompt the person closed without answering does. */
    @Volatile
    var promptStaysOpen = false
    @Volatile
    private var openPrompt: CompletableDeferred<InstallResult>? = null
    /** How often bootible showed the prompt again. */
    @Volatile
    var askedAgain = 0

    /** The person says yes to Android's prompt. */
    fun answerPrompt() {
        openPrompt?.complete(InstallResult.Success)
    }
    /** Everywhere the account is signed in. */
    @Volatile
    var signIns: Fetched<List<SignInRow>> = Fetched.Ok(emptyList())
    /** The tokens the profiles were asked for with. */
    val profilesAskedWith = mutableListOf<String>()
    /** What the server says to "has the phone left the saved files' keys?". */
    @Volatile
    var taken: Taken? = Taken.Gone
    /** Whether Android lets bootible write in Cocoon's folder, and what was written there. */
    @Volatile
    var filesAllowed: Boolean? = true
    @Volatile
    var cocoonMarker: String? = null

    fun graph(): Graph {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        return Graph(
            catalog = Bootible.loadCatalog(context),
            installed = { installed[it] },
            resolver = { _, pkg, _ ->
                if (pkg in unavailable) Resolution.Unavailable("Couldn't reach the download site")
                else Resolution.Found("https://example.invalid/$pkg.apk", versionName = "v1.0.0")
            },
            downloader = { url, pkg, progress ->
                val file = File(context.cacheDir, "fake-$pkg.apk")
                if (url.startsWith("content://") || url.startsWith(ACCOUNT_FILE)) {
                    val archive = files[url]
                    if (archive == null && url !in notApps) {
                        Download.Unreachable("Couldn't open the file you chose")
                    } else {
                        Download.Done(file.apply { writeText(url) }, archive)
                    }
                } else {
                    progress(0.5f)
                    delay(150)
                    Download.Done(file.apply { writeText("fake") }, ArchiveInfo(pkg, 1, "1.0.0"))
                }
            },
            installer = { file, pkg ->
                installedFrom += file.readText()
                val answer = if (promptStaysOpen) {
                    val asked = CompletableDeferred<InstallResult>().also { openPrompt = it }
                    try {
                        asked.await()
                    } finally {
                        openPrompt = null
                    }
                } else {
                    InstallResult.Success
                }
                if (answer == InstallResult.Success) {
                    delay(150)
                    installed[pkg] = InstalledVersion(1, "1.0.0")
                }
                answer
            },
            prompt = object : InstallPrompt {
                override fun waiting() = openPrompt != null

                override fun askAgain() {
                    askedAgain++
                }

                override fun skip() {
                    openPrompt?.complete(InstallResult.Skip("Not installed: the install was cancelled"))
                }
            },
            store = { pkg ->
                if (hasPlayStore) opened += pkg
                hasPlayStore
            },
            obtainium = { _, link -> handedToObtainium.add(link) },
            settings = { screen -> (screen in settingsScreens).also { if (it) settingsOpened += screen } },
            permission = object : InstallPermission {
                override fun granted() = permissionGranted
                override fun settingsIntent() = Intent()
            },
            pendingStoreApps = object : PendingStoreApps {
                override fun load() = pending
                override fun save(ids: Set<String>) {
                    pending = ids
                }
            },
            loadedProfile = object : LoadedProfileStore {
                override fun load() = loadedProfile
                override fun save(kept: KeptProfile?) {
                    loadedProfile = kept
                }
            },
            openApp = { pkg -> appsOpened.add(pkg) },
            deviceFacts = { facts },
            account = object : AccountApi {
                override suspend fun startLink(device: String): StartAnswer {
                    startedAs += device
                    return startAnswer
                }

                override suspend fun collect(link: LinkStart): LinkAnswer? = linkAnswer

                override suspend fun signOut(token: String): Boolean {
                    if (signOutReaches) signedOut += token
                    return signOutReaches
                }

                override suspend fun profiles(token: String): Fetched<List<ProfileSummary>> {
                    profilesAskedWith += token
                    return profileList
                }

                override suspend fun profile(token: String, id: String): Fetched<SavedProfile> =
                    savedProfiles[id] ?: Fetched.Failed

                override suspend fun saveProfile(token: String, save: ProfileSave): Saved {
                    saves += save
                    return saveAnswer(save)
                }

                override suspend fun signIns(token: String): Fetched<List<SignInRow>> = signIns

                override suspend fun takeFiles(link: LinkStart): Taken? = taken

                override suspend fun files(token: String): Fetched<List<KeptFile>> = Fetched.Failed

                override suspend fun fileChunk(token: String, id: String, index: Int): Fetched<ByteArray> =
                    Fetched.Failed

                override fun phoneAddress(link: LinkStart) = "https://api.example.invalid/link/${link.id}"
            },
            fileNames = { it.substringAfterLast('/') },
            cocoon = object : CocoonFolder {
                override fun allowed() = filesAllowed

                override fun themesExist() = true

                override fun marker() = cocoonMarker

                override fun write(pictures: Map<String, ByteArray>, themeJson: String, marker: String): Boolean {
                    cocoonMarker = marker
                    return true
                }
            },
            filesAccess = { null },
            azahar = object : AzaharFiles {
                override fun allowed() = filesAllowed

                override fun configs() = azaharFiles?.map { (path, text) -> AzaharConfig(path, text) }

                override fun write(path: String, text: String): Boolean {
                    azaharFiles = azaharFiles.orEmpty() + (path to text)
                    return true
                }

                override fun stop(pkg: String) {
                    stopped += pkg
                }
            },
            copied = { copied },
            tokens = object : TokenStore {
                override fun load() = kept

                override fun save(token: AccountToken) {
                    kept = token
                }

                override fun clear() {
                    kept = null
                }
            },
        )
    }

    companion object {
        /** A sign-in request that never runs out during a test. */
        val LINK = LinkStart("0123456789abcdef0123456789abcdef", "7KQ2", "secret", Long.MAX_VALUE)
        val THOR = DeviceFacts("AYN Thor", "AYN", "1080x1920", listOf("arm64-v8a"), vendor = "ayn")
        val UNKNOWN = DeviceFacts("Pixel 7", "Google", "1080x2400", listOf("arm64-v8a"), vendor = null)
    }
}

/** Turn the pages with Back and Next, as a person would, until the page known
 *  by `key` is up. */
fun ComposeTestRule.openPage(model: SetupModel, key: String) {
    val want = model.steps.indexOfFirst { it.key == key }
    check(want >= 0) { "No page $key in ${model.steps.map { it.key }}" }
    repeat(model.steps.size) {
        val at = model.stepNumber - 1
        if (at == want) return
        onNodeWithTag(if (at < want) "step-next" else "step-back").performClick()
        waitForIdle()
    }
    check(model.stepNumber - 1 == want) { "Never reached page $key: on ${model.step.key}" }
}

/** Turn to the page an app is on. */
fun ComposeTestRule.openPageOf(model: SetupModel, appId: String) {
    val group = model.catalog.groups.first { g -> g.apps.any { it.id == appId } }
    openPage(model, "group:${group.id}")
}

/** Puts the fake world in place before the activity starts. */
class FakeWorldRule(val world: FakeWorld = FakeWorld()) : ExternalResource() {
    override fun before() {
        Bootible.testGraph = world.graph()
    }

    override fun after() {
        Bootible.testGraph = null
    }
}
