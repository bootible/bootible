package dev.bootible.android.core

import java.net.URI
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * A profile saved from the bootible app on a PC, read from the person's account.
 * For an Android handheld its choices are core's AndroidConfig
 * (packages/core/src/android-config.ts), and this file reads them the way
 * normalizeAndroidConfig does: gaps take the defaults, and anything of the wrong
 * kind is dropped. src/test/fixtures/profiles.json, written by @bootible/core,
 * holds example profiles and what each means; ProfileTest reads them here.
 *
 * The choices are kept as they arrived ([SavedProfile.ui]), so what this app does
 * not know about is never lost.
 */

/** A profile in the account's list. */
@Serializable
data class ProfileSummary(
    val id: String,
    val name: String,
    val version: Int = 1,
    @SerialName("updated_at") val updatedAt: Long = 0,
)

/** One profile, with its choices as the account holds them. */
data class SavedProfile(
    val id: String,
    val name: String,
    /** The device it was made for, by its registry id; null when it does not say. */
    val deviceId: String?,
    val version: Int,
    val ui: JsonObject,
)

private val profileJson = Json { ignoreUnknownKeys = true }

@Serializable
private data class ListBody(val profiles: List<ProfileSummary>)

/** The account's profiles, newest first. Null when the text is not a list of them. */
fun parseProfileList(text: String): List<ProfileSummary>? =
    runCatching { profileJson.decodeFromString(ListBody.serializer(), text) }.getOrNull()
        ?.profiles?.sortedByDescending { it.updatedAt }

@Serializable
private data class ProfileBody(
    val id: String,
    val name: String,
    @SerialName("device_id") val deviceId: String? = null,
    val version: Int = 1,
    @SerialName("ui_json") val uiJson: String = "{}",
)

/** One profile as the server sends it. Choices that are not an object are no choices. */
fun parseSavedProfile(text: String): SavedProfile? {
    val body = runCatching { profileJson.decodeFromString(ProfileBody.serializer(), text) }.getOrNull() ?: return null
    val ui = runCatching { profileJson.parseToJsonElement(body.uiJson) }.getOrNull() as? JsonObject
    return SavedProfile(body.id, body.name, body.deviceId, body.version, ui ?: JsonObject(emptyMap()))
}

/** The profile in use and when it last changed, kept on the device so it is
 *  still the one in use after Android closes bootible. */
data class KeptProfile(val profile: SavedProfile, val updatedAt: Long)

/** Where the device keeps the profile in use. */
interface LoadedProfileStore {
    fun load(): KeptProfile?

    /** Null forgets it. */
    fun save(kept: KeptProfile?)
}

@Serializable
private data class KeptBody(
    val id: String,
    val name: String,
    @SerialName("device_id") val deviceId: String? = null,
    val version: Int = 1,
    val ui: JsonObject = JsonObject(emptyMap()),
    @SerialName("updated_at") val updatedAt: Long = 0,
)

/** A kept profile as the device writes it down. */
fun keptProfileText(kept: KeptProfile): String = profileJson.encodeToString(
    KeptBody.serializer(),
    KeptBody(kept.profile.id, kept.profile.name, kept.profile.deviceId, kept.profile.version, kept.profile.ui, kept.updatedAt),
)

/** Null when the text is not a kept profile. */
fun parseKeptProfile(text: String): KeptProfile? =
    runCatching { profileJson.decodeFromString(KeptBody.serializer(), text) }.getOrNull()
        ?.let { KeptProfile(SavedProfile(it.id, it.name, it.deviceId, it.version, it.ui), it.updatedAt) }

/** Whether this app can use a profile, from the device it was made for. */
sealed interface ProfileFit {
    /** Made for this device, or for this kind when the device is not one bootible knows. */
    data object Here : ProfileFit

    /** Made for another Android handheld: usable, and the person is told which. */
    data class OtherAndroid(val name: String) : ProfileFit

    /** Made for a device that is not an Android handheld. */
    data class OtherFamily(val name: String) : ProfileFit

    /** It names no device, or one this version of bootible does not know. */
    data object Unknown : ProfileFit

    val usable: Boolean get() = this is Here || this is OtherAndroid
}

