package dev.bootible.android.platform

import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.content.pm.SigningInfo
import android.hardware.display.DisplayManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.view.Display
import dev.bootible.android.core.AppInstaller
import dev.bootible.android.core.Catalog
import dev.bootible.android.core.DeviceFacts
import dev.bootible.android.core.InstallPrompt
import dev.bootible.android.core.InstallResult
import dev.bootible.android.core.InstalledApps
import dev.bootible.android.core.InstalledVersion
import dev.bootible.android.core.KeptProfile
import dev.bootible.android.core.KnownDownloads
import dev.bootible.android.core.LoadedProfileStore
import dev.bootible.android.core.ObtainiumOpener
import dev.bootible.android.core.PendingStoreApps
import dev.bootible.android.core.SettingsOpener
import dev.bootible.android.core.SettingsScreen
import dev.bootible.android.core.SigningCheck
import dev.bootible.android.core.Signers
import dev.bootible.android.core.StoreOpener
import dev.bootible.android.core.keptProfileText
import dev.bootible.android.core.parseKeptProfile
import dev.bootible.android.core.vendorOf
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Installed apps and their versions, from PackageManager (QUERY_ALL_PACKAGES
 *  lets bootible see every app, as `pm list packages` does over the cable). */
class PackageManagerApps(private val context: Context) : InstalledApps {
    override fun versionOf(pkg: String): InstalledVersion? = try {
        val info = context.packageManager.getPackageInfo(pkg, 0)
        InstalledVersion(info.longVersionCode, info.versionName, fromPlay = installerOf(pkg) == PLAY_STORE)
    } catch (ignored: PackageManager.NameNotFoundException) {
        null
    }

    private fun installerOf(pkg: String): String? =
        if (Build.VERSION.SDK_INT >= 30) {
            context.packageManager.getInstallSourceInfo(pkg).installingPackageName
        } else {
            context.packageManager.getInstallerPackageName(pkg)
        }
}

/** Google's Play Store. */
private const val PLAY_STORE = "com.android.vending"

/** What this device says about itself. */
fun readDeviceFacts(context: Context, catalog: Catalog, apps: InstalledApps): DeviceFacts {
    val dm = context.getSystemService(DisplayManager::class.java)
    val main = dm.getDisplay(Display.DEFAULT_DISPLAY)
    val mode = main?.mode
    return DeviceFacts(
        model = Build.MODEL.orEmpty(),
        manufacturer = Build.MANUFACTURER.orEmpty(),
        resolution = mode?.let { "${it.physicalWidth}x${it.physicalHeight}" },
        abis = Build.SUPPORTED_ABIS.toList(),
        vendor = vendorOf(catalog.vendors) { apps.versionOf(it) != null },
    )
}

/** Whether Android lets bootible install apps ("Install unknown apps"). */
interface InstallPermission {
    fun granted(): Boolean

    /** The Settings screen where the person allows it. */
    fun settingsIntent(): Intent
}

class SystemInstallPermission(private val context: Context) : InstallPermission {
    override fun granted(): Boolean = context.packageManager.canRequestPackageInstalls()

    override fun settingsIntent(): Intent =
        Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
}

/** Opens an app's page in the Play Store itself, so a device with another store
 *  (Aurora) doesn't stop to ask which one to use. */
class PlayStoreOpener(private val context: Context) : StoreOpener {
    override fun open(pkg: String): Boolean = try {
        context.startActivity(
            Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$pkg"))
                .setPackage(PLAY_STORE)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        true
    } catch (ignored: ActivityNotFoundException) {
        false
    }
}

/** AYN's settings app and its main screen, read off a Thor. */
private const val AYN_SETTINGS = "com.odin.settings"
private const val AYN_SETTINGS_MAIN = "com.ro.settings.activity.MainSettingsActivity"

/** Opens the device's own settings at the screen a setting is on. A screen an
 *  older Android lacks falls back to the one above it. */
class SystemSettingsOpener(private val context: Context) : SettingsOpener {
    override fun open(screen: SettingsScreen): Boolean = intents(screen).any(::start)

    private fun intents(screen: SettingsScreen): List<Intent> = when (screen) {
        SettingsScreen.AutoRotate ->
            listOf(Intent("android.settings.AUTO_ROTATE_SETTINGS"), Intent(Settings.ACTION_DISPLAY_SETTINGS))
        SettingsScreen.DeveloperOptions -> listOf(Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS))
        SettingsScreen.Ayn -> listOf(Intent(Intent.ACTION_MAIN).setClassName(AYN_SETTINGS, AYN_SETTINGS_MAIN))
    }

    private fun start(intent: Intent): Boolean = try {
        context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    } catch (ignored: ActivityNotFoundException) {
        false
    } catch (ignored: SecurityException) {
        false
    }
}

/** Opens a hand-over link in Obtainium itself, which shows the list and adds
 *  nothing until the person taps Continue. */
