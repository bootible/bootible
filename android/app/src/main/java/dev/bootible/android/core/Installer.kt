package dev.bootible.android.core

import java.io.File

/**
 * Installing the chosen apps on this device, one at a time: the on-device version
 * of the PC app's android-executor.ts. The Android parts (network, files,
 * PackageInstaller, Play Store) sit behind the ports below, so the rules are
 * tested on the JVM and the UI tests run against fakes. Apps only the Play Store
 * has are not part of a run: the person installs those from a list at the end.
 *
 * No false failures: Failed means the device or the download is wrong. When
 * bootible couldn't check something (no network, GitHub refusing, nothing fits),
 * the app is Skipped with the reason.
 */

/** What is happening to one app. */
sealed interface AppStatus {
    data object Waiting : AppStatus
    data object Checking : AppStatus
    /** `fraction` 0..1, or null when the size isn't known. */
    data class Downloading(val fraction: Float?) : AppStatus
    /** Android is asking the person to confirm. */
    data object Installing : AppStatus
    data class Installed(val detail: String) : AppStatus
    data class Skipped(val reason: String) : AppStatus
    data class Failed(val reason: String) : AppStatus

    val finished: Boolean get() = this is Installed || this is Skipped || this is Failed
}

/** An installed app's version, from PackageManager. `fromPlay`: the Play Store
 *  installed it and keeps it up to date, and its key can differ from the maker's
 *  own download, which then couldn't replace it. */
data class InstalledVersion(val code: Long, val name: String?, val fromPlay: Boolean = false)

/** What a downloaded APK says it is, from PackageManager.getPackageArchiveInfo. */
data class ArchiveInfo(val packageName: String, val versionCode: Long, val versionName: String?)

fun interface InstalledApps {
    /** The installed version of `pkg`, or null when it isn't installed. */
    fun versionOf(pkg: String): InstalledVersion?
}

/** Where an app's APK is, as far as bootible could tell. */
sealed interface Resolution {
    /** `versionName` / `versionCode`: what the source says the build is, when it
     *  says (a release tag, F-Droid's version code). `stamp`: what tells this
     *  exact file from a later one at the same address, when the source says. */
    data class Found(
        val url: String,
        val versionName: String? = null,
        val versionCode: Long? = null,
        val stamp: String? = null,
    ) : Resolution {
        /** The exact file, for remembering what it held; null when the source
         *  can't tell it from a later upload. */
        val file: String? get() = stamp?.let { "$url $it" }
    }

    /** Couldn't find or couldn't check: a skip with the reason. */
    data class Unavailable(val reason: String) : Resolution
}

fun interface ApkResolver {
    suspend fun resolve(app: CatalogApp, pkg: String, abis: List<String>): Resolution
}

sealed interface Download {
    data class Done(val file: File, val archive: ArchiveInfo?) : Download

    /** The download itself is wrong (an error from the server, a cut-off file). */
    data class Broken(val reason: String) : Download

    /** Couldn't connect: nothing is known to be wrong. */
    data class Unreachable(val reason: String) : Download
}

fun interface Downloader {
    suspend fun download(url: String, pkg: String, onProgress: (Float?) -> Unit): Download

    /** What tells the file at `address` from a later one there, without fetching
     *  it. Null when that can't be told, which is so for a file on the device. */
    suspend fun stampOf(address: String): String? = null
}

sealed interface InstallResult {
    data object Success : InstallResult
    data class Skip(val reason: String) : InstallResult
    data class Fail(val reason: String) : InstallResult
}

fun interface AppInstaller {
    suspend fun install(file: File, pkg: String): InstallResult
}

/**
 * The version code of each download bootible has read, by the exact file
 * (Resolution.Found.file). A release name such as "v0.9-rc1" can't be compared
 * with the installed version, so the APK is downloaded to read its version code;
 * remembered, the same file is not downloaded again only to be skipped.
 */
interface KnownDownloads {
    fun codeOf(pkg: String, file: String): Long?

    fun remember(pkg: String, file: String, code: Long)

    /** Remembers nothing. */
    object None : KnownDownloads {
        override fun codeOf(pkg: String, file: String): Long? = null

        override fun remember(pkg: String, file: String, code: Long) = Unit
    }
}

/**
 * Android's own prompt for the app being installed. Closing it without an
 * answer (a tap beside it, Back) tells bootible nothing, so the install would
 * wait for good: the person is offered the prompt again, or to skip the app.
 */
interface InstallPrompt {
    /** Android asked the person and has had no answer. */
    fun waiting(): Boolean

    /** Show Android's prompt again. */
    fun askAgain()

    /** Give up on this app: its install ends as one the person cancelled. */
    fun skip()
}

fun interface FileNames {
    /** The name a file the person chose shows under, when the app holding it says. */
    fun nameOf(address: String): String?
}

/** The file chosen for an app bootible can't download (one sold by its maker). */
sealed interface ApkChoice {
    data object Checking : ApkChoice

    /** It is the app's APK. `label`: its name and version, for the row. */
    data class Ready(val address: String, val label: String) : ApkChoice

