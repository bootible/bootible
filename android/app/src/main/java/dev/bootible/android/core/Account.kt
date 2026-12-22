package dev.bootible.android.core

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlinx.coroutines.delay
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.put

/**
 * Signing in to a bootible account with nothing typed. The app starts a request
 * and shows its address as a QR code beside four characters. A phone that is
 * signed in opens the address, checks the characters and says yes. The app then
 * collects a token that reads the account's saved profiles.
 * (docs/v2/design-android-app-account.md; the server side is packages/api/src/link.)
 */

/** How often the app asks whether the phone has answered. */
const val LINK_POLL_MS = 3_000L

/** Asks in a row with no answer before the screen says bootible can't be reached. */
const val FAILURES_BEFORE_UNREACHABLE = 3

/** A request waiting for the phone: what to show, and the secret that collects the answer. */
@Serializable
data class LinkStart(val id: String, val code: String, val secret: String, val expiresAt: Long)

sealed interface StartAnswer {
    data class Started(val link: LinkStart) : StartAnswer

    /** The server answered, and not with a request. */
    data class Refused(val status: Int) : StartAnswer

    data object Unreachable : StartAnswer
}

sealed interface LinkAnswer {
    data object Waiting : LinkAnswer

    data object Refused : LinkAnswer

    data object Expired : LinkAnswer

    data class Approved(val token: String, val email: String?) : LinkAnswer
}

/** An answer to a read made with the device's token. */
sealed interface Fetched<out T> {
    data class Ok<T>(val value: T) : Fetched<T>

    /** The server no longer takes the token: the device was signed out from the account. */
    data object SignedOut : Fetched<Nothing>

    /** The server could not be reached, or answered with something else. */
    data object Failed : Fetched<Nothing>
}

/**
 * A profile to keep in the account. With `expectVersion` it changes the profile
 * the app loaded, and lands only if the account's copy is still at that version.
 * Without, it adds a new one for `deviceId`.
 */
data class ProfileSave(
    val id: String,
    val name: String,
    val ui: JsonObject,
    val expectVersion: Int?,
    val deviceId: String?,
)

/** What the server takes for a save. It sets the version and the time itself. */
fun saveBody(save: ProfileSave): String = buildJsonObject {
    put("name", save.name)
    put("ui_json", save.ui.toString())
    if (save.expectVersion != null) put("expect_version", save.expectVersion) else put("device_id", save.deviceId)
}.toString()

/** The version the server gave a saved profile. Null when its answer is not one. */
fun parseSavedVersion(text: String): Int? =
    runCatching { (Json.parseToJsonElement(text) as? JsonObject)?.get("version") as? JsonPrimitive }
        .getOrNull()?.takeIf { !it.isString }?.intOrNull

/** How a save went. */
sealed interface Saved {
    /** Kept, at this version. */
    data class Ok(val version: Int) : Saved

    /** The server did not take the token. */
    data object SignedOut : Saved

    /** The account's copy has changed since the app loaded it: nothing was replaced. */
    data object Changed : Saved

    /** The profile is no longer in the account. */
    data object Gone : Saved

    /** The server keeps no profile like this from a handheld. */
    data object NotAllowed : Saved

    /** The server could not be reached, or answered with something else. */
    data object Failed : Saved
}

/** A save's answer, from the server's status and what it sent with it. */
fun savedAnswer(status: Int, text: String?, changing: Boolean): Saved = when (status) {
    in 200..299 -> text?.let(::parseSavedVersion)?.let { Saved.Ok(it) } ?: Saved.Failed
    401 -> Saved.SignedOut
    403 -> Saved.NotAllowed
    404 -> Saved.Gone
    409 -> if (changing) Saved.Changed else Saved.Failed
    else -> Saved.Failed
}

/** The account server, as much of it as the app uses. */
interface AccountApi {
    suspend fun startLink(device: String): StartAnswer

    /** Null when the server could not be reached, or said something the app can't read. */
    suspend fun collect(link: LinkStart): LinkAnswer?

    /** True when the server no longer takes the token. False when it could not be asked. */
    suspend fun signOut(token: String): Boolean

    /** The account's saved profiles, newest first. */
    suspend fun profiles(token: String): Fetched<List<ProfileSummary>>