class ObtainiumLinkOpener(private val context: Context) : ObtainiumOpener {
    override fun open(pkg: String, link: String): Boolean = try {
        context.startActivity(
            Intent(Intent.ACTION_VIEW, Uri.parse(link))
                .setPackage(pkg)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        true
    } catch (ignored: ActivityNotFoundException) {
        false
    }
}

/** The unfinished Play Store list, in bootible's own preferences. */
class SavedStoreApps(context: Context) : PendingStoreApps {
    private val prefs = context.getSharedPreferences("setup", Context.MODE_PRIVATE)

    override fun load(): Set<String> = prefs.getStringSet(KEY, emptySet()).orEmpty().toSet()

    override fun save(ids: Set<String>) {
        prefs.edit().putStringSet(KEY, ids).apply()
    }

    private companion object {
        const val KEY = "play-store-apps"
    }
}

/** The profile in use, in bootible's own preferences. */
class SavedLoadedProfile(context: Context) : LoadedProfileStore {
    private val prefs = context.getSharedPreferences("setup", Context.MODE_PRIVATE)

    override fun load(): KeptProfile? = prefs.getString(KEY, null)?.let(::parseKeptProfile)

    override fun save(kept: KeptProfile?) {
        val edit = prefs.edit()
        if (kept == null) edit.remove(KEY) else edit.putString(KEY, keptProfileText(kept))
        edit.apply()
    }

    private companion object {
        const val KEY = "loaded-profile"
    }
}

/** Bring an installed app to the front, as tapping its icon does. False when
 *  it has nothing to open. */
fun launchApp(context: Context, pkg: String): Boolean {
    val intent = context.packageManager.getLaunchIntentForPackage(pkg) ?: return false
    return try {
        context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    } catch (ignored: ActivityNotFoundException) {
        false
    }
}

/** The version code of each download bootible has read, in its own preferences:
 *  one entry per app, for the file it last read. */
class SavedKnownDownloads(context: Context) : KnownDownloads {
    private val prefs = context.getSharedPreferences("downloads", Context.MODE_PRIVATE)

    override fun codeOf(pkg: String, file: String): Long? {
        val kept = prefs.getString(pkg, null) ?: return null
        val code = kept.substringBefore(' ').toLongOrNull() ?: return null
        return code.takeIf { kept.substringAfter(' ', "") == file }
    }

    override fun remember(pkg: String, file: String, code: Long) {
        prefs.edit().putString(pkg, "$code $file").apply()
    }
}

/** Outcomes of committed installer sessions, by session id. */
object InstallResults {
    private val waiting = ConcurrentHashMap<Int, CompletableDeferred<Intent>>()

    /** The session Android is asking the person about, with its confirm screen. */
    @Volatile
    private var asking: Pair<Int, Intent>? = null

    fun register(sessionId: Int): CompletableDeferred<Intent> =
        CompletableDeferred<Intent>().also { waiting[sessionId] = it }

    fun complete(sessionId: Int, intent: Intent) {
        if (asking?.first == sessionId) asking = null
        waiting.remove(sessionId)?.complete(intent)
    }

    /** Android is asking about a session bootible is waiting on. */
    fun asked(sessionId: Int, confirm: Intent) {
        if (waiting.containsKey(sessionId)) asking = sessionId to confirm
    }

    fun asking(): Pair<Int, Intent>? = asking
}

/** Android's prompt for the session being installed: shown again, or given up. */
class SessionPrompt(private val context: Context) : InstallPrompt {
    override fun waiting(): Boolean = InstallResults.asking() != null

    override fun askAgain() {
        val (_, confirm) = InstallResults.asking() ?: return
        try {
            context.startActivity(Intent(confirm).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (ignored: ActivityNotFoundException) {
            // No prompt to show: Skip this app is still there.
        }
    }

    override fun skip() {
        val (sessionId, _) = InstallResults.asking() ?: return
        val cancelled = Intent().putExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE_ABORTED)
        InstallResults.complete(sessionId, cancelled)
        try {
            context.packageManager.packageInstaller.abandonSession(sessionId)
        } catch (ignored: SecurityException) {
            // Already gone.
        }
    }
}

/** Gets each session's status from PackageInstaller. A session that needs the
 *  person to confirm sends its confirm screen first: bootible shows it. */
class InstallResultReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val sessionId = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1)
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            val confirm = if (Build.VERSION.SDK_INT >= 33) {
                intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
            } else {
                intent.extras?.get(Intent.EXTRA_INTENT) as? Intent
            }
            if (confirm == null) {
                InstallResults.complete(sessionId, intent)
                return
            }
            InstallResults.asked(sessionId, confirm)
            context.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            return
        }
        InstallResults.complete(sessionId, intent)
    }
}

/** Installs an APK with a PackageInstaller session. Android asks the person to
 *  confirm each one, except (from Android 12) an update of an app bootible
 *  installed itself. `alwaysConfirm`: ask even then (bootible's own update). */
