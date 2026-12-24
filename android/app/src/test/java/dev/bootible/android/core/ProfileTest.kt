package dev.bootible.android.core

import java.io.File
import java.time.Instant
import java.time.ZoneId
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A saved profile means here what it means to the PC app: the examples in
 *  src/test/fixtures/profiles.json are worked out by @bootible/core. */
class ProfileTest {
    @Serializable
    private data class Store(@SerialName("package") val packageName: String, val name: String)

    @Serializable
    private data class Sides(val top: String, val bottom: String)

    @Serializable
    private data class Case(
        val what: String,
        val ui: JsonElement,
        val apps: List<String>,
        val missing: List<String>,
        val storeApps: List<Store>,
        val obtainiumSeed: Boolean,
        val obtainiumLink: String,
        val cocoonFiles: Sides,
        val needsPc: List<String>,
    )

    private val catalog = parseCatalog(File("src/main/assets/catalog.json").readText())
    private val cases = Json.decodeFromString(
        ListSerializer(Case.serializer()),
        File("src/test/fixtures/profiles.json").readText(),
    )
    private val thor = catalog.devices.first { it.id == "ayn-thor" }

    @Test
    fun readsEachExampleProfileAsThePcAppDoes() {
        assertTrue("the fixture has cases", cases.size >= 5)
        for (case in cases) {
            val choices = readChoices(case.ui as JsonObject, catalog)
            assertEquals("${case.what}: apps", case.apps, choices.apps)
            assertEquals("${case.what}: missing", case.missing, choices.missing)
            assertEquals(
                "${case.what}: Play Store apps",
                case.storeApps.map { StoreApp(it.packageName, it.name) },
                choices.storeApps,
            )
            assertEquals("${case.what}: Obtainium's setting", case.obtainiumSeed, choices.obtainiumSeed)
            assertEquals(
                "${case.what}: pictures the account keeps",
                case.cocoonFiles,
                Sides(choices.cocoonTopFile, choices.cocoonBottomFile),
            )
            assertEquals("${case.what}: needs a PC", case.needsPc, needsPc(choices, catalog))
            val apps = choices.apps.map { id ->
                assertNotNull("$id is in the fixture and not in the catalog", catalog.app(id))
                catalog.app(id)!!
            }
            assertEquals(
                "${case.what}: Obtainium's list",
                case.obtainiumLink,
                obtainiumLink(obtainiumHandover(apps, choices.obtainiumLinks, listOf("arm64-v8a"))),
            )
        }
    }

    @Test
    fun readsAProjectLinkHoweverItWasPasted() {
        val project = RepoLink("https://github.com/someone/their-app", "someone", "their-app")
        assertEquals(project, parseRepoLink("https://github.com/someone/their-app"))
        assertEquals(project, parseRepoLink("  github.com/someone/their-app/releases/latest "))
        assertEquals(project, parseRepoLink("HTTPS://www.GitHub.com/someone/their-app.git"))
        assertEquals("https://gitlab.com/a/b", parseRepoLink("gitlab.com/a/b")?.url)
        assertNull(parseRepoLink(""))
        assertNull(parseRepoLink("https://github.com/someone"))
        assertNull(parseRepoLink("https://example.com/someone/their-app"))
        assertNull(parseRepoLink("https://github.com:8443/someone/their-app"))
        assertNull(parseRepoLink("https://github.com/some one/their app"))
    }

    @Test
    fun onlyRealPackagesArePlayStoreApps() {
        assertTrue(isPlayPackage("com.example.game"))
        assertTrue(isPlayPackage("org.example_two.tool9"))
        assertFalse(isPlayPackage("game"))
        assertFalse(isPlayPackage("com.example.game; rm"))
        assertFalse(isPlayPackage("com.9lives.game"))
        assertFalse(isPlayPackage("a." + "b".repeat(300)))
    }

    @Test
    fun aPlayStoreAppOfThePersonsOwnIsARowTheListCanShow() {
        val row = StoreApp("com.example.game", "A Game").asCatalogApp()
        assertEquals("store:com.example.game", row.id)
        assertEquals("A Game", row.name)
        assertEquals("com.example.game", row.android.packageFor(listOf("arm64-v8a")))
        assertEquals(Source.Play, row.android.source)
        assertNull("it is not a catalog app", catalog.app(row.id))
    }

