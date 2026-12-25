package dev.bootible.android.core

import java.net.URI
import java.net.URLDecoder
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.longOrNull

/**
 * The parsing half of finding an APK's download, ported from core's
 * android-sources.ts (keep the two in step; the tests carry the same cases).
 * The network half is platform/HttpApkResolver.kt.
 */

/** `stamp`: what tells this exact file from one uploaded later under the same
 *  name, when GitHub says (its API does; a release's web page doesn't). */
data class GithubAsset(val name: String, val url: String, val stamp: String? = null)

data class GithubRelease(
    val tag: String,
    val draft: Boolean = false,
    val prerelease: Boolean = false,
    val assets: List<GithubAsset>,
)

data class AssetHit(val tag: String, val name: String, val url: String, val stamp: String? = null)

/**
 * What a server's headers tell one file at an address from a later one there:
 * its ETag, else when it last changed with its size. Null when the server says
 * neither, so the file is read every time.
 */
fun headStamp(etag: String?, lastModified: String?, length: Long?): String? {
    etag?.trim()?.takeIf { it.isNotEmpty() }?.let { return it }
    val changed = lastModified?.trim()?.takeIf { it.isNotEmpty() } ?: return null
    return listOfNotNull(changed, length?.takeIf { it >= 0 }?.toString()).joinToString(" ")
}

/** The build taken when no build fits the device: the one most handhelds run. */
const val DEFAULT_ABI = "arm64-v8a"

private val REGEX_SPECIAL = Regex("""[.*+?^${'$'}{}()|\[\]\\]""")

/** The asset patterns to try, best first: `{abi}` filled with each of the
 *  device's processor types in its own order, then the default. */
fun assetPatternsFor(pattern: String, abis: List<String>): List<String> {
    if (!pattern.contains("{abi}")) return listOf(pattern)
    return (abis + DEFAULT_ABI).distinct().map { abi ->
        pattern.replace("{abi}", abi.replace(REGEX_SPECIAL) { "\\" + it.value })
    }
}

/** The newest release's asset matching `pattern` (a find, as JavaScript's
 *  RegExp.test). Pre-releases count only when `allowPrerelease`. A build for the
 *  device (`abis`, preferred first) wins over a newer release without one. */
fun pickGithubAsset(
    releases: List<GithubRelease>,
    pattern: String,
    allowPrerelease: Boolean = false,
    abis: List<String> = emptyList(),
): AssetHit? {
    val usable = releases.filter { !it.draft && (!it.prerelease || allowPrerelease) }
    for (p in assetPatternsFor(pattern, abis)) {
        val re = Regex(p)
        for (r in usable) {
            val asset = r.assets.firstOrNull { re.containsMatchIn(it.name) }
            if (asset != null) return AssetHit(r.tag, asset.name, asset.url, asset.stamp)
        }
    }
    return null
}

private val lenientJson = Json { ignoreUnknownKeys = true }

/** GitHub's `GET /repos/{repo}/releases` answer (newest first). */
fun parseGithubReleases(text: String): List<GithubRelease> {
    val root = lenientJson.parseToJsonElement(text)
    if (root !is JsonArray) return emptyList()
    return root.mapNotNull { parseGithubRelease(it as? JsonObject ?: return@mapNotNull null) }
}

