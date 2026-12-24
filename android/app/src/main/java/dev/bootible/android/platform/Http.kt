package dev.bootible.android.platform

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import dev.bootible.android.core.ApkFiles
import dev.bootible.android.core.ApkResolver
import dev.bootible.android.core.ArchiveInfo
import dev.bootible.android.core.CatalogApp
import dev.bootible.android.core.Download
import dev.bootible.android.core.Downloader
import dev.bootible.android.core.FileNames
import dev.bootible.android.core.GithubRelease
import dev.bootible.android.core.Resolution
import dev.bootible.android.core.Source
import dev.bootible.android.core.fdroidBuild
import dev.bootible.android.core.headStamp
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
                    is Source.Vendor -> vendor(source.page, pkg, abis)
                    is Source.Url -> fixed(source.url)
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
            return Resolution.Found(hit.url, versionName = hit.tag, stamp = hit.stamp)
        }
        // The API refused (60 calls an hour per address): read the latest
        // release's page instead.
        val tags = if (source.prerelease || source.tagPattern != null) feedTags(source) else listOfNotNull(latestTag(source.repo))
        if (tags.isEmpty()) {
            return Resolution.Unavailable("GitHub didn't say which release of ${source.repo} is the latest")
        }
        for (tag in tags) {
            val page = fetch("$githubWeb/${source.repo}/releases/expanded_assets/$tag")
            val html = page.text
                ?: return Resolution.Unavailable("GitHub answered ${page.status} for ${source.repo}'s release")
            val release = GithubRelease(tag = tag, assets = parseGithubAssetLinks(html))
            pickGithubAsset(listOf(release), source.assetPattern, true, abis)
                ?.let { return Resolution.Found(it.url, versionName = it.tag) }
        }
        return Resolution.Unavailable("${source.repo} ${tags.first()} has no build for this device")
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

    /** The newest few releases from the project's feed, which lists what "latest"
     *  leaves out: pre-releases, and the other apps in a shared repository. */
    private fun feedTags(source: Source.Github): List<String> {
        val ours = source.tagPattern?.let(::Regex)
        return fetch("$githubWeb/${source.repo}/releases.atom").text
            ?.let { feed -> parseGithubFeedTags(feed).filter { ours == null || ours.containsMatchIn(it) }.take(3) }
            .orEmpty()
    }

    private fun fdroid(pkg: String): Resolution {
        val page = fetch("https://f-droid.org/api/v1/packages/$pkg")
        val text = page.text ?: return Resolution.Unavailable("F-Droid answered ${page.status} for $pkg")
        val build = fdroidBuild(pkg, text) ?: return Resolution.Unavailable("F-Droid has no build of $pkg")
        return Resolution.Found(build.url, versionCode = build.versionCode)
    }

    private fun vendor(pageUrl: String, pkg: String, abis: List<String>): Resolution {
        val page = fetch(pageUrl)
        val html = page.text ?: return Resolution.Unavailable("$pageUrl answered ${page.status}")
        for (url in vendorApkCandidates(pageUrl, html, pkg, abis)) {
            head(url)?.let { return it }
        }
        return Resolution.Unavailable("No download found on $pageUrl")
    }

    private fun fixed(url: String): Resolution = head(url) ?: Resolution.Unavailable("$url isn't answering")

    /** The file at `url` when the server answers for it, with what its headers
     *  tell it from a later one there. Null when it isn't answering. */
    private fun head(url: String): Resolution.Found? {
        val head = open(url, method = "HEAD")
        return try {
            if (head.responseCode !in 200..299) {
                null
            } else {
                val stamp = headStamp(head.getHeaderField("ETag"), head.getHeaderField("Last-Modified"), head.contentLengthLong)
                Resolution.Found(url, stamp = stamp)
            }
        } catch (ignored: IOException) {
            null
        } finally {
            head.disconnect()
        }
    }
}

/** The start of the address of a file the person chose in Android's file picker. */
private const val CHOSEN_FILE = "content://"

/** The names of files the person chose, from whichever app holds them. */
class ChosenFileNames(private val context: Context) : FileNames {
    override fun nameOf(address: String): String? = runCatching {
        context.contentResolver.query(Uri.parse(address), arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
            ?.use { row -> if (row.moveToFirst()) row.getString(0) else null }
    }.getOrNull()
}

/** Downloads into the app's cache and reads what the APK says it is. A file the
 *  person chose on the device is copied there the same way. */
class HttpDownloader(private val context: Context) : Downloader, ApkFiles {
    override fun fileFor(pkg: String): File = File(File(context.cacheDir, "apks").apply { mkdirs() }, "$pkg.apk")

    private fun copyChosen(address: String, file: File): Download =
        try {
            val input = context.contentResolver.openInputStream(Uri.parse(address))
            if (input == null) {
                Download.Unreachable("Couldn't open the file you chose")
            } else {
                input.use { from -> file.outputStream().use { to -> from.copyTo(to) } }
                Download.Done(file, archive(file))
            }
        } catch (e: IOException) {
            file.delete()
            Download.Unreachable("Couldn't open the file you chose (${e.message ?: "no detail"})")
        } catch (e: SecurityException) {
            file.delete()
            Download.Unreachable("Android no longer lets bootible read the file you chose. Choose it again.")
        }

    override suspend fun download(url: String, pkg: String, onProgress: (Float?) -> Unit): Download =
        withContext(Dispatchers.IO) {
            val file = fileFor(pkg)
            if (url.startsWith(CHOSEN_FILE)) return@withContext copyChosen(url, file)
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
                Download.Done(file, archive(file))
            } catch (e: IOException) {
                file.delete()
                Download.Unreachable("The connection dropped while downloading (${e.message ?: "no detail"})")
            } finally {
                c.disconnect()
            }
        }

    override fun archive(file: File): ArchiveInfo? {
        // The flags overload is API 33+; this one works on every version bootible runs on.
        val info = context.packageManager.getPackageArchiveInfo(file.path, 0) ?: return null
        val code = info.longVersionCode
        return ArchiveInfo(info.packageName, code, info.versionName)
    }
}