    /** It can't be used, with what to do about it. */
    data class Wrong(val reason: String) : ApkChoice
}

/** What a chosen file is, from reading it: the app's own APK, or why it can't be used. */
fun judgeChosenApk(appName: String, pkg: String, address: String, fileName: String?, read: Download): ApkChoice {
    val file = fileName ?: "That file"
    return when (read) {
        is Download.Unreachable -> ApkChoice.Wrong(read.reason)
        is Download.Broken -> ApkChoice.Wrong(read.reason)
        is Download.Done -> {
            val archive = read.archive
            when {
                archive == null -> ApkChoice.Wrong("$file isn't an Android app. Choose $appName's APK.")
                archive.packageName != pkg ->
                    ApkChoice.Wrong("$file is a different app (${archive.packageName}). Choose $appName's APK.")
                else -> ApkChoice.Ready(
                    address,
                    listOfNotNull(fileName, archive.versionName?.let { "version $it" }).joinToString(", ").ifEmpty { "an APK" },
                )
            }
        }
    }
}

fun interface StoreOpener {
    /** Open `pkg`'s Play Store page. False when there is no Play Store to open. */
    fun open(pkg: String): Boolean
}

/** The Play Store apps chosen and not installed yet, kept so the list is still
 *  there if Android closes bootible while the person is in the Play Store. */
interface PendingStoreApps {
    fun load(): Set<String>

    fun save(ids: Set<String>)
}

/** The leading dotted number of a version or tag ("v1.7.5-beta" gives [1, 7, 5]). */
fun versionNumbers(s: String?): List<Long>? {
    val m = Regex("""^[vV]?(\d+(?:\.\d+)*)""").find(s?.trim().orEmpty()) ?: return null
    return m.groupValues[1].split('.').map { it.toLongOrNull() ?: return null }
}

/**
 * True when the installed copy is known to be the same as or newer than a build
 * the source names by version, before anything is downloaded. Only claimed when
 * both are plain dotted numbers with the same number of parts; anything else is
 * settled by downloading and reading the APK's version code.
 */
fun installedCoversRelease(installed: InstalledVersion, release: Resolution.Found): Boolean {
    release.versionCode?.let { return installed.code >= it }
    val have = versionNumbers(installed.name) ?: return false
    val offered = versionNumbers(release.versionName) ?: return false
    if (have.size != offered.size) return false
    for (i in have.indices) {
        if (have[i] != offered[i]) return have[i] > offered[i]
    }
    return true
}

private fun installedLabel(v: InstalledVersion): String =
    v.name?.let { "version $it" } ?: "version code ${v.code}"

/** One app to install: the catalog entry and the package for this device. */
data class InstallJob(val app: CatalogApp, val pkg: String)

/** A run in one line. `obtainium`: the chosen apps left for Obtainium to
 *  install. `store`: the ones the Play Store installs. A run lists both and
 *  installs neither, so the line adds up to what was chosen. */
fun runLine(installed: Int, skipped: Int, failed: Int, left: Int, store: Int, obtainium: Int = 0): String =
    listOfNotNull(
        "$installed installed · $skipped skipped · $failed failed · $left to go",
        "$obtainium for Obtainium".takeIf { obtainium > 0 },
        "$store from the Play Store".takeIf { store > 0 },
    ).joinToString(" · ")

/** True when this app is left for Obtainium to install: Obtainium follows it,
 *  and it is not Obtainium itself. `obtainiumApp`: Obtainium's id in the catalog
 *  when it installs what it follows in this run, null when bootible installs
 *  everything itself. Installed here too, each app would need updating again
 *  in Obtainium before Obtainium managed it. */
fun leftToObtainium(app: CatalogApp, obtainiumApp: String?): Boolean =
    obtainiumApp != null && app.id != obtainiumApp && app.obtainium != null

/** The jobs a run does for these apps: not the Play Store's, which are the
 *  person's to install, and not the ones left to Obtainium. */
fun planJobs(apps: List<CatalogApp>, abis: List<String>, obtainiumApp: String? = null): List<InstallJob> =
    apps.filter { it.android.source !is Source.Play && !leftToObtainium(it, obtainiumApp) }
        .map { InstallJob(it, it.android.packageFor(abis)) }