private fun JsonObject.string(key: String): String? =
    (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull

private fun parseGithubRelease(o: JsonObject): GithubRelease? {
    val tag = o.string("tag_name") ?: return null
    val assets = (o["assets"] as? JsonArray).orEmpty().mapNotNull { a ->
        val obj = a as? JsonObject ?: return@mapNotNull null
        val name = obj.string("name") ?: return@mapNotNull null
        val url = obj.string("browser_download_url") ?: return@mapNotNull null
        val id = (obj["id"] as? JsonPrimitive)?.longOrNull
        val stamp = listOfNotNull(id?.toString(), obj.string("updated_at")).joinToString(" ")
        GithubAsset(name, url, stamp.ifEmpty { null })
    }
    return GithubRelease(
        tag = tag,
        draft = (o["draft"] as? JsonPrimitive)?.booleanOrNull ?: false,
        prerelease = (o["prerelease"] as? JsonPrimitive)?.booleanOrNull ?: false,
        assets = assets,
    )
}

private val ASSET_LINK = Regex("""href="(/[^"]+/releases/download/[^"]+)"""")

/** Asset links on GitHub's `releases/expanded_assets/<tag>` page, for when the
 *  API refuses (60 calls an hour per address). */
fun parseGithubAssetLinks(html: String): List<GithubAsset> =
    ASSET_LINK.findAll(html).mapNotNull { m ->
        val path = m.groupValues[1]
        val name = path.substringAfterLast('/')
        if (name.isEmpty()) null else GithubAsset(decodeUriComponent(name), "https://github.com$path")
    }.toList()

private val FEED_TAG = Regex("""/releases/tag/([^"<]+)"""")

/** The newest tags in a project's `releases.atom` feed, newest first. Unlike the
 *  releases/latest page it lists pre-releases, and it has no hourly limit. */
fun parseGithubFeedTags(atom: String): List<String> =
    FEED_TAG.findAll(atom).map { decodeUriComponent(it.groupValues[1]) }.distinct().toList()

/** decodeURIComponent: percent escapes only ("+" stays a plus). */
private fun decodeUriComponent(s: String): String =
    URLDecoder.decode(s.replace("+", "%2B"), "UTF-8")

/** f-droid.org's suggested build of `pkg`, from /api/v1/packages/<pkg>. */
data class FdroidBuild(val url: String, val versionCode: Long)

fun fdroidBuild(pkg: String, apiJson: String): FdroidBuild? {
    val root = runCatching { lenientJson.parseToJsonElement(apiJson) }.getOrNull() as? JsonObject
        ?: return null
    val code = (root["suggestedVersionCode"] as? JsonPrimitive)
        ?.takeIf { !it.isString }?.longOrNull ?: return null
    return FdroidBuild("https://f-droid.org/repo/${pkg}_$code.apk", code)
}

/** Dotted versions compared number by number ("1.22.2" > "1.9.9"). */
private fun compareVersions(a: String, b: String): Int {
    val pa = a.split('.').map { it.toLong() }
    val pb = b.split('.').map { it.toLong() }
    for (i in 0 until maxOf(pa.size, pb.size)) {
        val d = (pa.getOrElse(i) { 0 }).compareTo(pb.getOrElse(i) { 0 })
        if (d != 0) return d
    }
    return 0
}

private val LIBRETRO_VERSION = Regex("""href="/stable/(\d+(?:\.\d+)+)/"""")
private val PPSSPP_APK = Regex("""href="(https://www\.ppsspp\.org/files/[\w.]+/ppsspp\.apk)"""")

private val DOTTED_VERSION = Regex("""\d+(\.\d+)+""")

/** The string in a JSON object's `key`, or null for anything else. */
private fun jsonString(text: String, key: String): String? =
    (runCatching { lenientJson.parseToJsonElement(text) }.getOrNull() as? JsonObject)?.string(key)

/** The device's processor types then the default, of those a vendor builds for. */
private fun abisFrom(built: List<String>, abis: List<String>): List<String> =
    (abis + DEFAULT_ABI).distinct().filter { it in built }

// The page links the newest release and the newest beta: the release is the one
// whose version has no -beta ending.
private val POKEDAISY_APK = Regex("""href="(/dl/v([\d.]+)/PokeDaisy-\2\.apk)"""")
private val DECOMP_BUDDY_APK =
    Regex("""https://github\.com/TanookiStudios/decomp-buddy/releases/download/[\w.-]+/[\w.-]+\.apk""")

/**
 * Candidate APK URLs from a vendor's download page, newest first; empty for a
 * page bootible doesn't know how to read. `pkg`: the package wanted, for a vendor
 * whose per-processor builds are separate apps. `abis`: the device's processor
 * types, preferred first, for a vendor with a build per type.
 */
fun vendorApkCandidates(
    page: String,
    html: String,
    pkg: String = "",
    abis: List<String> = emptyList(),
): List<String> {
    val host = runCatching { URI(page).host }.getOrNull() ?: return emptyList()
    return when (host) {
        "buildbot.libretro.com" -> {
            val build = if (pkg == "com.retroarch.ra32") "ra32" else "aarch64"
            LIBRETRO_VERSION.findAll(html).map { it.groupValues[1] }.distinct().toList()
                .sortedWith { a, b -> compareVersions(b, a) }
                .take(3)
                .map { "https://buildbot.libretro.com/stable/$it/android/RetroArch_$build.apk" }
        }
        "www.ppsspp.org" ->
            PPSSPP_APK.findAll(html).map { it.groupValues[1] }.distinct().take(3).toList()
        "product-details.mozilla.org" -> {
            val v = jsonString(html, "version")?.takeIf { DOTTED_VERSION.matches(it) } ?: return emptyList()
            abisFrom(listOf("arm64-v8a", "armeabi-v7a", "x86_64"), abis).map {
                "https://ftp.mozilla.org/pub/fenix/releases/$v/android/fenix-$v-android-$it/fenix-$v.multi.android-$it.apk"
            }
        }
        "updates.signal.org" ->
            listOfNotNull(jsonString(html, "url")?.takeIf { it.startsWith("https://updates.signal.org/android/") })
        // A folder listing with one APK per processor type; each address sends the
        // download to a mirror near the person.
        "get.videolan.org" ->
            abisFrom(listOf("arm64-v8a", "armeabi-v7a", "x86_64", "x86"), abis).mapNotNull { abi ->
                Regex("""href="(VLC-Android-[\d.]+-$abi\.apk)"""").find(html)
                    ?.let { "https://get.videolan.org/vlc-android/last/${it.groupValues[1]}" }
            }
        "pokedaisy.com" ->
            listOfNotNull(POKEDAISY_APK.find(html)?.let { "https://pokedaisy.com${it.groupValues[1]}" })
        "decompbuddy.com" -> listOfNotNull(DECOMP_BUDDY_APK.find(html)?.value)
        "stable.eden-emu.dev" -> {
            val root = runCatching { lenientJson.parseToJsonElement(html) }.getOrNull() as? JsonObject
                ?: return emptyList()
            val release = parseGithubRelease(root) ?: return emptyList()
            listOfNotNull(
                pickGithubAsset(listOf(release), """^Eden-Android-v[\d.]+-standard\.apk$""")?.url,
            )
        }
        // A Forgejo site's release list: GitHub-shaped, newest first. Banana Native
        // is the project read from it, and its team has shipped previews only, so
        // the newest release counts whether or not it is a preview.
        "git.eden-emu.dev" -> listOfNotNull(
            pickGithubAsset(
                runCatching { parseGithubReleases(html) }.getOrDefault(emptyList()),
                """^banana-native-[\w.-]+\.apk$""",
                allowPrerelease = true,
            )?.url,
        )
        else -> emptyList()
    }
}