fun profileFit(deviceId: String?, catalog: Catalog, here: DeviceSpec?): ProfileFit {
    catalog.devices.firstOrNull { it.id == deviceId }?.let {
        return if (it.id == here?.id) ProfileFit.Here else ProfileFit.OtherAndroid(it.name)
    }
    catalog.otherDevices.firstOrNull { it.id == deviceId }?.let { return ProfileFit.OtherFamily(it.name) }
    return ProfileFit.Unknown
}

/** A Play Store app the person named themselves. */
data class StoreApp(val packageName: String, val name: String)

/** A project the person asked Obtainium to follow. */
data class RepoLink(val url: String, val author: String, val name: String)

/** A profile's Android choices, settled against this catalog. */
data class AndroidChoices(
    /** The apps it installs that this catalog has, in the profile's order. */
    val apps: List<String>,
    /** Apps it names that this catalog does not have. */
    val missing: List<String>,
    val storeApps: List<StoreApp>,
    val obtainiumSeed: Boolean,
    val obtainiumLinks: List<RepoLink>,
    val dualScreenPresets: Boolean,
    val liftChildProcessLimit: Boolean,
    /** "unchanged", "off" or "on". */
    val autoRotate: String,
    val performance: String,
    val fan: String,
    val controllerStyle: String,
    /** The picture paths on the PC for Cocoon's screens; "" for none. */
    val cocoonTop: String,
    val cocoonBottom: String,
    /** The same pictures as the account keeps them, by file id; "" for a picture
     *  it does not keep. */
    val cocoonTopFile: String = "",
    val cocoonBottomFile: String = "",
) {
    /** The account keeps the picture of every screen that has one, so this device
     *  can set them itself. */
    val picturesKept: Boolean
        get() = listOf(cocoonTop to cocoonTopFile, cocoonBottom to cocoonBottomFile)
            .all { (path, file) -> path.isEmpty() || file.isNotEmpty() }

    /** Its settings, as the pages for them hold them. */
    val options: Options
        get() = Options(dualScreenPresets, liftChildProcessLimit, autoRotate, performance, fan, controllerStyle)

    /** The same profile with other settings. */
    fun with(options: Options): AndroidChoices = copy(
        dualScreenPresets = options.dualScreenPresets,
        liftChildProcessLimit = options.liftChildProcessLimit,
        autoRotate = options.autoRotate,
        performance = options.performance,
        fan = options.fan,
        controllerStyle = options.controllerStyle,
    )
}

/** The value of a setting that is left as the device has it. */
const val UNCHANGED = "unchanged"

/**
 * The settings a profile keeps that Android lets no installed app change: the
 * bootible app on a PC sets them over the cable. Chosen here so a profile saved
 * from the handheld carries them. The defaults are core's (DEFAULT_ANDROID_CONFIG).
 */
data class Options(
    val dualScreenPresets: Boolean = true,
    val liftChildProcessLimit: Boolean = false,
    /** "unchanged", "off" or "on". */
    val autoRotate: String = "off",
    val performance: String = UNCHANGED,
    val fan: String = UNCHANGED,
    val controllerStyle: String = UNCHANGED,
)
private val AUTO_ROTATE = listOf(UNCHANGED, "off", "on")
private val PERFORMANCE = listOf(UNCHANGED, "standard", "medium", "high")
private val FAN = listOf(UNCHANGED, "quiet", "smart", "sports")
private val CONTROLLER = listOf(UNCHANGED, "xbox", "nintendo")

/** How many of the person's own Play Store apps a setup keeps. */
private const val STORE_APPS_LIMIT = 100
private const val NAME_LIMIT = 80
private val PACKAGE = Regex("^[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*)+$")
private val SPACES = Regex("[\\s\\p{Z}\\uFEFF]+")
private val KEPT_PICTURE = Regex("^cocoon-[0-9a-f]{32}$")

