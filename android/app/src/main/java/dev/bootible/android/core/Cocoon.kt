package dev.bootible.android.core

/**
 * Cocoon's two screen backgrounds, set on the device itself from the pictures
 * the person's bootible account keeps. It writes what the PC app's step writes
 * (cocoonStep in packages/core/src/android-plan.ts): a theme folder holding the
 * pictures, a file that names them and a mark of which pictures they are, so the
 * PC app later sees its own work as done. The person then picks the bootible
 * theme in Cocoon's theme picker.
 *
 * No false failures: nothing here is a failure. When bootible can't do it, or
 * couldn't check, the step is skipped with the reason and, where there is one,
 * the way to put it right.
 */

/** Cocoon's folder of themes, as far as this app needs it. */
interface CocoonFolder {
    /** Whether Android lets bootible write there. Null on an Android too old to offer it. */
    fun allowed(): Boolean?

    /** Cocoon has made its themes folder: it has been opened and set up. */
    fun themesExist(): Boolean

    /** The mark the last run left in bootible's theme; null when there is none. */
    fun marker(): String?

    /**
     * Write bootible's theme: each picture under its name, the file that names
     * them, and the mark. Pictures of an earlier run that are not among these are
     * removed. False when the folder would not take it.
     */
    fun write(pictures: Map<String, ByteArray>, themeJson: String, marker: String): Boolean
}

/** What the person can do about a skipped step. */
enum class BackgroundsFix { AllowFiles, ScanForFiles, OpenCocoon }

/** How setting the backgrounds went. */
sealed interface Backgrounds {
    data object Working : Backgrounds

    data class Done(val detail: String) : Backgrounds

    data class Skipped(val reason: String, val fix: BackgroundsFix? = null) : Backgrounds

    /** The server no longer takes this device's token. */
    data object SignedOut : Backgrounds
}

const val BACKGROUNDS_SET =
    "Your backgrounds are in Cocoon's folder. Close Cocoon and open it again, then pick the bootible theme in its theme picker."
const val BACKGROUNDS_ALREADY =
    "Your backgrounds are already in Cocoon's folder. Pick the bootible theme in Cocoon's theme picker to use them."
const val BACKGROUNDS_OLD_ANDROID =
    "Setting these from the device needs Android 11 or newer. The bootible app on a PC can set them."
const val BACKGROUNDS_NOT_ALLOWED =
    "Android needs your OK before bootible can put pictures in Cocoon's folder. " +
        "Allow file access opens the setting: turn it on, then come back."
const val BACKGROUNDS_NO_COCOON =
    "Cocoon isn't set up on this device yet. If Obtainium is still installing it, wait for that. " +
        "Then open Cocoon once and finish its setup, and try again."
const val BACKGROUNDS_SET_UP_COCOON =
    "Cocoon hasn't been set up on this device yet. Open Cocoon and finish its setup, then come back here."
const val BACKGROUNDS_OPEN_COCOON_YOURSELF =
    "Cocoon couldn't be opened from here. Open it from the home screen and finish its setup, then try again."
const val BACKGROUNDS_NO_KEY =
    "Your phone hasn't sent this device your saved pictures. Scan to get your files, then say yes on your phone."
const val BACKGROUNDS_NOT_KEPT =
    "Your account no longer holds one of these pictures. Save the profile again in the bootible app on a PC."
const val BACKGROUNDS_UNREACHABLE = "Couldn't reach bootible. Check the connection, then try again."
const val BACKGROUNDS_WRONG_KEY =
    "A picture couldn't be opened with what your phone sent. Scan to get your files again."
const val BACKGROUNDS_NOT_WRITTEN = "Couldn't write to Cocoon's folder."

/** Cocoon's own names for its two screens' pictures, top then bottom. */
private val SCREENS = listOf("main" to "wallpaper_main", "external" to "wallpaper_external")
private val PICTURE_ENDINGS = listOf("png", "jpg", "jpeg", "bmp")

/** Every name a picture of bootible's theme can have. */
val COCOON_PICTURE_NAMES: Set<String> =
    SCREENS.flatMap { (file, _) -> PICTURE_ENDINGS.map { "$file.$it" } }.toSet()

/** The ending Cocoon is given a picture under, from its file's name; null when it is not a picture. */
fun pictureEnding(name: String): String? =
    name.takeIf { it.contains('.') }?.substringAfterLast('.')?.lowercase()?.takeIf { it in PICTURE_ENDINGS }

/** The file that names the theme's pictures, as the PC app writes it. `top` and
 *  `bottom` are the pictures' names in the theme; null for a screen with none. */
fun cocoonThemeJson(top: String?, bottom: String?): String {
    val pictures = listOf(top, bottom).zip(SCREENS).mapNotNull { (name, screen) ->
        name?.let { "\"${screen.second}\":\"$it\"," }
    }.joinToString("")
    return "{\"name\":\"bootible\",\"author\":\"bootible\",\"version\":\"1.0\"," +
        "\"description\":\"Your top and bottom screen backgrounds.\",\"theme_mode\":\"dark\"," +
        pictures + "\"asset_refs\":[]}"
}

