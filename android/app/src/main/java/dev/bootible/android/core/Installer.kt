package dev.bootible.android.core

import java.io.File

/**
 * Installing the chosen apps on this device, one at a time: the on-device version
 * of the PC app's android-executor.ts. The Android parts (network, files,
 * PackageInstaller, Play Store) sit behind the ports below, so the rules are
 * tested on the JVM and the UI tests run against fakes.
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
    /** The Play Store page is open for the person to tap Install. */
    data object InStore : AppStatus
    data class Installed(val detail: String) : AppStatus
    data class Skipped(val reason: String) : AppStatus
    data class Failed(val reason: String) : AppStatus

    val finished: Boolean get() = this is Installed || this is Skipped || this is Failed
}

/** An installed app's version, from PackageManager. */
data class InstalledVersion(val code: Long, val name: String?)

/** What a downloaded APK says it is, from PackageManager.getPackageArchiveInfo. */
data class ArchiveInfo(val packageName: String, val versionCode: Long, val versionName: String?)

fun interface InstalledApps {
    /** The installed version of `pkg`, or null when it isn't installed. */
    fun versionOf(pkg: String): InstalledVersion?
}

/** Where an app's APK is, as far as bootible could tell. */
sealed interface Resolution {
    /** `versionName` / `versionCode`: what the source says the build is, when it
     *  says (a release tag, F-Droid's version code). */
    data class Found(val url: String, val versionName: String? = null, val versionCode: Long? = null) : Resolution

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
}

sealed interface InstallResult {
    data object Success : InstallResult
    data class Skip(val reason: String) : InstallResult
    data class Fail(val reason: String) : InstallResult
}

fun interface AppInstaller {
    suspend fun install(file: File, pkg: String): InstallResult
}

fun interface StoreOpener {
    /** Open `pkg`'s Play Store page and wait until the person is back in bootible.
     *  False when there is no store to open. */
    suspend fun openAndWait(pkg: String): Boolean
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

/** The jobs for these apps, in the order they run: downloads first, then the
 *  Play Store pages (each takes the person out of bootible). */
fun planJobs(apps: List<CatalogApp>, abis: List<String>): List<InstallJob> {
    val (store, direct) = apps.partition { it.android.source is Source.Play }
    return (direct + store).map { InstallJob(it, it.android.packageFor(abis)) }
}

class InstallRunner(
    private val installed: InstalledApps,
    private val resolver: ApkResolver,
    private val downloader: Downloader,
    private val installer: AppInstaller,
    private val store: StoreOpener,
) {
    /**
     * Install each job in turn, reporting every change of status. Every app ends
     * Installed, Skipped or Failed; one that fails doesn't stop the rest.
     * `stopped` is checked before each app: the rest are skipped.
     */
    suspend fun run(
        jobs: List<InstallJob>,
        abis: List<String>,
        stopped: () -> Boolean = { false },
        report: (id: String, status: AppStatus) -> Unit,
    ) {
        for (job in jobs) {
            if (stopped()) {
                report(job.app.id, AppStatus.Skipped("Stopped before this app"))
                continue
            }
            val status = try {
                runOne(job, abis) { report(job.app.id, it) }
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

    private suspend fun runOne(job: InstallJob, abis: List<String>, report: (AppStatus) -> Unit): AppStatus {
        val app = job.app
        val have = installed.versionOf(job.pkg)
        return when (val source = app.android.source) {
            is Source.Play -> {
                if (have != null) {
                    return AppStatus.Skipped("Already installed (${installedLabel(have)}); the Play Store keeps it up to date")
                }
                report(AppStatus.InStore)
                if (!store.openAndWait(job.pkg)) {
                    return AppStatus.Skipped("This device has no Play Store to install it from")
                }
                val now = installed.versionOf(job.pkg)
                if (now != null) AppStatus.Installed("Installed from the Play Store")
                else AppStatus.Skipped("Not installed yet: finish it in the Play Store")
            }
            is Source.Byo -> AppStatus.Skipped("Sold by its maker: get it from ${source.page}")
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
        report(AppStatus.Downloading(null))
        val file = when (val d = downloader.download(found.url, job.pkg) { report(AppStatus.Downloading(it)) }) {
            is Download.Unreachable -> return AppStatus.Skipped(d.reason)
            is Download.Broken -> return AppStatus.Failed(d.reason)
            is Download.Done -> {
                val archive = d.archive
                if (archive == null) {
                    d.file.delete()
                    return AppStatus.Failed("The download isn't an Android app")
                }
                if (archive.packageName != job.pkg) {
                    d.file.delete()
                    return AppStatus.Failed("The download is a different app (${archive.packageName}), not ${job.pkg}")
                }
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
