package dev.bootible.android.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json

/**
 * Obtainium keeps apps up to date from where their makers release them. bootible
 * hands it the chosen apps in one `obtainium://apps/` link, which Obtainium shows
 * with a Continue button before it adds anything.
 *
 * The same hand-over as core's obtainium.ts: how each app is followed comes from
 * the export, and src/test/fixtures/obtainium.json holds links both must build.
 */

/** One app in the list Obtainium is given, in its own import shape. The order of
 *  the fields is the order core writes them in. */
@Serializable
data class ObtainiumApp(
    val id: String,
    val url: String,
    val author: String,
    val name: String,
    val additionalSettings: String? = null,
    val overrideSource: String? = null,
)

fun interface ObtainiumOpener {
    /** Open the hand-over link in Obtainium. False when it can't be opened. */
    fun open(link: String): Boolean
}

private const val ABI_SLOT = "{abi}"

/** The processor type named in a follow when the device's is not known. */
private const val DEFAULT_ABI = "arm64-v8a"

/** The list for Obtainium: each of these apps it can follow, in this order.
 *  `abis`: the device's processor types, preferred first. */
fun obtainiumApps(apps: List<CatalogApp>, abis: List<String>): List<ObtainiumApp> =
    apps.mapNotNull { app ->
        val followed = app.obtainium ?: return@mapNotNull null
        ObtainiumApp(
            id = app.android.packageFor(abis),
            url = followed.url,
            author = followed.author,
            name = app.name,
            additionalSettings = followed.additionalSettings?.replaceFirst(ABI_SLOT, abis.firstOrNull() ?: DEFAULT_ABI),
            overrideSource = followed.overrideSource,
        )
    }

/** What a link leaves as it is: letters, digits and these marks. Everything else
 *  is written as its UTF-8 bytes in hex, as core's obtainiumLink does. */
private const val PLAIN = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*()"
private const val HEX = "0123456789ABCDEF"

/** The link that hands Obtainium the list. */
fun obtainiumLink(apps: List<ObtainiumApp>): String {
    val json = Json.encodeToString(ListSerializer(ObtainiumApp.serializer()), apps)
    val link = StringBuilder("obtainium://apps/")
    for (byte in json.toByteArray(Charsets.UTF_8)) {
        val code = byte.toInt() and 0xFF
        if (code < 0x80 && code.toChar() in PLAIN) {
            link.append(code.toChar())
        } else {
            link.append('%').append(HEX[code shr 4]).append(HEX[code and 0x0F])
        }
    }
    return link.toString()
}
