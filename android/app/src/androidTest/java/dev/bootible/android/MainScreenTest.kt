package dev.bootible.android

import android.view.KeyEvent
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.ComposeTimeoutException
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
import dev.bootible.android.core.InstalledVersion
import dev.bootible.android.ui.MainActivity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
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

    /** The first D-pad press leaves touch mode, as on the handheld, and Android uses
     *  that press up doing it. A real key event, because setInTouchMode doesn't reach
     *  the window before Android 13. Touch mode is the whole device's on older
     *  versions, so an earlier test can have left it already. */
    private fun leaveTouchMode() {
        if (!compose.activity.window.decorView.isInTouchMode) return
        InstrumentationRegistry.getInstrumentation().sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_DOWN)
    }

    /** Wait until this has the focus; if it never does, say what has it. */
    private fun waitForFocus(tag: String) {
        try {
            compose.waitUntil(5_000) {
                compose.onAllNodes(hasTestTag(tag) and isFocused()).fetchSemanticsNodes().isNotEmpty()
            }
        } catch (e: ComposeTimeoutException) {
            val has = compose.onAllNodes(isFocused()).fetchSemanticsNodes().map { it.config.toString() }
            val touch = compose.activity.window.decorView.isInTouchMode
            throw AssertionError("$tag never had the focus. Focused: $has. Touch mode: $touch", e)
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
        compose.onNodeWithTag("chosen-count").assertTextContains("2 chosen")
        compose.onNodeWithTag("install").performClick()

        compose.onNodeWithTag("status-list").assertExists()
        waitForText("summary", "0 to go")
        compose.onNodeWithTag("progress-title").assertTextContains("Finished")
        compose.onNodeWithTag("status-word:obtainium").assertTextContains("Installed")
        compose.onNodeWithTag("status-word:fdroid").assertTextContains("Skipped")
        compose.onNode(hasText("Couldn't reach the download site", substring = true)).assertExists()
        compose.onNodeWithTag("summary").assertTextContains("1 installed · 1 skipped · 0 failed", substring = true)
    }

    private fun choose(id: String) {
        compose.onNodeWithTag("app-list").performScrollToKey("app:$id")
        compose.onNodeWithTag("app:$id").performClick().assertIsOn()
    }

    private fun installedFromPlay(pkg: String) {
        world.installed[pkg] = InstalledVersion(1, "1.0", fromPlay = true)
    }

    @Test
    fun anAppUnderAnotherShowsOnlyWhileItsParentIsTicked() {
        compose.onNodeWithTag("app-list").performScrollToKey("brought:frontends")
        compose.onNodeWithTag("brought:frontends").assertExists()
        compose.onNodeWithTag("app-list").performScrollToKey("app:esde")
        compose.onNodeWithTag("brought-note:esde", useUnmergedTree = true).assertExists()
        compose.onNodeWithTag("app:esde-companion").assertDoesNotExist()

        compose.onNodeWithTag("app:esde").performClick().assertIsOn()
        choose("esde-companion")
        compose.onNodeWithTag("chosen-count").assertTextContains("3 chosen")

        // Unticking ES-DE takes ES-DE Companion with it.
        compose.onNodeWithTag("app-list").performScrollToKey("app:esde")
        compose.onNodeWithTag("app:esde").performClick().assertIsOff()
        compose.onNodeWithTag("app:esde-companion").assertDoesNotExist()
        compose.onNodeWithTag("chosen-count").assertTextContains("1 chosen")
    }

    @Test
    fun obtainiumIsHandedTheChosenAppsFromItsOwnButton() {
        compose.onNodeWithTag("obtainium-seed").assertIsOn()
        choose("shizuku")
        compose.onNodeWithTag("install").performClick()
        waitForText("summary", "0 to go")
        // Shizuku is left for Obtainium to install: bootible installs only Obtainium.
        compose.onNodeWithTag("summary").assertTextContains("1 installed · 0 skipped · 0 failed · 0 to go · 1 for Obtainium")
        compose.onNodeWithTag("status-word:shizuku").assertDoesNotExist()
        assertNull(world.installed["moe.shizuku.privileged.api"])
        compose.onNodeWithTag("obtainium-note").assertTextContains("its list of 2 apps", substring = true)
        // Nothing opens by itself.
        assertEquals(emptyList<String>(), world.handedToObtainium)

        compose.onNodeWithTag("obtainium-give").performClick()
        compose.waitForIdle()
        val link = world.handedToObtainium.single()
        assertTrue(link, link.startsWith("obtainium://apps/"))
        assertTrue(link, link.contains("dev.imranr.obtainium") && link.contains("moe.shizuku.privileged.api"))
        compose.onNodeWithTag("obtainium-note").assertTextContains("Tap Continue in Obtainium", substring = true)
    }

    @Test
    fun obtainiumIsHandedNothingWithItsSettingOffOrOnlyItself() {
        // Only Obtainium chosen: there is nothing to hand it.
        compose.onNodeWithTag("install").performClick()
        waitForText("summary", "0 to go")
        compose.onNodeWithTag("obtainium-handover").assertDoesNotExist()

        compose.onNodeWithTag("back-to-apps").performClick()
        compose.onNodeWithTag("obtainium-seed").performClick().assertIsOff()
        choose("shizuku")
        compose.onNodeWithTag("install").performClick()
        waitForText("summary", "0 to go")
        compose.onNodeWithTag("obtainium-handover").assertDoesNotExist()
        // With the setting off bootible installs Shizuku itself.
        compose.onNodeWithTag("status-word:shizuku").assertTextContains("Installed")
    }

    @Test
    fun playStoreAppsComeInOneListAfterTheRest() {
        choose("chrome")
        choose("discord")
        compose.onNodeWithTag("install").performClick()
        waitForText("progress-title", "Finish in the Play Store")
        compose.onNodeWithTag("by-bootible").assertExists()
        compose.onNode(hasText("1 app installed by bootible")).assertExists()
        compose.onNodeWithTag("store-count").assertTextContains("0 of 2 installed")
        compose.onNodeWithTag("store-note").assertTextContains("Sign in to the Play Store", substring = true)
        // Nothing opens by itself.
        assertEquals(emptyList<String>(), world.opened)

        // Any order: the second one first, and only its page opens.
        compose.onNodeWithTag("store-install:discord").performClick()
        compose.waitForIdle()
        assertEquals(listOf("com.discord"), world.opened)
        installedFromPlay("com.discord")
        waitForText("store-count", "1 of 2 installed")
        compose.onNodeWithTag("store-installed:discord").assertExists()
        compose.onNodeWithTag("store-install:discord").assertDoesNotExist()
        compose.onNodeWithTag("store-install:chrome").assertExists()

        installedFromPlay("com.android.chrome")
        waitForText("progress-title", "Finished")
        compose.onNodeWithTag("store-count").assertTextContains("2 of 2 installed")
        compose.onNodeWithTag("store-done").performClick()
        compose.onNodeWithTag("app-list").assertExists()
        compose.onNodeWithTag("store-reminder").assertDoesNotExist()
    }

    @Test
    fun whatIsSkippedStaysOnTheListForLater() {
        compose.onNodeWithTag("choose-none").performClick()
        choose("chrome")
        choose("discord")
        // Only Play Store apps: straight to the list, with nothing to download.
        compose.onNodeWithTag("install").performClick()
        compose.onNodeWithTag("store-count").assertTextContains("0 of 2 installed")
        compose.onNodeWithTag("by-bootible").assertDoesNotExist()
        compose.onNodeWithTag("store-done").performClick()
        assertEquals(setOf("chrome", "discord"), world.pending)
        compose.onNode(hasText("2 apps are left to install from the Play Store.")).assertExists()
        compose.onNodeWithTag("store-show").performClick()
        compose.onNodeWithTag("store-install:chrome").assertExists()
        compose.onNodeWithTag("store-done").performClick()
        // Unticking one takes it off.
        compose.onNodeWithTag("choose-none").performClick()
        compose.onNodeWithTag("store-reminder").assertDoesNotExist()
        assertEquals(emptySet<String>(), world.pending)
    }

    @Test
    fun noPlayStoreIsSaidOnTheList() {
        world.hasPlayStore = false
        choose("chrome")
        compose.onNodeWithTag("install").performClick()
        waitForText("progress-title", "Finish in the Play Store")
        compose.onNodeWithTag("store-install:chrome").performClick()
        waitForText("store-problem", "no Play Store")
    }

    @Test
    fun theControllerWorksThroughTheList() {
        compose.onNodeWithTag("choose-none").performClick()
        choose("chrome")
        choose("discord")
        compose.onNodeWithTag("install").performClick()
        compose.onNodeWithTag("store-list").assertExists()
        leaveTouchMode()
        waitForFocus("store-install:chrome")
        compose.onNodeWithTag("store-install:chrome").performKeyInput { pressKey(Key.ButtonA) }
        compose.waitForIdle()
        assertEquals(listOf("com.android.chrome"), world.opened)
        // Its button goes with the tick, and the next app takes the focus.
        installedFromPlay("com.android.chrome")
        waitForFocus("store-install:discord")
        installedFromPlay("com.discord")
        waitForFocus("store-done")
    }

    @Test
    fun anAppAlreadyInstalledIsSkipped() {
        world.installed["dev.imranr.obtainium"] = InstalledVersion(5, "1.0.0")
        compose.onNodeWithTag("install").performClick()
        waitForText("summary", "0 to go")
        compose.onNodeWithTag("status-word:obtainium").assertTextContains("Skipped")
    }

    @Test
    fun theDpadMovesAndAOrCentreSelects() {
        // The first app takes focus by itself.
        leaveTouchMode()
        waitForFocus("app:obtainium")
        // Obtainium is ticked, so its own setting is the next row down.
        compose.onNodeWithTag("app:obtainium").performKeyInput { pressKey(Key.DirectionDown) }
        compose.onNodeWithTag("obtainium-seed").assertIsFocused()
        compose.onNodeWithTag("obtainium-seed").performKeyInput { pressKey(Key.DirectionDown) }
        compose.onNodeWithTag("app:fdroid").assertIsFocused()
        compose.onNodeWithTag("app:fdroid").performKeyInput { pressKey(Key.ButtonA) }
        compose.onNodeWithTag("app:fdroid").assertIsOn()
        compose.onNodeWithTag("app:fdroid").performKeyInput { pressKey(Key.DirectionCenter) }
        compose.onNodeWithTag("app:fdroid").assertIsOff()
        compose.onNodeWithTag("app:fdroid").performKeyInput { pressKey(Key.DirectionUp) }
        compose.onNodeWithTag("obtainium-seed").assertIsFocused()
        compose.onNodeWithTag("obtainium-seed").performKeyInput { pressKey(Key.DirectionUp) }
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
