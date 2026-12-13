package dev.bootible.android.core

import java.io.File
import kotlinx.coroutines.CancellationException

/**
 * bootible updating itself: it looks on bootible's GitHub releases for a newer
 * `bootible-android.apk`, downloads it, checks it is signed with the same
 * certificate as the running app, and offers it. Installing hands it to
 * Android's PackageInstaller, which asks the person to confirm.
 *
 * It reuses the app installer's ports: the GitHub lookup (ApkResolver), the
 * download (Downloader) and the PackageInstaller session (AppInstaller).
 *
 * No false failures: no network, GitHub refusing or rate-limiting, or a release
 * with no APK mean "no update", and are only logged. The person sees something
 * only when there is an update to install, or when one can't be installed over
 * this copy (signed with another certificate).
 */

/** The repository whose releases carry the app. */
const val SELF_REPO = "bootible/bootible"

/** How long after a look bootible looks again, when it comes back to the front. */
const val SELF_CHECK_EVERY_MS = 4L * 60 * 60 * 1000

sealed interface SelfUpdate {
    data object None : SelfUpdate

    /** Downloaded, checked, and waiting for the person to install it. */
    data class Ready(val version: String, val file: File) : SelfUpdate

    /** There is a newer version, but Android won't install it over this copy. */
    data class Blocked(val version: String, val reason: String) : SelfUpdate
}

/** The certificates an APK is signed with, as SHA-256 digests: the current
 *  signers, and the signers before them when the key was rotated. */
data class Signers(val current: Set<String>, val history: Set<String> = current)

fun interface SigningCheck {
    /** The signers of the running app and of `apk`, or null when either can't be read. */
    fun signers(apk: File): Pair<Signers, Signers>?
}

/** Whether Android would take `update` over the installed app: every signer of
 *  the installed copy is a signer of the update, now or before a key rotation. */
fun signersMatch(installed: Signers, update: Signers): Boolean =
    installed.current.isNotEmpty() && (update.current + update.history).containsAll(installed.current)

private val SEMVER = Regex("""^[vV]?(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$""")

/**
 * Semantic-version order: numbers part by part, then a pre-release ("-alpha.2")
 * before the release it leads to, compared identifier by identifier. Null when
 * either isn't a version.
 */
fun compareSemver(a: String?, b: String?): Int? {
    val ma = SEMVER.matchEntire(a?.trim().orEmpty()) ?: return null
    val mb = SEMVER.matchEntire(b?.trim().orEmpty()) ?: return null
    val na = ma.groupValues[1].split('.').map { it.toLongOrNull() ?: return null }
    val nb = mb.groupValues[1].split('.').map { it.toLongOrNull() ?: return null }
    for (i in 0 until maxOf(na.size, nb.size)) {
        val d = na.getOrElse(i) { 0L }.compareTo(nb.getOrElse(i) { 0L })
        if (d != 0) return d
    }
    val pa = ma.groupValues[2]
    val pb = mb.groupValues[2]
    if (pa.isEmpty() || pb.isEmpty()) return pb.length.coerceAtMost(1) - pa.length.coerceAtMost(1)
    val ia = pa.split('.')
    val ib = pb.split('.')
    for (i in 0 until minOf(ia.size, ib.size)) {
        val x = ia[i]
        val y = ib[i]
        val xn = x.toLongOrNull()
        val yn = y.toLongOrNull()
        val d = when {
            xn != null && yn != null -> xn.compareTo(yn)
            xn != null -> -1
            yn != null -> 1
            else -> x.compareTo(y)
        }
        if (d != 0) return d
    }
    return ia.size.compareTo(ib.size)
}

class SelfUpdater(
    private val pkg: String,
    private val installed: InstalledApps,
    private val resolver: ApkResolver,
    private val downloader: Downloader,
    private val installer: AppInstaller,
    private val signing: SigningCheck,
    private val log: (String) -> Unit,
) {
    /** The app itself, as the installer's ports know apps: `bootible-android.apk`
     *  on bootible's releases (the Release workflow names it). Pre-releases count:
     *  every release is an alpha or beta until launch, and there is one channel
     *  until then. At launch this changes, so stable copies get stable releases. */
    private val self = CatalogApp(
        id = "bootible",
        name = "bootible",
        android = AndroidInstall(pkg, Source.Github(SELF_REPO, """^bootible-android\.apk$""", prerelease = true)),
    )

    /** Look for a newer release, and download and check it when there is one.
     *  Anything unexpected on the way (an odd answer from GitHub, say) is no
     *  update too: a look for updates never stops bootible. */
    suspend fun check(): SelfUpdate = try {
        look()
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        none("the look failed (${e.message ?: e.javaClass.simpleName})")
    }

    private suspend fun look(): SelfUpdate {
        val have = installed.versionOf(pkg) ?: return none("this copy's version can't be read")
        val found = when (val r = resolver.resolve(self, pkg, emptyList())) {
            is Resolution.Unavailable -> return none(r.reason)
            is Resolution.Found -> r
        }
        val version = found.versionName?.removePrefix("v")?.removePrefix("V")
            ?: return none("the release has no version")
        val order = compareSemver(version, have.name)
            ?: return none("can't compare $version with ${have.name}")
        if (order <= 0) return none("$version is not newer than ${have.name}")

        val done = when (val d = downloader.download(found.url, pkg) {}) {
            is Download.Unreachable -> return none(d.reason)
            is Download.Broken -> return none(d.reason)
            is Download.Done -> d
        }
        return checkDownload(version, have, done.file, done.archive)
    }

    private fun checkDownload(version: String, have: InstalledVersion, file: File, archive: ArchiveInfo?): SelfUpdate {
        if (archive == null || archive.packageName != pkg) {
            file.delete()
            return none("the release's APK is not bootible")
        }
        if (archive.versionCode <= have.code) {
            file.delete()
            return none("the release's APK (version code ${archive.versionCode}) is not newer than ${have.code}")
        }
        val signers = signing.signers(file)
        if (signers != null && !signersMatch(signers.first, signers.second)) {
            file.delete()
            log("update refused: bootible $version is signed with a different certificate")
            return SelfUpdate.Blocked(
                version,
                "bootible $version is out, but it is signed with a different key from this copy, so Android won't install it over this one. Uninstall bootible, then install $version from bootible's releases page.",
            )
        }
        // Signers that can't be read: Android checks them itself when installing.
        return SelfUpdate.Ready(version, file)
    }

    /** Hand the update to Android, which asks the person to confirm. On success
     *  Android replaces this app, so nothing after that runs. */
    suspend fun install(update: SelfUpdate.Ready): InstallResult = installer.install(update.file, pkg)

    private fun none(reason: String): SelfUpdate {
        log("no update found: $reason")
        return SelfUpdate.None
    }
}