    /** One saved profile with its choices. */
    suspend fun profile(token: String, id: String): Fetched<SavedProfile>

    /** Keep a profile in the account. */
    suspend fun saveProfile(token: String, save: ProfileSave): Saved

    /** Everywhere the account is signed in: browsers, PC apps and handhelds. */
    suspend fun signIns(token: String): Fetched<List<SignInRow>>

    /** What the phone left for this request once it said yes. Null when the
     *  server could not be asked. */
    suspend fun takeFiles(link: LinkStart): Taken?

    /** The files the account keeps. */
    suspend fun files(token: String): Fetched<List<KeptFile>>

    /** One encrypted chunk of a kept file. */
    suspend fun fileChunk(token: String, id: String, index: Int): Fetched<ByteArray>

    /** The address the phone opens to answer. */
    fun phoneAddress(link: LinkStart): String
}

/** The server's answer to "has the phone left the saved files' keys?". */
sealed interface Taken {
    /** The phone has not answered yet. */
    data object Waiting : Taken

    /** There is nothing to wait for: the phone sent none, or the wait ran out. */
    data object Gone : Taken

    /** The locked bundle, handed over once. */
    data class Bundle(val text: String) : Taken
}

/** What the device keeps while it is signed in: its token, and the names and
 *  keys of the account's kept files when the phone sent them, by file id. */
@Serializable
data class AccountToken(
    val token: String,
    val email: String? = null,
    val files: Map<String, FileKey> = emptyMap(),
)

/** Where the token is kept between runs. */
interface TokenStore {
    fun load(): AccountToken?

    fun save(token: AccountToken)

    fun clear()
}

/** Where a sign-in stands: what both screens draw. */
sealed interface SignInState {
    data object SignedOut : SignInState

    data object Starting : SignInState

    /** The code is on screen. `unreachable`: the last few asks got no answer. */
    data class Showing(val code: String, val address: String, val unreachable: Boolean = false) : SignInState

    /** The phone said yes and the device is signed in; the phone is now asking
     *  whether to send the account's saved files. */
    data object Finishing : SignInState

    /** It ended without signing in; `reason` says why, in words for the person. */
    data class Stopped(val reason: String) : SignInState

    data class SignedIn(val email: String?) : SignInState
}

private val accountJson = Json { ignoreUnknownKeys = true }

/** One place the account is signed in. `current` is the sign-in that asked: this device. */
@Serializable
data class SignInRow(
    val id: String,
    val device: String = "Unknown device",
    val lastUsedAt: String = "",
    val current: Boolean = false,
)

@Serializable
private data class SignInsBody(val signIns: List<SignInRow>)

/** The account's sign-ins in the server's order. Null when the text is not a list of them. */
fun parseSignIns(text: String): List<SignInRow>? =
    runCatching { accountJson.decodeFromString(SignInsBody.serializer(), text) }.getOrNull()?.signIns

private val LAST_USED_DAY = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)

/** "Last used today", "Last used yesterday" or "Last used 3 Dec 2026"; empty when the time can't be read. */
fun lastUsedLine(lastUsedAt: String, now: Instant, zone: ZoneId): String {
    val day = runCatching { Instant.parse(lastUsedAt).atZone(zone).toLocalDate() }.getOrNull() ?: return ""
    val today = now.atZone(zone).toLocalDate()
    return when {
        !day.isBefore(today) -> "Last used today"
        day == today.minusDays(1) -> "Last used yesterday"
        else -> "Last used " + day.format(LAST_USED_DAY)
    }
}

@Serializable
private data class StartBody(val client: String, val device: String)

/** What the app sends to start: what it is, and the device's name for the phone to show. */
fun startBody(device: String): String =
    accountJson.encodeToString(StartBody.serializer(), StartBody("android", device))

fun parseLinkStart(text: String): LinkStart? =
    runCatching { accountJson.decodeFromString(LinkStart.serializer(), text) }.getOrNull()

@Serializable
private data class AnswerBody(
    val state: String,
    val token: String? = null,
    val email: String? = null,
    val kind: String? = null,
)

/**
 * The server's answer to "has the phone said yes?". An approval counts only when
 * it carries a device token: the one-hour token the setup page gets is not what
 * this app keeps.
 */
