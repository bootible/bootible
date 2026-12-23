package dev.bootible.android

import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToKey
import androidx.test.ext.junit.runners.AndroidJUnit4
import dev.bootible.android.core.AccountToken
import dev.bootible.android.core.Fetched
import dev.bootible.android.core.Options
import dev.bootible.android.core.ProfileSummary
import dev.bootible.android.core.Saved
import dev.bootible.android.core.SavedProfile
import dev.bootible.android.core.readChoices
import dev.bootible.android.ui.MainActivity
import dev.bootible.android.ui.DUAL_SCREEN_HERE
import dev.bootible.android.ui.SAVE_FAILED
import dev.bootible.android.ui.SAVE_GONE
import dev.bootible.android.ui.SET_FROM_PC
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith

/** The pages for the settings a PC sets, and keeping the choices in the account,
 *  on a signed-in device with one display. */
@RunWith(AndroidJUnit4::class)
class SavePagesTest {
    private val world = FakeWorld().apply {
        kept = AccountToken("tok-kept", "u@example.com")
        profileList = Fetched.Ok(listOf(ProfileSummary("p-thor", "Thor main", 3, 300)))
        savedProfiles = mapOf("p-thor" to Fetched.Ok(SavedProfile("p-thor", "Thor main", "ayn-thor", 3, THOR_UI)))
    }
    private val compose = createAndroidComposeRule<MainActivity>()

    @get:Rule
    val rules: RuleChain = RuleChain.outerRule(FakeWorldRule(world)).around(compose)

    private val model get() = compose.activity.model

    private fun waitFor(tag: String, text: String? = null) {
        compose.waitUntil(15_000) {
            val matcher = if (text == null) hasTestTag(tag) else hasTestTag(tag) and hasText(text, substring = true)
            compose.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty()
        }
    }

    private fun open(key: String) = compose.openPage(model, key)

    private fun loadThor() {
        compose.onNodeWithTag("saved-profiles").performClick()
        waitFor("profile:p-thor")
        compose.onNodeWithTag("profile:p-thor").performClick()
        waitFor("loaded-profile")
    }

    /** What the last save's choices mean, read the way a saved profile is. */
    private fun savedChoices() = readChoices(world.saves.last().ui, model.catalog)

    @Test
    fun theOptionsPageHoldsTheDualScreenAndAndroidSettings() {
        open("options")
        compose.onNodeWithTag("step-title").assertTextContains("Dual screen and Android options")
        // bootible's own defaults: the layouts on, the limit left alone.
        compose.onNodeWithTag("option-dual-screen").assertIsOn()
        // What the layouts setting does is said as the PC app says it, and that it is done here.
        compose.onNodeWithTag("option-dual-screen")
            .assertTextContains(model.catalog.settings.dualScreenHelp, substring = true)
        compose.onNodeWithTag("option-dual-screen").assertTextContains(DUAL_SCREEN_HERE, substring = true)
        assertTrue(model.catalog.settings.dualScreenHelp.startsWith("Sets Azahar to show the game on the top screen"))
        // The PC's note sits with the setting that is the PC's.
        compose.onNodeWithTag("options-list").performScrollToKey("pc-note")
        compose.onNodeWithTag("set-from-pc").assertTextContains(SET_FROM_PC)
        compose.onNodeWithTag("options-list").performScrollToKey("child")
        compose.onNodeWithTag("option-child-process").assertIsOff()
        compose.onNodeWithTag("option-child-process").performClick()
        compose.onNodeWithTag("options-list").performScrollToKey("dual")
        compose.onNodeWithTag("option-dual-screen").performClick()
        compose.onNodeWithTag("option-dual-screen").assertIsOff()
        compose.onNodeWithTag("options-list").performScrollToKey("child")
        compose.onNodeWithTag("option-child-process").assertIsOn()
        compose.onNodeWithTag("options-list").performScrollToKey("dual")
        assertEquals(Options(dualScreenPresets = false, liftChildProcessLimit = true), model.options)
        // Turning the page keeps them.
        open("device")
        open("options")
        compose.onNodeWithTag("option-dual-screen").assertIsOff()
    }

    @Test
    fun anAppThatNeedsManyProcessesTurnsThatSettingOn() {
        val app = model.catalog.childProcessApps.first()
        compose.openPageOf(model, app)
        compose.onNodeWithTag("app-list").performScrollToKey("app:$app")
        if (app !in model.selected) compose.onNodeWithTag("app:$app").performClick()
        open("options")
        compose.onNodeWithTag("options-list").performScrollToKey("child")
        compose.onNodeWithTag("option-child-process").assertIsOn()
        compose.onNodeWithTag("option-child-process")
            .assertTextContains("is ticked and needs this, so it is on.", substring = true)
    }

