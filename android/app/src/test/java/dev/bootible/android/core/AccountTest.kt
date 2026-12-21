package dev.bootible.android.core

import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AccountTest {
    private val link = LinkStart("0123456789abcdef0123456789abcdef", "7KQ2", "s3cret", expiresAt = 600_000)

    /** A server that answers from a script, and a clock the test moves. */
    private inner class World(
        var start: StartAnswer = StartAnswer.Started(link),
        answers: List<LinkAnswer?> = emptyList(),
    ) {
        private val script = ArrayDeque(answers)
        val startedAs = mutableListOf<String>()
        var asks = 0
        var clock = 0L
        val states = mutableListOf<SignInState>()

        val api = object : AccountApi {
            override suspend fun startLink(device: String): StartAnswer {
                startedAs += device
                return start
            }

            override suspend fun collect(link: LinkStart): LinkAnswer? {
                asks += 1
                return script.removeFirst()
            }

            override suspend fun signOut(token: String) = true

            override suspend fun profiles(token: String): Fetched<List<ProfileSummary>> = Fetched.Failed

            override suspend fun profile(token: String, id: String): Fetched<SavedProfile> = Fetched.Failed

            override fun phoneAddress(link: LinkStart) = "https://api.bootible.dev/link/${link.id}"
        }

        suspend fun run(): AccountToken? =
            signIn(api, "AYN Thor", { clock }, { states += it }, wait = { clock += it })
    }

    private val showing = SignInState.Showing("7KQ2", "https://api.bootible.dev/link/0123456789abcdef0123456789abcdef")

    @Test
    fun readsWhatTheServerSendsToStart() {
        val text = """{"id":"abc","code":"7KQ2","secret":"s","expiresAt":1700000600000,"later":"ignored"}"""
        assertEquals(LinkStart("abc", "7KQ2", "s", 1_700_000_600_000), parseLinkStart(text))
        assertNull(parseLinkStart("""{"error":"bad-origin"}"""))
        assertNull(parseLinkStart("<html>"))
    }

    @Test
    fun saysWhatItIsWhenItStarts() {
        assertEquals("""{"client":"android","device":"AYN Thor"}""", startBody("AYN Thor"))
    }

    @Test
    fun readsEachAnswer() {
        assertEquals(LinkAnswer.Waiting, parseLinkAnswer("""{"state":"waiting"}"""))
        assertEquals(LinkAnswer.Refused, parseLinkAnswer("""{"state":"refused"}"""))
        assertEquals(LinkAnswer.Expired, parseLinkAnswer("""{"state":"expired"}"""))
        assertEquals(
            LinkAnswer.Approved("tok", "u@example.com"),
            parseLinkAnswer("""{"state":"approved","token":"tok","expiresAt":9,"email":"u@example.com","kind":"device"}"""),
        )
        assertEquals(
            LinkAnswer.Approved("tok", null),
            parseLinkAnswer("""{"state":"approved","token":"tok","expiresAt":9,"kind":"device"}"""),
        )
    }

    @Test
    fun anApprovalWithoutADeviceTokenIsNotOne() {
        // The setup page's one-hour token: not what this app keeps.
        assertNull(parseLinkAnswer("""{"state":"approved","token":"tok","expiresAt":9}"""))
        assertNull(parseLinkAnswer("""{"state":"approved","kind":"device"}"""))
        assertNull(parseLinkAnswer("""{"state":"approved","token":"","kind":"device"}"""))
        assertNull(parseLinkAnswer("""{"state":"something-new"}"""))
        assertNull(parseLinkAnswer("""{"error":"rate"}"""))
        assertNull(parseLinkAnswer("not json"))
    }

    @Test
    fun theKeptTokenReadsBackAsItWasWritten() {
        val token = AccountToken("tok", "u@example.com")
        assertEquals(token, parseAccountToken(token.toJson()))
        assertEquals(AccountToken("tok", null), parseAccountToken(AccountToken("tok", null).toJson()))
        assertNull(parseAccountToken("""{"token":""}"""))
        assertNull(parseAccountToken("garbage"))
    }

    @Test
    fun showsTheCodeThenSignsInWhenThePhoneSaysYes() = runTest {
        val w = World(answers = listOf(LinkAnswer.Waiting, LinkAnswer.Waiting, LinkAnswer.Approved("tok", "u@example.com")))
        assertEquals(AccountToken("tok", "u@example.com"), w.run())
        assertEquals(listOf("AYN Thor"), w.startedAs)
        assertEquals(listOf(SignInState.Starting, showing), w.states)
        assertEquals(3, w.asks)
        assertEquals(3 * LINK_POLL_MS, w.clock)
    }

    @Test
    fun stopsWhenThePhoneSaysNo() = runTest {
        val w = World(answers = listOf(LinkAnswer.Waiting, LinkAnswer.Refused))
        assertNull(w.run())
        assertEquals(SignInState.Stopped(STOPPED_REFUSED), w.states.last())
    }

    @Test
    fun stopsWhenTheServerSaysTheCodeRanOut() = runTest {
        val w = World(answers = listOf(LinkAnswer.Expired))
        assertNull(w.run())
        assertEquals(SignInState.Stopped(STOPPED_EXPIRED), w.states.last())
    }

    @Test
    fun stopsAskingOnceTheCodeHasRunOutByItsOwnClock() = runTest {
        val w = World(answers = List(300) { LinkAnswer.Waiting })
        assertNull(w.run())
        assertEquals(SignInState.Stopped(STOPPED_EXPIRED), w.states.last())
        // Ten minutes of asking every three seconds, and not one ask after it.
        assertEquals((link.expiresAt / LINK_POLL_MS - 1).toInt(), w.asks)
    }

    @Test
    fun neverShowsACodeWhenItCannotStart() = runTest {
        val down = World(start = StartAnswer.Unreachable)
        assertNull(down.run())
        assertEquals(listOf(SignInState.Starting, SignInState.Stopped(STOPPED_UNREACHABLE)), down.states)
        assertEquals(0, down.asks)

        val refused = World(start = StartAnswer.Refused(403))
        assertNull(refused.run())
        assertEquals(
            SignInState.Stopped("bootible couldn't start the sign-in (it answered 403)."),
            refused.states.last(),
        )
    }

    @Test
    fun saysItCannotReachBootibleAfterAFewSilentAsksAndCarriesOn() = runTest {
        val w = World(
            answers = listOf(null, null, null, null, LinkAnswer.Waiting, null, LinkAnswer.Approved("tok", null)),
        )
        assertEquals(AccountToken("tok", null), w.run())
        assertEquals(
            listOf(SignInState.Starting, showing, showing.copy(unreachable = true), showing),
            w.states,
        )
    }
}