    @Test
    fun readsTheAccountsListNewestFirst() {
        val text = """{"profiles":[
            {"id":"a","name":"Older","version":2,"updated_at":100,"deleted":0},
            {"id":"b","name":"Newer","version":1,"updated_at":300,"deleted":0,"later":"ignored"}
        ]}"""
        assertEquals(
            listOf(ProfileSummary("b", "Newer", 1, 300), ProfileSummary("a", "Older", 2, 100)),
            parseProfileList(text),
        )
        assertEquals(emptyList<ProfileSummary>(), parseProfileList("""{"profiles":[]}"""))
        assertNull(parseProfileList("""{"error":"unauthorized"}"""))
        assertNull(parseProfileList("<html>"))
    }

    @Test
    fun readsOneProfileAndKeepsItsChoicesAsTheyArrived() {
        val text = """{"id":"p1","name":"Thor","device_id":"ayn-thor","base_id":null,"version":4,"updated_at":9,"deleted":0,
            "ui_json":"{\"apps\":[\"obtainium\"],\"somethingNew\":{\"kept\":true}}"}"""
        val profile = parseSavedProfile(text)!!
        assertEquals("p1", profile.id)
        assertEquals("Thor", profile.name)
        assertEquals("ayn-thor", profile.deviceId)
        assertEquals(4, profile.version)
        assertEquals(setOf("apps", "somethingNew"), profile.ui.keys)
        assertEquals(listOf("obtainium"), readChoices(profile.ui, catalog).apps)
    }

    @Test
    fun choicesThatAreNotAnObjectAreNoChoices() {
        for (ui in listOf("[1,2]", "null", "not json", "\\\"text\\\"")) {
            val profile = parseSavedProfile("""{"id":"p","name":"N","device_id":null,"version":1,"ui_json":"$ui"}""")
            assertNotNull(ui, profile)
            assertTrue(ui, profile!!.ui.isEmpty())
            assertNull(profile.deviceId)
        }
        assertNull(parseSavedProfile("""{"error":"not-found"}"""))
    }

    @Test
    fun saysWhichDeviceAProfileIsFor() {
        assertEquals(ProfileFit.Here, profileFit("ayn-thor", catalog, thor))
        // On an Android handheld bootible doesn't know, a Thor's profile is another device's.
        assertEquals(ProfileFit.OtherAndroid(thor.name), profileFit("ayn-thor", catalog, null))
        val ally = profileFit("rog-ally", catalog, thor)
        assertTrue(ally is ProfileFit.OtherFamily && ally.name.contains("Ally"))
        assertFalse(ally.usable)
        assertTrue(profileFit("steamdeck", catalog, thor) is ProfileFit.OtherFamily)
        assertEquals(ProfileFit.Unknown, profileFit("a-device-from-a-newer-bootible", catalog, thor))
        assertEquals(ProfileFit.Unknown, profileFit(null, catalog, thor))
        assertTrue(ProfileFit.Here.usable && ProfileFit.OtherAndroid("x").usable && !ProfileFit.Unknown.usable)
    }

    @Test
    fun saysHowMuchOfAProfileThisDeviceDoes() {
        val everything = readChoices(cases.first().ui as JsonObject, catalog)
        val pc = needsPc(everything, catalog)
        assertEquals("13 apps. 7 settings need the bootible app on a PC.", profileLine(everything, pc))
        val one = everything.copy(apps = listOf("obtainium"), storeApps = emptyList())
        assertEquals("1 app. 1 setting needs the bootible app on a PC.", profileLine(one, listOf("Set the fan mode")))
        assertEquals("1 app.", profileLine(one, emptyList()))
    }

    @Test
    fun saysWhenAProfileLastChangedOnTheClockWhereTheDeviceIs() {
        val auckland = ZoneId.of("Pacific/Auckland")
        // 22 Dec 2026, 10:00 in Auckland.
        val now = Instant.parse("2026-12-21T21:00:00Z")
        fun at(time: String) = Instant.parse(time).toEpochMilli()
        // 02:42 UTC on the 21st is 15:42 on the 21st in Auckland: yesterday there.
        assertEquals("Updated yesterday at 3:42 pm", updatedLine(at("2026-12-21T02:42:00Z"), now, auckland))
        // 20:05 UTC on the 21st is 09:05 on the 22nd in Auckland.
        assertEquals("Updated today at 9:05 am", updatedLine(at("2026-12-21T20:05:00Z"), now, auckland))
        assertEquals("Updated today at 8:05 pm", updatedLine(at("2026-12-21T20:05:00Z"), now, ZoneId.of("UTC")))
        assertEquals("Updated 3 Dec 2026 at 12:00 pm", updatedLine(at("2026-12-02T23:00:00Z"), now, auckland))
        assertEquals("Updated 3 Dec 2026 at 12:30 am", updatedLine(at("2026-12-02T11:30:00Z"), now, auckland))
        // A clock that is behind the server's still reads as today.
        assertEquals("Updated today at 11:00 am", updatedLine(at("2026-12-22T22:00:00Z"), now, auckland))
        assertEquals("", updatedLine(0, now, auckland))
    }

