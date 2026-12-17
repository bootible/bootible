package dev.bootible.android.platform

import android.content.Context
import dev.bootible.android.core.ApkResolver
import dev.bootible.android.core.ArchiveInfo
import dev.bootible.android.core.CatalogApp
import dev.bootible.android.core.Download
import dev.bootible.android.core.Downloader
import dev.bootible.android.core.GithubRelease
import dev.bootible.android.core.Resolution
import dev.bootible.android.core.Source
import dev.bootible.android.core.fdroidBuild
import dev.bootible.android.core.parseGithubAssetLinks
import dev.bootible.android.core.parseGithubFeedTags
import dev.bootible.android.core.parseGithubReleases
import dev.bootible.android.core.pickGithubAsset
import dev.bootible.android.core.vendorApkCandidates
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private const val USER_AGENT = "bootible"

private fun open(url: String, method: String = "GET", followRedirects: Boolean = true): HttpURLConnection =
    (URL(url).openConnection() as HttpURLConnection).apply {
        requestMethod = method
        instanceFollowRedirects = followRedirects
        connectTimeout = 15_000
        readTimeout = 30_000
        setRequestProperty("User-Agent", USER_AGENT)
    }

/** A page's text, or null with the status when the server said no. */
private class Page(val status: Int, val text: String?)

private fun fetch(url: String, accept: String? = null): Page {
    val c = open(url)
    try {
        accept?.let { c.setRequestProperty("Accept", it) }
        val status = c.responseCode
        if (status !in 200..299) return Page(status, null)
        return Page(status, c.inputStream.bufferedReader().use { it.readText() })
    } finally {
        c.disconnect()
    }
}

/**
 * Finds each app's APK on the network: the same order as the PC app's
 * apk-resolve.ts. GitHub's API first, its release pages when the API refuses.
 * A network error is "couldn't check": a skip, never a failure.
 *
 * `githubApi` and `githubWeb` are GitHub's; only the self-update emulator test
 * points them at its own feed (a debug build, see Bootible.kt).
 */