    @Test
    fun theDeviceSettingsPageTakesOneChoiceOfEach() {
        open("device")
        compose.onNodeWithTag("step-title").assertTextContains("Device settings")
        compose.onNodeWithTag("set-controller:unchanged").assertIsSelected()
        compose.onNodeWithTag("set-controller:nintendo").performClick()
        compose.onNodeWithTag("set-controller:nintendo").assertIsSelected()
        compose.onNodeWithTag("set-controller:unchanged").assertIsNotSelected()
        compose.onNodeWithTag("device-list").performScrollToKey("set:performance:high")
        compose.onNodeWithTag("set-performance:high").assertTextContains("High Performance")
        compose.onNodeWithTag("set-performance:high").performClick()
        compose.onNodeWithTag("device-list").performScrollToKey("set:fan:quiet")
        compose.onNodeWithTag("set-fan:quiet").performClick()
        // AYN's own settings don't take this pair, and the page says so.
        compose.onNodeWithTag("device-list").performScrollToKey("set:fan")
        compose.onNodeWithTag("set-fan-help").assertTextContains("Quiet fan with High Performance", substring = true)
        compose.onNodeWithTag("device-list").performScrollToKey("set:rotate:on")
        // Auto-rotate starts off, as in the PC app.
        compose.onNodeWithTag("set-rotate:off").assertIsSelected()
        compose.onNodeWithTag("set-rotate:on").performClick()
        assertEquals(
            Options(autoRotate = "on", performance = "high", fan = "quiet", controllerStyle = "nintendo"),
            model.options,
        )
    }

    @Test
    fun aLoadedProfileBringsItsSettingsAndARunSaysWhatAPcStillDoes() {
        loadThor()
        open("device")
        compose.onNodeWithTag("device-list").performScrollToKey("set:performance:high")
        compose.onNodeWithTag("set-performance:high").assertIsSelected()
        // Left as it is, the performance mode is no longer something a PC has to do.
        compose.onNodeWithTag("device-list").performScrollToKey("set:performance:unchanged")
        compose.onNodeWithTag("set-performance:unchanged").performClick()
        assertEquals(listOf("pc:Turn off auto-rotate"), model.leftovers.filter { it.key.startsWith("pc:") }.map { it.key })
    }

    @Test
    fun saveChangesPutsWhatIsOnThePagesInTheLoadedProfile() {
        loadThor()
        open("device")
        compose.onNodeWithTag("set-controller:xbox").performClick()
        compose.openPageOf(model, "fdroid")
        compose.onNodeWithTag("app-list").performScrollToKey("app:fdroid")
        compose.onNodeWithTag("app:fdroid").performClick()
        open("save")
        compose.onNodeWithTag("step-title").assertTextContains("Save your choices")
        compose.onNodeWithTag("save-summary").assertTextContains("Keeps 1 app, 1 project of your own and your settings", substring = true)
        compose.onNodeWithTag("save-changes-note").assertTextContains("Thor main", substring = true)
        compose.onNodeWithTag("save-changes").performClick()
        waitFor("save-note", "Saved as Thor main.")

        val save = world.saves.single()
        assertEquals("p-thor", save.id)
        assertEquals("Thor main", save.name)
        // The version it loaded, so a copy changed elsewhere is never replaced.
        assertEquals(3, save.expectVersion)
        val choices = savedChoices()
        assertEquals(listOf("obtainium"), choices.apps)
        // What this version of bootible does not have stays in the profile.
        assertEquals(listOf("an-app-from-a-newer-bootible"), choices.missing)
        assertEquals("xbox", choices.controllerStyle)
        assertEquals("high", choices.performance)
        assertEquals(listOf("com.example.game"), choices.storeApps.map { it.packageName })
        assertEquals(listOf("https://github.com/someone/their-app"), choices.obtainiumLinks.map { it.url })
        assertEquals(JsonPrimitive("kept"), save.ui["somethingANewerBootibleAdded"])

        // The next save follows on from the version the account gave this one.
        compose.openPageOf(model, "fdroid")
        compose.onNodeWithTag("app-list").performScrollToKey("app:fdroid")
        compose.onNodeWithTag("app:fdroid").performClick()
        open("save")
        // A change after a save takes the "Saved" line away.
        compose.onNodeWithTag("save-note").assertDoesNotExist()
        compose.onNodeWithTag("save-changes").performClick()
        waitFor("save-note", "Saved as Thor main.")
        assertEquals(listOf(3, 4), world.saves.map { it.expectVersion })
        assertEquals(listOf("obtainium", "fdroid"), savedChoices().apps)
    }