private fun JsonElement?.text(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.content

private fun JsonElement?.flag(): Boolean? = (this as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull

private fun pick(value: JsonElement?, options: List<String>, fallback: String): String =
    value.text()?.takeIf { it in options } ?: fallback

fun isPlayPackage(text: String): Boolean = text.length <= 255 && PACKAGE.matches(text)

/** A name fit to show: one line, no control characters, not too long. */
private fun cleanName(text: String): String =
    text.map { if (it.code < 0x20) ' ' else it }.joinToString("").replace(SPACES, " ").trim().take(NAME_LIMIT)

private fun storeApps(value: JsonElement?): List<StoreApp> {
    val apps = LinkedHashMap<String, StoreApp>()
    for (entry in value as? JsonArray ?: return emptyList()) {
        val app = entry as? JsonObject ?: continue
        val pkg = app["package"].text() ?: continue
        if (!isPlayPackage(pkg) || pkg in apps) continue
        val name = app["name"].text()?.let(::cleanName).orEmpty()
        apps[pkg] = StoreApp(pkg, name.ifEmpty { pkg })
        if (apps.size == STORE_APPS_LIMIT) break
    }
    return apps.values.toList()
}

private val LINK_HOSTS = listOf("github.com", "gitlab.com")
private val LINK_PART = Regex("^[A-Za-z0-9_.-]+$")
private val HAS_SCHEME = Regex("^https?://", RegexOption.IGNORE_CASE)

/** The project a link names: a GitHub or GitLab project address, with or without
 *  the https:// and whatever follows the project's name. Null for anything else.
 *  As parseRepoLink in core's obtainium.ts. */
fun parseRepoLink(text: String): RepoLink? {
    val trimmed = text.trim()
    if (trimmed.isEmpty()) return null
    val uri = runCatching { URI(if (HAS_SCHEME.containsMatchIn(trimmed)) trimmed else "https://$trimmed") }.getOrNull()
        ?: return null
    if (uri.port != -1) return null
    val host = uri.host?.lowercase()?.removePrefix("www.") ?: return null
    if (host !in LINK_HOSTS) return null
    val parts = uri.rawPath.orEmpty().split("/").filter { it.isNotEmpty() }
    val author = parts.getOrNull(0) ?: return null
    val name = parts.getOrNull(1)?.removeSuffix(".git") ?: return null
    if (name.isEmpty() || !LINK_PART.matches(author) || !LINK_PART.matches(name)) return null
    return RepoLink("https://$host/$author/$name", author, name)
}

/** Read a profile's choices against this catalog. */
fun readChoices(ui: JsonObject, catalog: Catalog): AndroidChoices {
    val listed = (ui["apps"] as? JsonArray)?.mapNotNull { it.text() }
    val known = listed?.filter { catalog.app(it) != null }?.distinct() ?: catalog.defaultApps.filter { catalog.app(it) != null }
    // An app that adds to another (ES-DE Companion) goes when that one is not picked.
    val apps = known.filter { id -> catalog.app(id)?.android?.under?.let { it in known } ?: true }
    val ayn = ui["ayn"] as? JsonObject
    val backgrounds = ui["cocoonBackgrounds"] as? JsonObject
    val kept = ui["cocoonBackgroundFiles"] as? JsonObject
    val top = backgrounds?.get("top").text().orEmpty()
    val bottom = backgrounds?.get("bottom").text().orEmpty()
    // A kept picture goes with the screen's own picture: none there, none kept.
    val keptId = { side: String, path: String ->
        kept?.get(side).text()?.takeIf { path.isNotEmpty() && KEPT_PICTURE.matches(it) }.orEmpty()
    }
    val obtainium = ui["obtainium"] as? JsonObject
    return AndroidChoices(
        apps = apps,
        missing = listed.orEmpty().filter { catalog.app(it) == null }.distinct(),
        storeApps = storeApps(ui["storeApps"]),
        obtainiumSeed = obtainium?.get("seed").flag() ?: true,
        obtainiumLinks = (obtainium?.get("links") as? JsonArray).orEmpty()
            .mapNotNull { it.text()?.let(::parseRepoLink) }
            .distinctBy { it.url },
        dualScreenPresets = ui["dualScreenPresets"].flag() ?: true,
        liftChildProcessLimit = ui["liftChildProcessLimit"].flag() ?: false,
        autoRotate = pick(ui["autoRotate"], AUTO_ROTATE, "off"),
        performance = pick(ayn?.get("performance"), PERFORMANCE, UNCHANGED),
        fan = pick(ayn?.get("fan"), FAN, UNCHANGED),
        controllerStyle = pick(ayn?.get("controllerStyle"), CONTROLLER, UNCHANGED),
        cocoonTop = top,
        cocoonBottom = bottom,
        cocoonTopFile = keptId("top", top),
        cocoonBottomFile = keptId("bottom", bottom),
    )
}

private val PICTURE_ENDINGS = setOf("png", "jpg", "jpeg", "bmp")

private fun isPicture(path: String): Boolean {
    val name = path.split('\\', '/').lastOrNull { it.isNotEmpty() } ?: path
    return name.contains('.') && name.substringAfterLast('.').lowercase() in PICTURE_ENDINGS
}

/** The profile has pictures for Cocoon's screens that Cocoon can be given. */
private fun hasPictures(choices: AndroidChoices, catalog: Catalog): Boolean {
    val pictures = listOf(choices.cocoonTop, choices.cocoonBottom).filter { it.isNotEmpty() }
    return pictures.isNotEmpty() && pictures.all(::isPicture) && catalog.app("cocoon") != null
}

/** This device sets the profile's Cocoon backgrounds itself, from the account's copies. */
fun setsBackgroundsHere(choices: AndroidChoices, catalog: Catalog): Boolean =
    hasPictures(choices, catalog) && choices.picturesKept

/**
 * The parts of a profile this app cannot do, by the names the PC app gives its
 * steps and in its order (buildAndroidPlan in core's android-plan.ts). Android
 * lets an installed app change none of these; the PC does them over the cable.
 * The dual-screen layouts are not among them: this app sets those itself.
 */
fun needsPc(choices: AndroidChoices, catalog: Catalog): List<String> = buildList {
    if (choices.liftChildProcessLimit || choices.apps.any { it in catalog.childProcessApps }) {
        add("Turn off the child-process limit")
    }
    if (choices.autoRotate != UNCHANGED) add("Turn ${choices.autoRotate} auto-rotate")
    when (choices.controllerStyle) {
        "xbox" -> add("Set the Xbox button layout")
        "nintendo" -> add("Set the Nintendo button layout")
    }
    if (choices.performance != UNCHANGED) add("Set the performance mode")
    // AYN doesn't allow the Quiet fan with High Performance, so the PC skips it.
    if (choices.fan != UNCHANGED && !(choices.performance == "high" && choices.fan == "quiet")) {
        add("Set the fan mode")
    }
    // The dual-screen layouts are set here: see setAzaharLayout.
    // The PC copies the pictures into Pictures/wallpapers; this app does not yet.
    val pictures = listOf(choices.cocoonTop, choices.cocoonBottom).filter { it.isNotEmpty() }
    if (pictures.isNotEmpty() && pictures.all(::isPicture)) {
        add("Put your backgrounds in Pictures/wallpapers")
    }
    // Pictures the account keeps are set here; any it does not keep are on the PC only.
    if (hasPictures(choices, catalog) && !choices.picturesKept) add("Add your backgrounds to Cocoon")
    if ("emudeck" in choices.apps && "esde" in choices.apps) {
        add("Point ES-DE at the emulators EmuDeck installed")
    }
}

/** What Obtainium is handed for a profile: its apps, then the person's own
 *  projects that are not among them. As obtainiumApps in core's obtainium.ts. */
fun obtainiumHandover(apps: List<CatalogApp>, links: List<RepoLink>, abis: List<String>): List<ObtainiumApp> {
    val list = obtainiumApps(apps, abis).toMutableList()
    for (link in links) {
        if (list.any { it.url.equals(link.url, ignoreCase = true) }) continue
        list += ObtainiumApp(
            id = "${link.author}.${link.name}".lowercase(),
            url = link.url,
            author = link.author,
            name = link.name,
        )
    }
    return list
}

/**
 * A profile's choices as the account keeps them, for a save from this device.
 * `base` is what the profile held when it was loaded (nothing for a new one):
 * every key this app does not set stays as it was, so the pictures, the person's
 * own Play Store apps and anything a newer bootible added are not lost. `apps`
 * are the ticked ones in the catalog's order; `missing` are the apps the profile
 * names that this catalog does not have, which stay in it.
 */
fun savedUi(
    base: JsonObject?,
    apps: List<String>,
    missing: List<String>,
    options: Options,
    obtainiumSeed: Boolean,
    links: List<RepoLink>,
): JsonObject {
    val was = base ?: JsonObject(emptyMap())
    val ayn = buildJsonObject {
        (was["ayn"] as? JsonObject)?.forEach { (key, value) -> put(key, value) }
        put("performance", options.performance)
        put("fan", options.fan)
        put("controllerStyle", options.controllerStyle)
    }
    val obtainium = buildJsonObject {
        (was["obtainium"] as? JsonObject)?.forEach { (key, value) -> put(key, value) }
        put("seed", obtainiumSeed)
        put("links", JsonArray(links.map { JsonPrimitive(it.url) }))
    }
    return buildJsonObject {
        was.forEach { (key, value) -> put(key, value) }
        put("apps", JsonArray((apps + missing).distinct().map { JsonPrimitive(it) }))
        put("dualScreenPresets", options.dualScreenPresets)
        put("liftChildProcessLimit", options.liftChildProcessLimit)
        put("autoRotate", options.autoRotate)
        put("ayn", ayn)
        put("obtainium", obtainium)
    }
}

/** How many names a new profile is offered. */
private const val NAMES_OFFERED = 3

/**
 * Names for a new profile, so none is typed: the loaded profile's name with the
 * device's after it, the device's name, and the device's name with the day.
 * A name the account already uses gets a number after it.
 */
fun suggestNames(loaded: String?, device: String, taken: Collection<String>, day: String): List<String> {
    val used = taken.map { it.trim().lowercase() }.toMutableSet()
    val free = { name: String ->
        var candidate = name
        var n = 2
        while (candidate.lowercase() in used) candidate = "$name (${n++})"
        used += candidate.lowercase()
        candidate
    }
    val wanted = listOfNotNull(
        loaded?.takeIf { it.isNotBlank() && !it.contains(device, ignoreCase = true) }?.let { "$it ($device)" },
        device,
        "$device, $day",
    )
    return wanted.map { cleanName(it) }.filter { it.isNotEmpty() }.distinct().take(NAMES_OFFERED).map(free)
}

/** The id the lists know one of the person's own Play Store apps by. */
fun storeAppId(pkg: String): String = "store:$pkg"

/** One of the person's own Play Store apps, as a row the Play Store list can show. */
fun StoreApp.asCatalogApp(): CatalogApp =
    CatalogApp(id = storeAppId(packageName), name = name, android = AndroidInstall(packageName, Source.Play))

/** How much of a profile this device does, in one line. */
private val UPDATED_DAY = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)

/** When a profile last changed, on the clock of the place the device is in:
 *  "Updated today at 3:42 pm", "Updated yesterday at 9:05 am" or
 *  "Updated 3 Dec 2026 at 11:00 am". Empty when the profile does not say.
 *  `updatedAt` is the server's time in milliseconds. */
fun updatedLine(updatedAt: Long, now: Instant, zone: ZoneId): String {
    if (updatedAt <= 0) return ""
    val at = Instant.ofEpochMilli(updatedAt).atZone(zone)
    val today = now.atZone(zone).toLocalDate()
    val day = when {
        // A clock that is behind the server's still reads as today.
        !at.toLocalDate().isBefore(today) -> "today"
        at.toLocalDate() == today.minusDays(1) -> "yesterday"
        else -> at.format(UPDATED_DAY)
    }
    val hour = if (at.hour % 12 == 0) 12 else at.hour % 12
    val half = if (at.hour < 12) "am" else "pm"
    return "Updated $day at $hour:${at.minute.toString().padStart(2, '0')} $half"
}

fun profileLine(choices: AndroidChoices, pc: List<String>): String {
    val count = choices.apps.size + choices.storeApps.size
    val apps = if (count == 1) "1 app" else "$count apps"
    val rest = when (pc.size) {
        0 -> ""
        1 -> " 1 setting needs the bootible app on a PC."
        else -> " ${pc.size} settings need the bootible app on a PC."
    }
    return "$apps.$rest"
}
