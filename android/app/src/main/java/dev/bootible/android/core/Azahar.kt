package dev.bootible.android.core

/**
 * Azahar's dual-screen layout, set on the device: the game fills the top screen
 * and the bottom one shows the touch screen. As azaharStep in core's
 * android-plan.ts, which does the same from a PC over the cable.
 *
 * Azahar keeps its layout in a settings file in the folder the person chose the
 * first time they opened it, so there is nothing to write until they have. When
 * bootible couldn't look, the step is skipped with the reason: not a failure.
 */
interface AzaharFiles {
    /** Android lets bootible read and write shared storage: null where this
     *  Android has no such setting (10 and older). */
    fun allowed(): Boolean?

    /** Every file that could be Azahar's settings, with its text: null when the
     *  storage couldn't be read. */
    fun configs(): List<AzaharConfig>?

    /** Replace a settings file's text. False when it couldn't be written. */
    fun write(path: String, text: String): Boolean

    /** End Azahar where Android allows it: it writes its settings back when it closes. */
    fun stop(pkg: String)
}

data class AzaharConfig(val path: String, val text: String)

/** How setting Azahar's layout went. */
sealed interface AzaharLayout {
    data object Working : AzaharLayout

    data class Done(val detail: String) : AzaharLayout

    data class Skipped(val reason: String, val fix: BackgroundsFix? = null) : AzaharLayout
}

/** Azahar's id in the catalog. */
const val AZAHAR_APP = "azahar"

/** Azahar's "Single Screen" landscape layout: the game fills the main screen and
 *  the second screen shows the other one ("Opposite Screen", its default). */
const val AZAHAR_SINGLE_SCREEN = "1"

const val AZAHAR_SET =
    "Azahar now shows the game on the top screen and the touch screen on the bottom. " +
        "If it doesn't, close Azahar and press Update settings again."
const val AZAHAR_ALREADY = "Azahar already shows the game on the top screen and the touch screen on the bottom."
const val AZAHAR_OLD_ANDROID =
    "Setting Azahar's screens from the device needs Android 11 or newer. The bootible app on a PC can set them."
const val AZAHAR_NOT_ALLOWED =
    "Android needs your OK before bootible can change Azahar's settings file. " +
        "Allow file access opens the setting: turn it on, then come back."
const val AZAHAR_NOT_READ = "bootible couldn't look for Azahar's settings on this device. Try again."
const val AZAHAR_NOT_OPENED =
    "Azahar has no settings yet. If Obtainium is still installing it, wait for that. " +
        "Then open Azahar once and choose its folder, and press Update settings."
const val AZAHAR_NOT_WRITTEN = "Azahar's settings file couldn't be changed. Close Azahar, then try again."

private val AZAHAR_ONLY = Regex("^secondary_display_layout", RegexOption.MULTILINE)
private val LAYOUT_LINE = Regex("^layout_option *=.*$", RegexOption.MULTILINE)
private val LAYOUT_VALUE = Regex("^layout_option *= *(\\S*)", RegexOption.MULTILINE)

/** Azahar is told apart from other Citra forks by a key only it writes. */
fun isAzaharConfig(text: String): Boolean = AZAHAR_ONLY.containsMatchIn(text)

/** The landscape layout a settings file holds: "" when the line has no value,
 *  null when the file has no such line. */
fun azaharLayoutOf(text: String): String? = LAYOUT_VALUE.find(text)?.groupValues?.get(1)

/** The same settings with another landscape layout. Nothing else changes. */
fun withAzaharLayout(text: String, value: String): String =
    LAYOUT_LINE.replace(text, Regex.escapeReplacement("layout_option = $value"))

/** Set Azahar to Single Screen in every settings file of its that is found. */
fun setAzaharLayout(files: AzaharFiles, pkg: String): AzaharLayout {
    when (files.allowed()) {
        null -> return AzaharLayout.Skipped(AZAHAR_OLD_ANDROID)
        false -> return AzaharLayout.Skipped(AZAHAR_NOT_ALLOWED, BackgroundsFix.AllowFiles)
        true -> Unit
    }
    val found = files.configs() ?: return AzaharLayout.Skipped(AZAHAR_NOT_READ)
    val configs = found.filter { isAzaharConfig(it.text) && azaharLayoutOf(it.text) != null }
    if (configs.isEmpty()) return AzaharLayout.Skipped(AZAHAR_NOT_OPENED)
    val change = configs.filter { azaharLayoutOf(it.text) != AZAHAR_SINGLE_SCREEN }
    if (change.isEmpty()) return AzaharLayout.Done(AZAHAR_ALREADY)
    files.stop(pkg)
    for (config in change) {
        if (!files.write(config.path, withAzaharLayout(config.text, AZAHAR_SINGLE_SCREEN))) {
            return AzaharLayout.Skipped(AZAHAR_NOT_WRITTEN)
        }
    }
    return AzaharLayout.Done(AZAHAR_SET)
}