    @Test
    fun aSaveKeepsWhatAProfileMeansAndWhatThisAppDoesNotSet() {
        val set = setOf("apps", "dualScreenPresets", "liftChildProcessLimit", "autoRotate", "ayn", "obtainium")
        for (case in cases) {
            val ui = case.ui as JsonObject
            val was = readChoices(ui, catalog)
            val saved = savedUi(ui, was.apps, was.missing, was.options, was.obtainiumSeed, was.obtainiumLinks)
            assertEquals("${case.what}: read back", was, readChoices(saved, catalog))
            for (key in ui.keys - set) assertEquals("${case.what}: $key is kept", ui[key], saved[key])
        }
    }

    @Test
    fun aSaveCarriesWhatWasChangedOnTheDevice() {
        val ui = cases.first { it.what.startsWith("every setting") }.ui as JsonObject
        val was = readChoices(ui, catalog)
        val options = Options(
            dualScreenPresets = false,
            liftChildProcessLimit = false,
            autoRotate = "unchanged",
            performance = "standard",
            fan = "quiet",
            controllerStyle = "xbox",
        )
        val link = parseRepoLink("github.com/new/project")!!
        val saved = savedUi(ui, listOf("obtainium"), was.missing, options, obtainiumSeed = false, links = listOf(link))
        val now = readChoices(saved, catalog)
        assertEquals(listOf("obtainium"), now.apps)
        // An app this catalog lacks is still the profile's.
        assertTrue(was.missing.isNotEmpty())
        assertEquals(was.missing, now.missing)
        assertEquals(options, now.options)
        assertFalse(now.obtainiumSeed)
        assertEquals(listOf(link), now.obtainiumLinks)
        // What the handheld has no page for stays as the PC saved it.
        assertEquals(was.storeApps, now.storeApps)
        assertEquals(was.cocoonTop, now.cocoonTop)
        assertEquals(ui["apkFiles"], saved["apkFiles"])
        assertNotNull(ui["somethingANewerBootibleAdded"])
        assertEquals(ui["somethingANewerBootibleAdded"], saved["somethingANewerBootibleAdded"])
    }

    @Test
    fun aNewProfileHoldsOnlyWhatWasChosen() {
        val saved = savedUi(null, listOf("obtainium"), emptyList(), Options(), obtainiumSeed = true, links = emptyList())
        val now = readChoices(saved, catalog)
        assertEquals(listOf("obtainium"), now.apps)
        assertEquals(Options(), now.options)
        assertEquals(emptyList<StoreApp>(), now.storeApps)
        // The settings a profile starts with are the PC app's own.
        assertEquals(readChoices(JsonObject(emptyMap()), catalog).options, Options())
    }

    @Test
    fun offersNamesForANewProfileSoNoneIsTyped() {
        assertEquals(
            listOf("Thor main (AYN Thor)", "AYN Thor", "AYN Thor, 23 Dec"),
            suggestNames("Thor main", "AYN Thor", emptyList(), "23 Dec"),
        )
        assertEquals(listOf("AYN Thor", "AYN Thor, 23 Dec"), suggestNames(null, "AYN Thor", emptyList(), "23 Dec"))
        // A name the account uses gets a number, however it is spelled there.
        assertEquals(
            listOf("AYN Thor (2)", "AYN Thor, 23 Dec"),
            suggestNames("AYN Thor", "AYN Thor", listOf("ayn thor "), "23 Dec"),
        )
        assertEquals(
            "AYN Thor (3)",
            suggestNames(null, "AYN Thor", listOf("AYN Thor", "AYN Thor (2)"), "23 Dec").first(),
        )
    }

    @Test
    fun aKeptProfileReadsBackAsItWasWritten() {
        val ui = Json.parseToJsonElement("""{"apps": ["obtainium"], "somethingNewer": {"a": 1}}""") as JsonObject
        val kept = KeptProfile(SavedProfile("p-1", "Thor main", "ayn-thor", 7, ui), 1_700_000_000_000)
        assertEquals(kept, parseKeptProfile(keptProfileText(kept)))
        val noDevice = KeptProfile(SavedProfile("p-2", "No device", null, 1, JsonObject(emptyMap())), 0)
        assertEquals(noDevice, parseKeptProfile(keptProfileText(noDevice)))
    }

    @Test
    fun textThatIsNotAKeptProfileIsNone() {
        assertNull(parseKeptProfile(""))
        assertNull(parseKeptProfile("not json"))
        assertNull(parseKeptProfile("""{"name": "no id"}"""))
    }
}
