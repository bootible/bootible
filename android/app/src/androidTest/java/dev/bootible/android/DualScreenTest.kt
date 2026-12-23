package dev.bootible.android

import android.hardware.display.DisplayManager
import android.view.KeyEvent
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToKey
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import dev.bootible.android.core.AZAHAR_SET
import dev.bootible.android.core.Fetched
import dev.bootible.android.core.InstalledVersion
import dev.bootible.android.core.LinkAnswer
import dev.bootible.android.core.ProfileSummary
import dev.bootible.android.core.SavedProfile
import dev.bootible.android.core.SettingsScreen
import dev.bootible.android.core.SignInRow
import dev.bootible.android.core.Step
import dev.bootible.android.ui.MainActivity
import dev.bootible.android.ui.SETTINGS_AFTER_OBTAINIUM
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith

/**
 * Two screens. CI adds a second display before this runs (an overlay display,
 * `settings put global overlay_display_devices`, which Android lists as a
 * Presentation display); the test fails if there isn't one.
 */
@RunWith(AndroidJUnit4::class)
class DualScreenTest {
    private val world = FakeWorld()
    private val compose = createAndroidComposeRule<MainActivity>()

    private val secondDisplay = object : ExternalResource() {
        override fun before() {
            val dm = InstrumentationRegistry.getInstrumentation().targetContext.getSystemService(DisplayManager::class.java)
            val deadline = System.currentTimeMillis() + 20_000
            while (dm.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION).isEmpty() && System.currentTimeMillis() < deadline) {
                Thread.sleep(250)
            }
            assertTrue(
                "This test needs a second (Presentation) display; CI adds one with overlay_display_devices",
                dm.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION).isNotEmpty(),
            )
        }
    }

    @get:Rule
    val rules: RuleChain = RuleChain.outerRule(secondDisplay).around(FakeWorldRule(world)).around(compose)

    private val onCompanion = hasAnyAncestor(hasTestTag("companion"))

    private fun companionHas(tag: String, text: String) =
        compose.onAllNodes(hasTestTag(tag) and hasText(text, substring = true) and onCompanion)
            .fetchSemanticsNodes().isNotEmpty()

    private fun waitForCompanion() {
        compose.waitUntil(10_000) { compose.activity.screenRoles?.companion != null }
        compose.waitUntil(10_000) { compose.activity.model.twoScreens }
    }

    /** Turn to the page an app is on. */
    private fun page(appId: String) = compose.openPageOf(compose.activity.model, appId)

    @Test
    fun theSecondScreenHoldsTheAccountThenTheProgress() {
        waitForCompanion()
        compose.waitUntil(10_000) { companionHas("companion-account", "Sign in and saved profiles") }
        // The account is over there, once, so the pages here start at the apps.
        val steps = compose.activity.model.steps
        assertFalse(Step.Account in steps)
        compose.onNodeWithTag("step-title").assertTextContains(steps.first().title)
        compose.onNodeWithTag("step-count").assertTextContains("PAGE 1 OF ${steps.size}")
        compose.onNodeWithTag("step-back").assertIsNotEnabled()
        assertEquals(1, compose.onAllNodes(hasTestTag("use-saved-profile")).fetchSemanticsNodes().size)
        compose.onNode(hasTestTag("use-saved-profile") and onCompanion).assertExists()
        // Nothing over there lists what is chosen: this screen counts it.
        assertEquals(0, compose.onAllNodes(hasTestTag("app:obtainium") and onCompanion).fetchSemanticsNodes().size)
        compose.onNodeWithTag("chosen-count").assertTextContains("1 chosen")

        page("fdroid")
        compose.onNodeWithTag("app-list").performScrollToKey("app:fdroid")
        compose.onNodeWithTag("app:fdroid").performClick()
        compose.onNodeWithTag("chosen-count").assertTextContains("2 chosen")

        compose.onNodeWithTag("install").performClick()
        // The main screen keeps the controls; the list moves to the companion.
        compose.onNodeWithTag("list-on-companion").assertExists()
        compose.onNodeWithTag("status-list").assertDoesNotExist()
        compose.waitUntil(10_000) {
            compose.onAllNodes(hasTestTag("status-word:fdroid") and hasAnyAncestor(hasTestTag("companion-status-list")))
                .fetchSemanticsNodes().isNotEmpty()
        }
        compose.waitUntil(15_000) { companionHas("summary", "0 to go") }
        compose.onNode(hasTestTag("status-word:obtainium") and hasAnyAncestor(hasTestTag("companion-status-list")))
            .assertTextContains("Installed")
        // The account gives way to the progress for as long as the run is up.
        assertEquals(0, compose.onAllNodes(hasTestTag("use-saved-profile")).fetchSemanticsNodes().size)
        compose.onNodeWithTag("stop").assertDoesNotExist()
        compose.onNodeWithTag("back-to-apps").assertExists()
    }

    @Test
    fun theSettingsAndSavePagesAreOnTheScreenWithTheControls() {
        waitForCompanion()
        val model = compose.activity.model
        compose.openPage(model, "options")
        compose.onNodeWithTag("step-title").assertTextContains("Dual screen and Android options")
        compose.onNodeWithTag("option-dual-screen").assertIsOn()
        compose.onNodeWithTag("options-list").performScrollToKey("child-open")
        compose.onNodeWithTag("open-developer").performClick()

        compose.openPage(model, "device")
        compose.onNodeWithTag("set-controller:unchanged").assertIsSelected()
        compose.onNodeWithTag("device-list").performScrollToKey("rotate-open")
        compose.onNodeWithTag("open-rotate").performClick()
        assertEquals(listOf(SettingsScreen.DeveloperOptions, SettingsScreen.AutoRotate), world.settingsOpened)
        // The pages are here once: the second screen keeps the account.
        assertEquals(0, compose.onAllNodes(hasTestTag("open-rotate") and onCompanion).fetchSemanticsNodes().size)
        compose.waitUntil(10_000) { companionHas("companion-account", "Sign in and saved profiles") }

        compose.openPage(model, "save")
        compose.onNodeWithTag("step-title").assertTextContains("Save your choices")
        compose.onNodeWithTag("save-sign-in").assertExists()
    }

    @Test
    fun theSettingsStepIsOnTheScreenWithTheControls() {
        waitForCompanion()
        world.azaharFiles = mapOf("/sdcard/Azahar/config/config.ini" to "layout_option = 2\nsecondary_display_layout = 0\n")
        page("azahar")
        compose.onNodeWithTag("app-list").performScrollToKey("app:azahar")
        compose.onNodeWithTag("app:azahar").performClick()
        compose.onNodeWithTag("install").performClick()
        compose.waitUntil(15_000) { compose.onAllNodes(hasTestTag("settings-step")).fetchSemanticsNodes().isNotEmpty() }
        // The step and its button are here, once; the second screen keeps the list.
        compose.onNodeWithTag("settings-wait").assertTextContains(SETTINGS_AFTER_OBTAINIUM)
        assertEquals(0, compose.onAllNodes(hasTestTag("settings-update") and onCompanion).fetchSemanticsNodes().size)
        compose.onNodeWithTag("list-on-companion").assertExists()
        compose.onNodeWithTag("settings-update").performClick()
        compose.waitUntil(15_000) {
            compose.onAllNodes(hasTestTag("azahar-layout-note") and hasText(AZAHAR_SET, substring = true))
                .fetchSemanticsNodes().isNotEmpty()
        }
        assertEquals(
            "layout_option = 1\nsecondary_display_layout = 4\n",
            world.azaharFiles?.get("/sdcard/Azahar/config/config.ini"),
        )
        compose.onNodeWithTag("back-to-apps").assertExists()
    }

    @Test
    fun signingInAndTheSavedProfilesAreOnTheSecondScreen() {
        waitForCompanion()
        compose.waitUntil(10_000) { companionHas("companion-account", "Sign in and saved profiles") }
        compose.onNode(hasTestTag("use-saved-profile") and onCompanion).performClick()
        // The QR code, the characters and Cancel are together over there.
        compose.waitUntil(10_000) { companionHas("signin-code", "7KQ2") }
        assertEquals(1, compose.onAllNodes(hasTestTag("signin-qr")).fetchSemanticsNodes().size)
        compose.onNode(hasTestTag("signin-qr") and onCompanion).assertExists()
        compose.onNode(hasTestTag("signin-scan") and onCompanion).assertExists()
        compose.onNode(hasTestTag("signin-cancel") and onCompanion).assertExists()
        // The pages stay up here, and still turn.
        val steps = compose.activity.model.steps
        compose.onNodeWithTag("app-list").assertExists()
        compose.onNodeWithTag("step-next").performClick()
        compose.onNodeWithTag("step-title").assertTextContains(steps[1].title)
        compose.runOnUiThread {
            compose.activity.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_BUTTON_L1))
            compose.activity.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_BUTTON_L1))
        }
        compose.onNodeWithTag("step-title").assertTextContains(steps[0].title)

        world.profileList = Fetched.Ok(listOf(ProfileSummary("p-thor", "Thor main", 2, 100)))
        world.savedProfiles = mapOf(
            "p-thor" to Fetched.Ok(
                SavedProfile(
                    "p-thor",
                    "Thor main",
                    "ayn-thor",
                    2,
                    Json.parseToJsonElement("""{"apps":["obtainium","fdroid"],"ayn":{"fan":"smart"}}""") as JsonObject,
                ),
            ),
        )
        world.signIns = Fetched.Ok(listOf(SignInRow("device:d-1", "bootible on AYN Thor", "", current = true)))
        world.linkAnswer = LinkAnswer.Approved("tok-1", "u@example.com")
        // Signed in: the saved profiles come up over there, each row whole.
        compose.waitUntil(15_000) { companionHas("profile:p-thor", "Thor main") }
        assertEquals(0, compose.onAllNodes(hasTestTag("signin-qr")).fetchSemanticsNodes().size)
        assertTrue(companionHas("profile:p-thor", "2 apps. 2 settings need the bootible app on a PC."))
        assertTrue(companionHas("profile:p-thor", "Needs a PC: Set the fan mode"))
        compose.waitUntil(10_000) { companionHas("sign-in:device:d-1", "This device") }
        assertEquals(1, compose.onAllNodes(hasTestTag("signed-in-on")).fetchSemanticsNodes().size)
        // None of it is on the screen with the pages.
        assertEquals(1, compose.onAllNodes(hasTestTag("profile:p-thor")).fetchSemanticsNodes().size)
        compose.onNodeWithTag("app-list").assertExists()

        compose.onNode(hasTestTag("profile:p-thor") and onCompanion).performClick()
        compose.waitUntil(10_000) { companionHas("loaded-profile", "Using Thor main") }
        compose.onNode(hasTestTag("signed-in-as") and onCompanion).assertTextContains("u@example.com", substring = true)
        compose.onNodeWithTag("chosen-count").assertTextContains("2 chosen")
        page("fdroid")
        compose.onNodeWithTag("app-list").performScrollToKey("app:fdroid")
        compose.onNodeWithTag("app:fdroid").assertExists()
    }

    @Test
    fun thePlayStoreListIsOnTheScreenWithTheControls() {
        waitForCompanion()
        page("chrome")
        compose.onNodeWithTag("app-list").performScrollToKey("app:chrome")
        compose.onNodeWithTag("app:chrome").performClick()
        compose.onNodeWithTag("install").performClick()
        compose.waitUntil(15_000) { companionHas("companion-store-count", "0 of 1 installed") }
        // The buttons are here; how the other apps went is over there, once.
        compose.onNodeWithTag("store-install:chrome").assertExists()
        compose.onNode(hasTestTag("status-word:obtainium") and hasAnyAncestor(hasTestTag("companion-status-list")))
            .assertTextContains("Installed")
        compose.onNodeWithTag("store-install:chrome").performClick()
        world.installed["com.android.chrome"] = InstalledVersion(1, "1.0", fromPlay = true)
        compose.waitUntil(10_000) { companionHas("companion-store-count", "1 of 1 installed") }
    }
}
