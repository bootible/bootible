package dev.bootible.android

import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.util.Log
import dev.bootible.android.core.AccountApi
import dev.bootible.android.core.AccountDownloader
import dev.bootible.android.core.ApkResolver
import dev.bootible.android.core.AppInstaller
import dev.bootible.android.core.AzaharFiles
import dev.bootible.android.core.Catalog
import dev.bootible.android.core.CocoonFolder
import dev.bootible.android.core.DeviceFacts
import dev.bootible.android.core.Downloader
import dev.bootible.android.core.FileNames
import dev.bootible.android.core.InstallPrompt
import dev.bootible.android.core.InstallRunner
import dev.bootible.android.core.InstalledApps
import dev.bootible.android.core.KnownDownloads
import dev.bootible.android.core.LoadedProfileStore
import dev.bootible.android.core.ObtainiumOpener
import dev.bootible.android.core.PendingStoreApps
import dev.bootible.android.core.SelfUpdater
import dev.bootible.android.core.SettingsOpener
import dev.bootible.android.core.StoreOpener
import dev.bootible.android.core.TokenStore
import dev.bootible.android.core.parseCatalog
import dev.bootible.android.platform.ChosenFileNames
import dev.bootible.android.platform.DeviceAzaharFiles
import dev.bootible.android.platform.DeviceCocoonFolder
import dev.bootible.android.platform.HttpAccountApi
import dev.bootible.android.platform.HttpApkResolver
import dev.bootible.android.platform.HttpDownloader
import dev.bootible.android.platform.InstallPermission
import dev.bootible.android.platform.KeystoreTokenStore
import dev.bootible.android.platform.ObtainiumLinkOpener
import dev.bootible.android.platform.PackageManagerApps
import dev.bootible.android.platform.PackageSigning
import dev.bootible.android.platform.PlayStoreOpener
import dev.bootible.android.platform.SavedKnownDownloads
import dev.bootible.android.platform.SavedLoadedProfile
import dev.bootible.android.platform.SavedStoreApps
import dev.bootible.android.platform.SessionInstaller
import dev.bootible.android.platform.SessionPrompt
import dev.bootible.android.platform.SystemInstallPermission
import dev.bootible.android.platform.SystemSettingsOpener
import dev.bootible.android.platform.launchApp
import dev.bootible.android.platform.readDeviceFacts

/** Everything the screens need from the device and the network, in one place so
 *  the UI tests can swap in fakes (no real network or installs in tests). */
class Graph(
    val catalog: Catalog,
    val installed: InstalledApps,
    val resolver: ApkResolver,
    val downloader: Downloader,
    val installer: AppInstaller,
    /** Android's install prompt, for when it is closed with no answer. */
    val prompt: InstallPrompt,
    val store: StoreOpener,
    val obtainium: ObtainiumOpener,
    /** The device's own settings screens, for what bootible can't change itself. */
    val settings: SettingsOpener,
    val permission: InstallPermission,
    val pendingStoreApps: PendingStoreApps,
    /** The profile in use, kept for the next time bootible starts. */
    val loadedProfile: LoadedProfileStore,
    /** Bring an installed app to the front, by its package. False when it can't be. */
    val openApp: (String) -> Boolean,
    val deviceFacts: () -> DeviceFacts,
    /** The bootible account server, and where this device keeps its sign-in. */
    val account: AccountApi,
    val tokens: TokenStore,
    /** The names of files the person chose in Android's file picker. */
    val fileNames: FileNames,
    /** Cocoon's themes folder, and the Settings screen that lets bootible write
     *  there (null where Android has none). */
    val cocoon: CocoonFolder,
    val filesAccess: () -> Intent?,
    /** Azahar's settings files, for its dual-screen layout. */
    val azahar: AzaharFiles,
    /** What is copied, as text: null when nothing is, or Android won't say (it
     *  tells only the app the person is in). */
    val copied: () -> String?,
    /** bootible's own updates; null where it doesn't update itself (a build made
     *  on a PC, and the tests). */
    val selfUpdater: SelfUpdater? = null,
    /** The downloads bootible has already read, so a run doesn't fetch them again. */
    val knownDownloads: KnownDownloads = KnownDownloads.None,
) {
    fun runner(): InstallRunner = InstallRunner(installed, resolver, downloader, installer, knownDownloads)
}

object Bootible {
    /** Set by instrumented tests before the activity starts. */
    @Volatile
    var testGraph: Graph? = null

    @Volatile
    private var real: Graph? = null

    fun graph(context: Context): Graph = testGraph ?: real ?: synchronized(this) {
        real ?: build(context.applicationContext).also { real = it }
    }

    fun loadCatalog(context: Context): Catalog =
        context.assets.open("catalog.json").bufferedReader().use { parseCatalog(it.readText()) }

    private fun build(context: Context): Graph {
        val catalog = loadCatalog(context)
        val installed = PackageManagerApps(context)
        val downloader = HttpDownloader(context)
        // Only copies signed with the release key update themselves: a test build
        // (debug key) couldn't install a release over itself anyway. A debug build
        // made for the self-update emulator test looks at the test's feed instead
        // of GitHub; SELF_UPDATE_FEED is always empty in a release build.
        val feed = BuildConfig.SELF_UPDATE_FEED
        val selfUpdater = if (BuildConfig.SELF_UPDATE) {
            SelfUpdater(
                pkg = context.packageName,
                installed = installed,
                resolver = if (feed.isEmpty()) HttpApkResolver() else HttpApkResolver(githubApi = feed, githubWeb = feed),
                downloader = downloader,
                installer = SessionInstaller(context, alwaysConfirm = true),
                signing = PackageSigning(context),
                log = { Log.i("bootible", it) },
            )
        } else {
            null
        }
        val cocoon = DeviceCocoonFolder(context)
        val account = HttpAccountApi(BuildConfig.API_BASE)
        val tokens = KeystoreTokenStore(context)
        return Graph(
            catalog = catalog,
            installed = installed,
            resolver = HttpApkResolver(),
            // An app sold by its maker can come from the person's account.
            downloader = AccountDownloader(downloader, account, tokens::load, downloader),
            installer = SessionInstaller(context),
            prompt = SessionPrompt(context),
            store = PlayStoreOpener(context),
            obtainium = ObtainiumLinkOpener(context),
            settings = SystemSettingsOpener(context),
            permission = SystemInstallPermission(context),
            pendingStoreApps = SavedStoreApps(context),
            loadedProfile = SavedLoadedProfile(context),
            openApp = { pkg -> launchApp(context, pkg) },
            deviceFacts = { readDeviceFacts(context, catalog, installed) },
            account = account,
            tokens = tokens,
            fileNames = ChosenFileNames(context),
            cocoon = cocoon,
            filesAccess = cocoon::settingsIntent,
            azahar = DeviceAzaharFiles(context),
            copied = {
                val clip = context.getSystemService(ClipboardManager::class.java)?.primaryClip
                clip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(context)?.toString()
            },
            selfUpdater = selfUpdater,
            knownDownloads = SavedKnownDownloads(context),
        )
    }
}