fun parseLinkAnswer(text: String): LinkAnswer? {
    val body = runCatching { accountJson.decodeFromString(AnswerBody.serializer(), text) }.getOrNull() ?: return null
    return when (body.state) {
        "waiting" -> LinkAnswer.Waiting
        "refused" -> LinkAnswer.Refused
        "expired" -> LinkAnswer.Expired
        "approved" -> if (body.kind == "device" && !body.token.isNullOrEmpty()) LinkAnswer.Approved(body.token, body.email) else null
        else -> null
    }
}

fun AccountToken.toJson(): String = accountJson.encodeToString(AccountToken.serializer(), this)

fun parseAccountToken(text: String): AccountToken? =
    runCatching { accountJson.decodeFromString(AccountToken.serializer(), text) }.getOrNull()
        ?.takeIf { it.token.isNotEmpty() }

const val STOPPED_UNREACHABLE = "Couldn't reach bootible. Check the connection, then try again."
const val STOPPED_REFUSED = "The phone said no."
const val STOPPED_EXPIRED = "The code ran out before a phone answered."

/**
 * One sign-in, start to finish: start a request, show it, then ask every few
 * seconds until the phone answers or the code runs out. Returns the token when
 * the phone said yes, null otherwise, with the reason left in the last state.
 * Cancelling the coroutine is how the person backs out.
 */
suspend fun signIn(
    api: AccountApi,
    device: String,
    now: () -> Long,
    onState: (SignInState) -> Unit,
    wait: suspend (Long) -> Unit = { delay(it) },
    keys: LinkKeyPair = newLinkKeyPair(),
): LinkSignIn? {
    onState(SignInState.Starting)
    val link = when (val started = api.startLink(device)) {
        is StartAnswer.Started -> started.link
        is StartAnswer.Refused -> {
            onState(SignInState.Stopped("bootible couldn't start the sign-in (it answered ${started.status})."))
            return null
        }
        StartAnswer.Unreachable -> {
            onState(SignInState.Stopped(STOPPED_UNREACHABLE))
            return null
        }
    }
    // The public half rides after the #, which a browser never sends to a server.
    val showing = SignInState.Showing(link.code, api.phoneAddress(link) + "#k=" + keys.publicKey)
    onState(showing)
    var failures = 0
    while (true) {
        wait(LINK_POLL_MS)
        if (now() >= link.expiresAt) {
            onState(SignInState.Stopped(STOPPED_EXPIRED))
            return null
        }
        when (val answer = api.collect(link)) {
            null -> {
                failures += 1
                if (failures == FAILURES_BEFORE_UNREACHABLE) onState(showing.copy(unreachable = true))
            }
            LinkAnswer.Waiting -> {
                if (failures >= FAILURES_BEFORE_UNREACHABLE) onState(showing)
                failures = 0
            }
            LinkAnswer.Refused -> {
                onState(SignInState.Stopped(STOPPED_REFUSED))
                return null
            }
            LinkAnswer.Expired -> {
                onState(SignInState.Stopped(STOPPED_EXPIRED))
                return null
            }
            is LinkAnswer.Approved -> return LinkSignIn(AccountToken(answer.token, answer.email), link, keys)
        }
    }
}

/** A sign-in the phone said yes to: the token, and what collects the saved files' keys. */
class LinkSignIn(val token: AccountToken, val link: LinkStart, val keys: LinkKeyPair)

/** How long the server holds a place for the phone's bundle. */
const val FILES_WAIT_MS = 600_000L

/**
 * After the phone says yes it asks whether to send the account's saved files.
 * Wait for its answer: the files' names and keys by id, or none when the phone
 * sent none, the bundle would not open, or the wait ran out. Cancelling the
 * coroutine is how the person carries on without them.
 */
suspend fun collectFiles(
    api: AccountApi,
    signedIn: LinkSignIn,
    now: () -> Long,
    wait: suspend (Long) -> Unit = { delay(it) },
): Map<String, FileKey> {
    val until = now() + FILES_WAIT_MS
    while (now() < until) {
        when (val taken = api.takeFiles(signedIn.link)) {
            Taken.Gone -> return emptyMap()
            is Taken.Bundle ->
                return openLinkFiles(signedIn.keys.privateKey, signedIn.link.id, taken.text).orEmpty()
            Taken.Waiting, null -> wait(LINK_POLL_MS)
        }
    }
    return emptyMap()
}