class SessionInstaller(private val context: Context, private val alwaysConfirm: Boolean = false) : AppInstaller {
    override suspend fun install(file: File, pkg: String): InstallResult {
        val installer = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(pkg)
            setSize(file.length())
            if (Build.VERSION.SDK_INT >= 31) {
                // Updates of apps bootible installed can go through without asking.
                setRequireUserAction(
                    if (alwaysConfirm) PackageInstaller.SessionParams.USER_ACTION_REQUIRED
                    else PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED,
                )
            }
        }
        val sessionId = withContext(Dispatchers.IO) { installer.createSession(params) }
        val result = InstallResults.register(sessionId)
        try {
            withContext(Dispatchers.IO) {
                installer.openSession(sessionId).use { session ->
                    session.openWrite("base.apk", 0, file.length()).use { out ->
                        file.inputStream().use { it.copyTo(out) }
                        session.fsync(out)
                    }
                    val intent = Intent(context, InstallResultReceiver::class.java).setPackage(context.packageName)
                    val pending = android.app.PendingIntent.getBroadcast(
                        context,
                        sessionId,
                        intent,
                        android.app.PendingIntent.FLAG_UPDATE_CURRENT or android.app.PendingIntent.FLAG_MUTABLE,
                    )
                    session.commit(pending.intentSender)
                }
            }
        } catch (e: Exception) {
            InstallResults.complete(sessionId, Intent())
            installer.abandonSessionQuietly(sessionId)
            if (e is kotlinx.coroutines.CancellationException) throw e
            return InstallResult.Skip("bootible couldn't hand the app to Android (${e.message ?: e.javaClass.simpleName})")
        }
        return try {
            statusToResult(result.await())
        } catch (e: kotlinx.coroutines.CancellationException) {
            // Stopped while Android was still asking: leave no session behind.
            InstallResults.complete(sessionId, Intent())
            installer.abandonSessionQuietly(sessionId)
            throw e
        }
    }

    private fun PackageInstaller.abandonSessionQuietly(id: Int) {
        try {
            abandonSession(id)
        } catch (ignored: SecurityException) {
            // Already gone.
        }
    }
}

/** The certificates of the running app and of a downloaded APK, from
 *  PackageManager, for checking bootible's own update before Android does. */
class PackageSigning(private val context: Context) : SigningCheck {
    override fun signers(apk: File): Pair<Signers, Signers>? {
        val pm = context.packageManager
        val mine = try {
            pm.getPackageInfo(context.packageName, PackageManager.GET_SIGNING_CERTIFICATES).signingInfo
        } catch (ignored: PackageManager.NameNotFoundException) {
            null
        }
        val theirs = pm.getPackageArchiveInfo(apk.path, PackageManager.GET_SIGNING_CERTIFICATES)?.signingInfo
        val installed = mine?.let(::signersOf) ?: return null
        val update = theirs?.let(::signersOf) ?: return null
        return installed to update
    }

    private fun signersOf(info: SigningInfo): Signers {
        val digest = { bytes: ByteArray ->
            MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
        }
        if (info.hasMultipleSigners()) {
            return Signers(info.apkContentsSigners.orEmpty().map { digest(it.toByteArray()) }.toSet(), emptySet())
        }
        // Oldest first; the last is the one signing it now.
        val history = info.signingCertificateHistory.orEmpty().map { digest(it.toByteArray()) }
        return Signers(history.takeLast(1).toSet(), history.toSet())
    }
}

/** STATUS_FAILURE_TIMEOUT, added in API 34. */
private const val STATUS_FAILURE_TIMEOUT = 8

/** What a session's final status means. The person saying no, an app that
 *  doesn't fit this device, and a clash with what's installed are skips; a bad
 *  download or a full device are failures. */
fun statusToResult(intent: Intent): InstallResult = installResultFor(
    intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE),
    intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE),
)

fun installResultFor(status: Int, message: String?): InstallResult {
    val detail = message?.let { " ($it)" }.orEmpty()
    return when (status) {
        PackageInstaller.STATUS_SUCCESS -> InstallResult.Success
        PackageInstaller.STATUS_FAILURE_ABORTED -> InstallResult.Skip("Not installed: the install was cancelled")
        PackageInstaller.STATUS_FAILURE_BLOCKED -> InstallResult.Skip("This device blocked the install$detail")
        PackageInstaller.STATUS_FAILURE_CONFLICT ->
            InstallResult.Skip("A copy from a different maker is installed; uninstall it to switch$detail")
        PackageInstaller.STATUS_FAILURE_INCOMPATIBLE ->
            InstallResult.Skip("This app doesn't run on this device$detail")
        STATUS_FAILURE_TIMEOUT -> InstallResult.Skip("The install timed out waiting for a confirm")
        PackageInstaller.STATUS_FAILURE_INVALID -> InstallResult.Fail("The download isn't a valid app$detail")
        PackageInstaller.STATUS_FAILURE_STORAGE -> InstallResult.Fail("Not enough space on this device$detail")
        else -> InstallResult.Fail("Android refused the install$detail")
    }
}
