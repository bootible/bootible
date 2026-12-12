package dev.bootible.android

import android.view.KeyEvent
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performScrollToKey
import androidx.compose.ui.test.pressKey
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import dev.bootible.android.ui.MainActivity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith

/** The main screen on one display, against fakes. */
@RunWith(AndroidJUnit4::class)
@OptIn(ExperimentalTestApi::class)
class MainScreenTest {
    private val world = FakeWorld()
    private val compose = createAndroidComposeRule<MainActivity>()

    @get:Rule
    val rules: RuleChain = RuleChain.outerRule(FakeWorldRule(world)).around(compose)

    private fun waitForText(tag: String, text: String) {
        compose.waitUntil(10_000) {
            compose.onAllNodes(hasTestTag(tag) and hasText(text, substring = true)).fetchSemanticsNodes().isNotEmpty()
        }
    }

    @Test
    fun showsTheDeviceAndTheRecommendedChoice() {
        compose.onNodeWithTag("device-name").assertTextContains("AYN Thor")
        compose.onNodeWithTag("ayn-modes-note").assertExists()
        compose.onNodeWithTag("app:obtainium").assertIsOn()
        compose.onNodeWithTag("app:fdroid").assertIsOff()
        compose.onNodeWithTag("chosen-count").assertTextContains("1 chosen")
    }

    @Test
    fun oneScreenMeansNoCompanion() {
        compose.waitForIdle()
        assertNull(compose.activity.screenRoles?.companion)
        assertEquals(0, compose.onAllNodes(hasTestTag("companion")).fetchSemanticsNodes().size)
    }

    @Test
    fun choosesAppsAndInstallsThemWithAResultEach() {
        world.unavailable += "org.fdroid.fdroid"
        compose.onNodeWithTag("app:fdroid").performClick().assertIsOn()
        compose.onNodeWithTag("app-list").performScrollToKey("app:firefox")
        compose.onNodeWithTag("app:firefox").performClick().assertIsOn()
        compose.onNodeWithTag("app-list").performScrollToKey("app:obtainium")
        compose.onNodeWithTag("chosen-count").assertTextContains("3 chosen")
        compose.onNodeWithTag("install").performClick()

        compose.onNodeWithTag("status-list").assertExists()
        waitForText("summary", "0 to go")
        compose.onNodeWithTag("progress-title").assertTextContains("Finished")
        compose.onNodeWithTag("status-word:obtainium").assertTextContains("Installed")
        compose.onNodeWithTag("status-word:fdroid").assertTextContains("Skipped")
        compose.onNode(hasText("Couldn't reach the download site", substring = true)).assertExists()
        // Firefox is Play Store only: its page was opened, and it isn't installed yet.
        compose.onNodeWithTag("status-word:firefox").assertTextContains("Skipped")
        assertEquals(listOf("org.mozilla.firefox"), world.opened)
        compose.onNodeWithTag("summary").assertTextContains("1 installed · 2 skipped · 0 failed", substring = true)
    }

    @Test
    fun anAppAlreadyInstalledIsSkipped() {
        world.installed["dev.imranr.obtainium"] = dev.bootible.android.core.InstalledVersion(5, "1.0.0")
        compose.onNodeWithTag("install").performClick()
        waitForText("summary", "0 to go")
        compose.onNodeWithTag("status-word:obtainium").assertTextContains("Skipped")
    }

    @Test
    fun theDpadMovesAndAOrCentreSelects() {
        // The first D-pad press leaves touch mode, as on the handheld, and Android
        // uses that press up doing it; the first app then takes focus by itself.
        // A real key event, because setInTouchMode doesn't reach the window before
        // Android 13.
        InstrumentationRegistry.getInstrumentation().sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_DOWN)
        compose.waitUntil(5_000) {
            compose.onAllNodes(hasTestTag("app:obtainium") and isFocused()).fetchSemanticsNodes().isNotEmpty()
        }
        compose.onNodeWithTag("app:obtainium").performKeyInput { pressKey(Key.DirectionDown) }
        compose.onNodeWithTag("app:fdroid").assertIsFocused()
        compose.onNodeWithTag("app:fdroid").performKeyInput { pressKey(Key.ButtonA) }
        compose.onNodeWithTag("app:fdroid").assertIsOn()
        compose.onNodeWithTag("app:fdroid").performKeyInput { pressKey(Key.DirectionCenter) }
        compose.onNodeWithTag("app:fdroid").assertIsOff()
        compose.onNodeWithTag("app:fdroid").performKeyInput { pressKey(Key.DirectionUp) }
        compose.onNodeWithTag("app:obtainium").assertIsFocused()
    }

    @Test
    fun bGoesBackFromTheResults() {
        compose.onNodeWithTag("install").performClick()
        waitForText("summary", "0 to go")
        compose.runOnUiThread {
            compose.activity.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_BUTTON_B))
            compose.activity.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_BUTTON_B))
        }
        compose.onNodeWithTag("app-list").assertExists()
        compose.onNodeWithTag("app:obtainium").assertIsOn()
    }

    @Test
    fun recommendedAndClearResetTheChoice() {
        compose.onNodeWithTag("choose-none").performClick()
        compose.onNodeWithTag("chosen-count").assertTextContains("0 chosen")
        compose.onNodeWithTag("choose-recommended").performClick()
        compose.onNodeWithTag("chosen-count").assertTextContains("1 chosen")
    }
}