    @Test
    fun aProfileChangedOnAnotherDeviceIsNotReplaced() {
        loadThor()
        world.saveAnswer = { Saved.Changed }
        open("save")
        compose.onNodeWithTag("save-changes").performClick()
        waitFor("save-note", "This profile was changed on another device")
        // The account's copy by now: another app, and one version on.
        world.savedProfiles = mapOf(
            "p-thor" to Fetched.Ok(SavedProfile("p-thor", "Thor main", "ayn-thor", 4, NEWER_UI)),
        )
        compose.onNodeWithTag("save-load-newer").performClick()
        compose.waitUntil(15_000) { model.loaded?.saved?.version == 4 }
        compose.onNodeWithTag("save-note").assertDoesNotExist()
        assertEquals(setOf("obtainium", "shizuku"), model.selected)
        // Saving now goes over the newer copy.
        world.saveAnswer = { Saved.Ok(5) }
        compose.onNodeWithTag("save-changes").performClick()
        waitFor("save-note", "Saved as Thor main.")
        assertEquals(4, world.saves.last().expectVersion)
    }

    @Test
    fun saveAsNewKeepsTheChoicesUnderANamePickedFromAList() {
        loadThor()
        open("save")
        // The account already has "Thor main", so that is not offered bare.
        compose.onNodeWithTag("save-new:0").assertTextContains("Thor main (AYN Thor)")
        compose.onNodeWithTag("save-new:1").assertTextContains("AYN Thor")
        compose.onNodeWithTag("save-new:0").performClick()
        waitFor("save-note", "Saved as Thor main (AYN Thor).")

        val save = world.saves.single()
        assertTrue("a new id: ${save.id}", save.id != "p-thor" && Regex("^[A-Za-z0-9_-]{1,64}$").matches(save.id))
        assertEquals("Thor main (AYN Thor)", save.name)
        assertNull(save.expectVersion)
        assertEquals("ayn-thor", save.deviceId)
        assertEquals(listOf("obtainium", "fdroid"), savedChoices().apps)
        // The new one is the profile in use, so Save changes now goes to it.
        assertEquals(save.id, model.loaded?.id)
        compose.onNodeWithTag("save-changes-note").assertTextContains("Thor main (AYN Thor)", substring = true)
        // And that name is taken now.
        compose.onNodeWithTag("save-new:0").assertTextContains("AYN Thor")
    }

    @Test
    fun withNoProfileLoadedTheChoicesAreSavedAsANewOne() {
        open("save")
        compose.onNodeWithTag("save-changes").assertDoesNotExist()
        compose.onNodeWithTag("save-new:0").assertTextContains("AYN Thor")
        compose.onNodeWithTag("save-new:0").performClick()
        waitFor("save-note", "Saved as AYN Thor.")
        val save = world.saves.single()
        assertEquals("ayn-thor", save.deviceId)
        assertNull(save.expectVersion)
        assertEquals(model.selected, savedChoices().apps.toSet())
        compose.onNodeWithTag("save-changes").assertIsEnabled()
    }

    @Test
    fun aSaveThatDoesNotLandSaysWhyAndStaysSignedIn() {
        loadThor()
        open("save")
        world.saveAnswer = { Saved.Failed }
        compose.onNodeWithTag("save-changes").performClick()
        waitFor("save-note", SAVE_FAILED)
        world.saveAnswer = { Saved.Gone }
        compose.onNodeWithTag("save-changes").performClick()
        waitFor("save-note", SAVE_GONE)
        // A server from before handhelds could save refuses the token for a save
        // and still reads with it: that is not this device being signed out.
        world.saveAnswer = { Saved.SignedOut }
        compose.onNodeWithTag("save-changes").performClick()
        waitFor("save-note", SAVE_FAILED)
        assertEquals(AccountToken("tok-kept", "u@example.com"), world.kept)
        compose.onNodeWithTag("save-changes").assertIsEnabled()
    }

    @Test
    fun aDeviceSignedOutFromTheAccountIsToldSoWhenItSaves() {
        loadThor()
        open("save")
        world.saveAnswer = { Saved.SignedOut }
        world.profileList = Fetched.SignedOut
        compose.onNodeWithTag("save-changes").performClick()
        waitFor("save-signed-out")
        assertNull(world.kept)
        compose.onNodeWithTag("account-note").assertTextContains("signed out from your account", substring = true)
        compose.onNodeWithTag("save-sign-in").assertExists()
    }

    private companion object {
        val THOR_UI = Json.parseToJsonElement(
            """{
                "apps": ["obtainium", "fdroid", "an-app-from-a-newer-bootible"],
                "autoRotate": "off",
                "ayn": {"performance": "high"},
                "obtainium": {"seed": true, "links": ["github.com/someone/their-app"]},
                "storeApps": [{"package": "com.example.game", "name": "A Game"}],
                "somethingANewerBootibleAdded": "kept"
            }""",
        ) as JsonObject
        val NEWER_UI = Json.parseToJsonElement("""{"apps": ["obtainium", "shizuku"]}""") as JsonObject
    }
}