class InstallRunner(
    private val installed: InstalledApps,
    private val resolver: ApkResolver,
    private val downloader: Downloader,
    private val installer: AppInstaller,
    private val known: KnownDownloads = KnownDownloads.None,
) {
    /**
     * Install each job in turn, reporting every change of status. Every app ends
     * Installed, Skipped or Failed; one that fails doesn't stop the rest.
     * `stopped` is checked before each app: the rest are skipped. `brought`: the
     * file for an app bootible can't download, by app id: one the person chose
     * on the device, or the one their account keeps (AccountApks.kt).
     */
    suspend fun run(
        jobs: List<InstallJob>,
        abis: List<String>,
        stopped: () -> Boolean = { false },
        brought: Map<String, String> = emptyMap(),
        report: (id: String, status: AppStatus) -> Unit,
    ) {
        for (job in jobs) {
            if (stopped()) {
                report(job.app.id, AppStatus.Skipped("Stopped before this app"))
                continue
            }
            val status = try {
                runOne(job, abis, brought[job.app.id]) { report(job.app.id, it) }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                // Something bootible didn't expect: it couldn't tell whether the
                // device is at fault, so this is not reported as a failure.
                AppStatus.Skipped("bootible couldn't finish this one: ${e.message ?: e.javaClass.simpleName}")
            }
            report(job.app.id, status)
        }
    }

    private suspend fun runOne(
        job: InstallJob,
        abis: List<String>,
        chosenFile: String?,
        report: (AppStatus) -> Unit,
    ): AppStatus {
        val android = job.app.android
        val have = installed.versionOf(job.pkg)
        val fromPlay = have?.takeIf { it.fromPlay } ?: android.playPackage?.let { installed.versionOf(it) }
        if (fromPlay != null) {
            return AppStatus.Skipped("Already installed (${installedLabel(fromPlay)}); the Play Store keeps it up to date")
        }
        return when (val source = android.source) {
            is Source.Byo -> {
                if (chosenFile == null) return AppStatus.Skipped("Sold by its maker: get it from ${source.page}")
                report(AppStatus.Checking)
                val file = downloader.stampOf(chosenFile)?.let { "$chosenFile $it" }
                alreadyRead(job, have, file) ?: install(job, have, chosenFile, chosen = true, remember = file, report)
            }
            else -> download(job, have, abis, report)
        }
    }

    private suspend fun download(
        job: InstallJob,
        have: InstalledVersion?,
        abis: List<String>,
        report: (AppStatus) -> Unit,
    ): AppStatus {
        report(AppStatus.Checking)
        val found = when (val r = resolver.resolve(job.app, job.pkg, abis)) {
            is Resolution.Unavailable -> return AppStatus.Skipped(r.reason)
            is Resolution.Found -> r
        }
        if (have != null && installedCoversRelease(have, found)) {
            return AppStatus.Skipped("Already installed (${installedLabel(have)}), the same or newer")
        }
        alreadyRead(job, have, found.file)?.let { return it }
        report(AppStatus.Downloading(null))
        return install(job, have, found.url, chosen = false, remember = found.file, report)
    }

    /** The skip for the same file as one read before, when what is installed is
     *  no older: its version code is known without fetching it. Null otherwise. */
    private fun alreadyRead(job: InstallJob, have: InstalledVersion?, file: String?): AppStatus? {
        val read = file?.let { known.codeOf(job.pkg, it) }
        return if (have != null && read != null && have.code >= read) {
            AppStatus.Skipped("Already installed (${installedLabel(have)}), the same or newer")
        } else {
            null
        }
    }

    /**
     * Fetch the APK from `address` and install it. `chosen`: it is a file the
     * person brought (chosen on the device, or kept in their account), so a
     * wrong one is theirs to bring again (a skip with the reason), where a wrong
     * download is a failure. `remember`: the exact file this is, to keep its
     * version code under (null: not kept).
     */
    private suspend fun install(
        job: InstallJob,
        have: InstalledVersion?,
        address: String,
        chosen: Boolean,
        remember: String?,
        report: (AppStatus) -> Unit,
    ): AppStatus {
        // A kept file comes over the network, so it shows its progress as a download does.
        val kept = address.startsWith(ACCOUNT_FILE)
        val what = when {
            kept -> "APK in your account"
            chosen -> "file you chose"
            else -> "download"
        }
        val wrong: (String) -> AppStatus = { if (chosen) AppStatus.Skipped(it) else AppStatus.Failed(it) }
        val progress: (Float?) -> Unit = { if (kept || !chosen) report(AppStatus.Downloading(it)) }
        val file = when (val d = downloader.download(address, job.pkg, progress)) {
            is Download.Unreachable -> return AppStatus.Skipped(d.reason)
            is Download.Broken -> return wrong(d.reason)
            is Download.Done -> {
                val archive = d.archive
                if (archive == null) {
                    d.file.delete()
                    return wrong("The $what isn't an Android app")
                }
                if (archive.packageName != job.pkg) {
                    d.file.delete()
                    return wrong("The $what is a different app (${archive.packageName}), not ${job.pkg}")
                }
                remember?.let { known.remember(job.pkg, it, archive.versionCode) }
                if (have != null && have.code >= archive.versionCode) {
                    d.file.delete()
                    return AppStatus.Skipped("Already installed (${installedLabel(have)}), the same or newer")
                }
                d.file
            }
        }
        report(AppStatus.Installing)
        return try {
            when (val r = installer.install(file, job.pkg)) {
                InstallResult.Success -> AppStatus.Installed(
                    installed.versionOf(job.pkg)?.let { "Installed ${installedLabel(it)}" } ?: "Installed",
                )
                is InstallResult.Skip -> AppStatus.Skipped(r.reason)
                is InstallResult.Fail -> AppStatus.Failed(r.reason)
            }
        } finally {
            file.delete()
        }
    }
}