private const val ID_PREFIX = "cocoon-"

/** Which pictures a theme holds, as the PC app marks it: the first 12 hex
 *  characters of each picture's SHA-256, which a kept picture's id starts with. */
fun cocoonMarker(topId: String, bottomId: String): String {
    val stamp = { id: String -> if (id.isEmpty()) "-" else id.removePrefix(ID_PREFIX).take(12) }
    return "top=${stamp(topId)} bottom=${stamp(bottomId)}"
}

/** A screen's picture: its id in the account, its name in the theme, and its key. */
private class Wanted(val id: String, val name: String, val key: ByteArray)

/** One kept file, whole. */
private sealed interface Read {
    class Whole(val bytes: ByteArray) : Read

    data class Stopped(val why: Backgrounds) : Read
}

private suspend fun readFile(api: AccountApi, token: String, file: KeptFile, key: ByteArray): Read {
    val count = chunkCount(file.size)
    var whole = ByteArray(0)
    for (index in 0 until count) {
        val sealed = when (val chunk = api.fileChunk(token, file.id, index)) {
            Fetched.SignedOut -> return Read.Stopped(Backgrounds.SignedOut)
            Fetched.Failed -> return Read.Stopped(Backgrounds.Skipped(BACKGROUNDS_UNREACHABLE))
            is Fetched.Ok -> chunk.value
        }
        val plain = openChunk(key, index, count, sealed)
            ?: return Read.Stopped(Backgrounds.Skipped(BACKGROUNDS_WRONG_KEY, BackgroundsFix.ScanForFiles))
        whole += plain
    }
    return Read.Whole(whole)
}

/**
 * Set Cocoon's backgrounds from the account's kept pictures. `topId` and
 * `bottomId` are the pictures' ids in the account; "" for a screen with none.
 * `cocoonInstalled`: Cocoon is on the device, so a missing folder means it has
 * only to be opened and set up.
 */
suspend fun setCocoonBackgrounds(
    topId: String,
    bottomId: String,
    account: AccountToken,
    api: AccountApi,
    folder: CocoonFolder,
    cocoonInstalled: Boolean = false,
): Backgrounds {
    when (folder.allowed()) {
        null -> return Backgrounds.Skipped(BACKGROUNDS_OLD_ANDROID)
        false -> return Backgrounds.Skipped(BACKGROUNDS_NOT_ALLOWED, BackgroundsFix.AllowFiles)
        true -> Unit
    }
    if (!folder.themesExist()) {
        return if (cocoonInstalled) {
            Backgrounds.Skipped(BACKGROUNDS_SET_UP_COCOON, BackgroundsFix.OpenCocoon)
        } else {
            Backgrounds.Skipped(BACKGROUNDS_NO_COCOON)
        }
    }
    val marker = cocoonMarker(topId, bottomId)
    if (folder.marker() == marker) return Backgrounds.Done(BACKGROUNDS_ALREADY)

    // Each screen's picture: its name in the theme, and the key that opens it.
    val sides = listOf(topId, bottomId).zip(SCREENS).map { (id, screen) ->
        if (id.isEmpty()) return@map null
        val held = account.files[id]
            ?: return Backgrounds.Skipped(BACKGROUNDS_NO_KEY, BackgroundsFix.ScanForFiles)
        val key = fileKeyBytes(held.key)
            ?: return Backgrounds.Skipped(BACKGROUNDS_NO_KEY, BackgroundsFix.ScanForFiles)
        val ending = pictureEnding(held.name)
            ?: return Backgrounds.Skipped("${held.name} is not a PNG, JPG or BMP picture")
        Wanted(id, "${screen.first}.$ending", key)
    }
    val kept = when (val list = api.files(account.token)) {
        Fetched.SignedOut -> return Backgrounds.SignedOut
        Fetched.Failed -> return Backgrounds.Skipped(BACKGROUNDS_UNREACHABLE)
        is Fetched.Ok -> list.value
    }
    val pictures = LinkedHashMap<String, ByteArray>()
    for (wanted in sides.filterNotNull()) {
        val file = kept.firstOrNull { it.id == wanted.id } ?: return Backgrounds.Skipped(BACKGROUNDS_NOT_KEPT)
        when (val read = readFile(api, account.token, file, wanted.key)) {
            is Read.Stopped -> return read.why
            is Read.Whole -> pictures[wanted.name] = read.bytes
        }
    }
    val written = folder.write(pictures, cocoonThemeJson(sides[0]?.name, sides[1]?.name), marker)
    return if (written) Backgrounds.Done(BACKGROUNDS_SET) else Backgrounds.Skipped(BACKGROUNDS_NOT_WRITTEN)
}
