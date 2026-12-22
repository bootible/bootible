package dev.bootible.android.core

import java.time.Instant
import java.time.ZoneId
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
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

        /** What the server says, in turn, to "has the phone left the files' keys?". */
        val taken = ArrayDeque<Taken?>()
        var filesAsks = 0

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

            override suspend fun saveProfile(token: String, save: ProfileSave): Saved = Saved.Failed

            override suspend fun signIns(token: String): Fetched<List<SignInRow>> = Fetched.Failed

            override suspend fun takeFiles(link: LinkStart): Taken? {
                filesAsks += 1
                return taken.removeFirst()
            }

            override suspend fun files(token: String): Fetched<List<KeptFile>> = Fetched.Failed

            override suspend fun fileChunk(token: String, id: String, index: Int): Fetched<ByteArray> = Fetched.Failed

            override fun phoneAddress(link: LinkStart) = "https://api.bootible.dev/link/${link.id}"
        }

        suspend fun run(): AccountToken? =
            signIn(api, "AYN Thor", { clock }, { states += it }, wait = { clock += it }, keys = keys)?.token

        suspend fun files(): Map<String, FileKey> =
            collectFiles(api, LinkSignIn(AccountToken("tok"), link, keys), { clock }, wait = { clock += it })
    }

    private val keys = newLinkKeyPair()

    // The device's one-time public key rides after the #, where no server sees it.
    private val showing = SignInState.Showing(
        "7KQ2",
        "https://api.bootible.dev/link/0123456789abcdef0123456789abcdef#k=${keys.publicKey}",
    )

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

    @Test
    fun theKeptTokenKeepsTheSavedFilesKeys() {
        val token = AccountToken("tok", "u@example.com", mapOf("cocoon-1" to FileKey("red sun.png", "ab".repeat(32))))
        assertEquals(token, parseAccountToken(token.toJson()))
        // One kept before files were: it reads as holding none.
        assertEquals(emptyMap<String, FileKey>(), parseAccountToken("""{"token":"tok"}""")?.files)
    }

    @Test
    fun showsAKeyOfItsOwnInEachCode() {
        val key = Regex("^[A-Za-z0-9_-]{87}$")
        assertEquals(true, key.matches(keys.publicKey))
        assertEquals(false, keys.publicKey == newLinkKeyPair().publicKey)
    }

    @Test
    fun waitsForThePhoneToSendTheFilesThenStops() = runTest {
        val none = World()
        none.taken += listOf(Taken.Waiting, null, Taken.Waiting, Taken.Gone)
        assertEquals(emptyMap<String, FileKey>(), none.files())
        assertEquals(4, none.filesAsks)
        assertEquals(3 * LINK_POLL_MS, none.clock)

        // A bundle that will not open is no files, not an error.
        val garbage = World()
        garbage.taken += Taken.Bundle("""{"v":1,"epk":"nope","sealed":"AAAA"}""")
        assertEquals(emptyMap<String, FileKey>(), garbage.files())
        assertEquals(1, garbage.filesAsks)
    }

    @Test
    fun givesUpOnTheFilesWhenThePhoneNeverAnswers() = runTest {
        val w = World()
        w.taken += List(400) { Taken.Waiting }
        assertEquals(emptyMap<String, FileKey>(), w.files())
        assertEquals((FILES_WAIT_MS / LINK_POLL_MS).toInt(), w.filesAsks)
    }

    @Test
    fun readsWhereTheAccountIsSignedIn() {
        val text = """{"signIns":[
            {"id":"device:d-1","device":"bootible on AYN Thor","startedAt":"2026-12-20T01:00:00.000Z","lastUsedAt":"2026-12-21T08:00:00.000Z","current":true},
            {"id":"s-2","device":"Chrome on Windows","startedAt":"2026-12-01T01:00:00.000Z","lastUsedAt":"2026-12-19T23:30:00.000Z","current":false},
            {"id":"s-3"}
        ]}"""
        assertEquals(
            listOf(
                SignInRow("device:d-1", "bootible on AYN Thor", "2026-12-21T08:00:00.000Z", current = true),
                SignInRow("s-2", "Chrome on Windows", "2026-12-19T23:30:00.000Z", current = false),
                SignInRow("s-3", "Unknown device", "", current = false),
            ),
            parseSignIns(text),
        )
        assertEquals(emptyList<SignInRow>(), parseSignIns("""{"signIns":[]}"""))
        assertNull(parseSignIns("""{"error":"unauthorized"}"""))
        assertNull(parseSignIns("<html>"))
    }

    @Test
    fun saysWhenASignInWasLastUsedByTheDayWhereThePersonIs() {
        val auckland = ZoneId.of("Pacific/Auckland")
        // 21 Dec 2026, 10:00 in Auckland.
        val now = Instant.parse("2026-12-20T21:00:00Z")
        assertEquals("Last used today", lastUsedLine("2026-12-20T11:30:00.000Z", now, auckland))
        // 23:30 on the 19th in UTC is 12:30 on the 20th in Auckland.
        assertEquals("Last used yesterday", lastUsedLine("2026-12-19T23:30:00.000Z", now, auckland))
        assertEquals("Last used 3 Dec 2026", lastUsedLine("2026-12-03T02:00:00.000Z", now, auckland))
        assertEquals("Last used yesterday", lastUsedLine("2026-12-19T23:30:00.000Z", now, ZoneId.of("UTC")))
        // A clock that is behind the server's still reads as today.
        assertEquals("Last used today", lastUsedLine("2026-12-21T09:00:00.000Z", now, auckland))
        assertEquals("", lastUsedLine("", now, auckland))
        assertEquals("", lastUsedLine("last week", now, auckland))
    }

    @Test
    fun aSaveSendsTheNameTheChoicesAndTheVersionItLoaded() {
        val ui = Json.parseToJsonElement("""{"apps":["obtainium"],"ayn":{"fan":"quiet"}}""") as JsonObject
        val change = Json.parseToJsonElement(saveBody(ProfileSave("p", "Thor", ui, 3, "ayn-thor"))) as JsonObject
        // The server keeps the device and sets the version and the time itself.
        assertEquals(setOf("name", "ui_json", "expect_version"), change.keys)
        assertEquals(JsonPrimitive("Thor"), change["name"])
        assertEquals(JsonPrimitive(3), change["expect_version"])
        assertEquals(ui, Json.parseToJsonElement((change["ui_json"] as JsonPrimitive).content))

        val fresh = Json.parseToJsonElement(saveBody(ProfileSave("n", "Thor", ui, null, "ayn-thor"))) as JsonObject
        assertEquals(setOf("name", "ui_json", "device_id"), fresh.keys)
        assertEquals(JsonPrimitive("ayn-thor"), fresh["device_id"])
    }

    @Test
    fun readsWhatTheServerSaysToASave() {
        assertEquals(Saved.Ok(4), savedAnswer(200, """{"ok":true,"version":4}""", changing = true))
        assertEquals(Saved.Failed, savedAnswer(200, "<html>", changing = true))
        assertEquals(Saved.Failed, savedAnswer(200, """{"ok":true,"version":"4"}""", changing = true))
        assertEquals(Saved.SignedOut, savedAnswer(401, null, changing = true))
        assertEquals(Saved.NotAllowed, savedAnswer(403, null, changing = true))
        assertEquals(Saved.Gone, savedAnswer(404, null, changing = true))
        // The account's copy moved on. For a new profile the same status is an id
        // already in use, which only trying again can fix.
        assertEquals(Saved.Changed, savedAnswer(409, null, changing = true))
        assertEquals(Saved.Failed, savedAnswer(409, null, changing = false))
        assertEquals(Saved.Failed, savedAnswer(500, null, changing = true))
    }
}