class HttpApkResolver(
    private val githubApi: String = "https://api.github.com",
    private val githubWeb: String = "https://github.com",
) : ApkResolver {
    override suspend fun resolve(app: CatalogApp, pkg: String, abis: List<String>): Resolution =
        withContext(Dispatchers.IO) {
            try {
                when (val source = app.android.source) {
                    is Source.Github -> github(source, abis)
                    Source.Fdroid -> fdroid(pkg)
                    is Source.Vendor -> vendor(source.page, pkg)
                    Source.Play -> Resolution.Unavailable("Installs from the Play Store")
                    is Source.Byo -> Resolution.Unavailable("Sold by its maker: get it from ${source.page}")
                }
            } catch (e: IOException) {
                Resolution.Unavailable("Couldn't reach the download site (${e.message ?: "no connection"})")
            }
        }

    private fun github(source: Source.Github, abis: List<String>): Resolution {
        val api = runCatching {
            fetch("$githubApi/repos/${source.repo}/releases?per_page=20", "application/vnd.github+json")
        }.getOrNull()
        if (api?.text != null) {
            val hit = pickGithubAsset(parseGithubReleases(api.text), source.assetPattern, source.prerelease, abis)
                ?: return Resolution.Unavailable("No release of ${source.repo} has a build for this device")
            return Resolution.Found(hit.url, versionName = hit.tag)
        }
        // The API refused (60 calls an hour per address): read the latest
        // release's page instead.
        val tag = (if (source.prerelease) newestTag(source.repo) else latestTag(source.repo))
            ?: return Resolution.Unavailable("GitHub didn't say which release of ${source.repo} is the latest")
        val page = fetch("$githubWeb/${source.repo}/releases/expanded_assets/$tag")
        val html = page.text
            ?: return Resolution.Unavailable("GitHub answered ${page.status} for ${source.repo}'s release")
        val release = GithubRelease(tag = tag, assets = parseGithubAssetLinks(html))
        val hit = pickGithubAsset(listOf(release), source.assetPattern, true, abis)
            ?: return Resolution.Unavailable("${source.repo} $tag has no build for this device")
        return Resolution.Found(hit.url, versionName = hit.tag)
    }

    /** The release GitHub calls the latest, which is never a pre-release. */
    private fun latestTag(repo: String): String? {
        val latest = open("$githubWeb/$repo/releases/latest", followRedirects = false)
        val location = try {
            latest.responseCode
            latest.getHeaderField("Location")
        } finally {
            latest.disconnect()
        }
        return location?.substringAfter("/tag/", "")?.takeIf { it.isNotEmpty() }
    }

    /** The newest release of a project that ships its builds as pre-releases. */
    private fun newestTag(repo: String): String? =
        fetch("$githubWeb/$repo/releases.atom").text?.let { parseGithubFeedTags(it).firstOrNull() }

    private fun fdroid(pkg: String): Resolution {
        val page = fetch("https://f-droid.org/api/v1/packages/$pkg")
        val text = page.text ?: return Resolution.Unavailable("F-Droid answered ${page.status} for $pkg")
        val build = fdroidBuild(pkg, text) ?: return Resolution.Unavailable("F-Droid has no build of $pkg")
        return Resolution.Found(build.url, versionCode = build.versionCode)
    }

    private fun vendor(pageUrl: String, pkg: String): Resolution {
        val page = fetch(pageUrl)
        val html = page.text ?: return Resolution.Unavailable("$pageUrl answered ${page.status}")
        for (url in vendorApkCandidates(pageUrl, html, pkg)) {
            val head = open(url, method = "HEAD")
            val ok = try {
                head.responseCode in 200..299
            } catch (ignored: IOException) {
                false
            } finally {
                head.disconnect()
            }
            if (ok) return Resolution.Found(url)
        }
        return Resolution.Unavailable("No download found on $pageUrl")
    }
}

/** Downloads into the app's cache and reads what the APK says it is. */
class HttpDownloader(private val context: Context) : Downloader {
    override suspend fun download(url: String, pkg: String, onProgress: (Float?) -> Unit): Download =
        withContext(Dispatchers.IO) {
            val dir = File(context.cacheDir, "apks").apply { mkdirs() }
            val file = File(dir, "$pkg.apk")
            val c = try {
                open(url).also { it.connect() }
            } catch (e: IOException) {
                return@withContext Download.Unreachable("Couldn't connect to download it (${e.message ?: "no connection"})")
            }
            try {
                val status = c.responseCode
                if (status !in 200..299) return@withContext Download.Broken("The download server answered $status")
                val total = c.contentLengthLong.takeIf { it > 0 }
                var done = 0L
                var lastReported = -1
                c.inputStream.use { input ->
                    file.outputStream().use { out ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            val n = input.read(buf)
                            if (n < 0) break
                            out.write(buf, 0, n)
                            done += n
                            val pct = total?.let { (done * 100 / it).toInt() } ?: -1
                            if (pct != lastReported) {
                                lastReported = pct
                                onProgress(total?.let { done.toFloat() / it })
                            }
                        }
                    }
                }
                if (total != null && done != total) {
                    file.delete()
                    return@withContext Download.Broken("The download stopped part way ($done of $total bytes)")
                }
                Download.Done(file, archiveInfo(file))
            } catch (e: IOException) {
                file.delete()
                Download.Unreachable("The connection dropped while downloading (${e.message ?: "no detail"})")
            } finally {
                c.disconnect()
            }
        }

    private fun archiveInfo(file: File): ArchiveInfo? {
        // The flags overload is API 33+; this one works on every version bootible runs on.
        val info = context.packageManager.getPackageArchiveInfo(file.path, 0) ?: return null
        val code = info.longVersionCode
        return ArchiveInfo(info.packageName, code, info.versionName)
    }
}
