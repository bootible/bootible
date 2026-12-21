package dev.bootible.android.core

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlinx.coroutines.delay
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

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

    /** Everywhere the account is signed in: browsers, PC apps and handhelds. */
    suspend fun signIns(token: String): Fetched<List<SignInRow>>

    /** The address the phone opens to answer. */
    fun phoneAddress(link: LinkStart): String
}

/** What the device keeps while it is signed in. */
@Serializable
data class AccountToken(val token: String, val email: String? = null)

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
): AccountToken? {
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
    val showing = SignInState.Showing(link.code, api.phoneAddress(link))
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
            is LinkAnswer.Approved -> return AccountToken(answer.token, answer.email)
        }
    }
}
