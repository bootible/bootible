package dev.bootible.android

import android.view.KeyEvent
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.ComposeTimeoutException
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performScrollToKey
import androidx.compose.ui.test.pressKey
import androidx.lifecycle.Lifecycle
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

    /** Turn to the page an app is on. */
    private fun page(appId: String) = compose.openPageOf(compose.activity.model, appId)

    /** A press of one of the controller's buttons, as the activity gets it. */
    private fun press(code: Int) {
        compose.runOnUiThread {
            compose.activity.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, code))
            compose.activity.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_UP, code))
        }
        compose.waitForIdle()
    }

    /** The person copies this somewhere else, as an address in the browser. */
    private fun copy(text: String) {
        world.copied = text
    }

    @Test
    fun startsOnTheAccountAndNextAndBackTurnThePages() {
        val steps = compose.activity.model.steps
        compose.onNodeWithTag("step-title").assertTextContains("Sign in and saved profiles")
        compose.onNodeWithTag("step-count").assertTextContains("PAGE 1 OF ${steps.size}")
        compose.onNodeWithTag("use-saved-profile").assertExists()
        compose.onNodeWithTag("app-list").assertDoesNotExist()
        compose.onNodeWithTag("step-back").assertIsNotEnabled()

        compose.onNodeWithTag("step-next").performClick()
        compose.onNodeWithTag("step-title").assertTextContains(steps[1].title)
        compose.onNodeWithTag("step-count").assertTextContains("PAGE 2 OF ${steps.size}")
        compose.onNodeWithTag("app-list").assertExists()
        // The account has its own page, so it is not on this one.
        compose.onNodeWithTag("use-saved-profile").assertDoesNotExist()

        compose.onNodeWithTag("step-back").performClick()
        compose.onNodeWithTag("step-title").assertTextContains("Sign in and saved profiles")

        // The last page has nowhere to go on to.
        compose.openPage(compose.activity.model, steps.last().key)
        compose.onNodeWithTag("step-title").assertTextContains("Save your choices")
        compose.onNodeWithTag("step-next").assertIsNotEnabled()
    }

    @Test
    fun eachGroupOfAppsHasItsOwnPage() {
        page("obtainium")
        compose.onNodeWithTag("app:obtainium").assertExists()
        compose.onNodeWithTag("page-count").assertTextContains("1 of ", substring = true)
        // An app from another group is not on this page.
        compose.onNodeWithTag("app-list").assertExists()
        assertEquals(0, compose.onAllNodes(hasTestTag("app:chrome")).fetchSemanticsNodes().size)
        page("chrome")
        compose.onNodeWithTag("app-list").performScrollToKey("app:chrome")
        compose.onNodeWithTag("app:chrome").assertExists()
        compose.onNodeWithTag("page-count").assertTextContains("0 of ", substring = true)
        compose.onNodeWithTag("app:obtainium").assertDoesNotExist()
        // What is chosen on the other pages still counts.
        compose.onNodeWithTag("chosen-count").assertTextContains("1 chosen")
    }

    @Test
    fun theShoulderButtonsTurnThePagesAndBGoesBackOne() {
        val steps = compose.activity.model.steps
        press(KeyEvent.KEYCODE_BUTTON_R1)
        compose.onNodeWithTag("step-title").assertTextContains(steps[1].title)
        press(KeyEvent.KEYCODE_BUTTON_R1)
        compose.onNodeWithTag("step-title").assertTextContains(steps[2].title)
        press(KeyEvent.KEYCODE_BUTTON_L1)
        compose.onNodeWithTag("step-title").assertTextContains(steps[1].title)
        press(KeyEvent.KEYCODE_BUTTON_B)
        compose.onNodeWithTag("step-title").assertTextContains("Sign in and saved profiles")
        // Nothing before the first page: L1 stays put.
        press(KeyEvent.KEYCODE_BUTTON_L1)
        compose.onNodeWithTag("step-title").assertTextContains("Sign in and saved profiles")
    }

    @Test
    fun aCopiedProjectAddressIsPastedNotTyped() {
        compose.openPage(compose.activity.model, "links")
        compose.onNodeWithTag("step-title").assertTextContains("More apps from GitHub or GitLab")
        compose.onNodeWithTag("links-empty").assertExists()
        // Obtainium is ticked, so there is something to follow the projects.
        compose.onNodeWithTag("links-need-obtainium").assertDoesNotExist()

        // Nothing copied yet: it says so and adds nothing.
        compose.onNodeWithTag("link-paste").performClick()
        compose.onNodeWithTag("link-note").assertTextContains("Nothing is copied.", substring = true)
        compose.onNodeWithTag("links-empty").assertExists()

        copy("https://github.com/someone/their-app")
        compose.onNodeWithTag("link-paste").performClick()
        compose.onNodeWithTag("link-remove:someone/their-app").assertExists()
        compose.onNodeWithTag("links-empty").assertDoesNotExist()
        compose.onNodeWithTag("link-note").assertDoesNotExist()

        compose.onNodeWithTag("link-paste").performClick()
        compose.onNodeWithTag("link-note").assertTextContains("someone/their-app is already in the list.")
        copy("not an address")
        compose.onNodeWithTag("link-paste").performClick()
        compose.onNodeWithTag("link-note").assertTextContains("Not a GitHub or GitLab project address", substring = true)

        compose.onNodeWithTag("link-remove:someone/their-app").performClick()
        compose.onNodeWithTag("links-empty").assertExists()
    }

    @Test
    fun aPastedProjectGoesToObtainiumWithTheChosenApps() {
        compose.openPage(compose.activity.model, "links")
        copy("github.com/someone/their-app")
        compose.onNodeWithTag("link-paste").performClick()
        compose.onNodeWithTag("install").performClick()
        waitForText("summary", "0 to go")
        compose.onNodeWithTag("obtainium-give").performClick()
        compose.waitForIdle()
        val link = world.handedToObtainium.single()
        assertTrue(link, link.contains("dev.imranr.obtainium") && link.contains("someone.their-app"))
    }

    @Test
    fun projectsSayWhenObtainiumIsNotTicked() {
        page("obtainium")
        compose.onNodeWithTag("app:obtainium").performClick().assertIsOff()
        compose.openPage(compose.activity.model, "links")
        compose.onNodeWithTag("links-need-obtainium").assertTextContains("Tick it on the", substring = true)
    }

    @Test
    fun personaliseSaysToLoadAProfileWhenThereIsNone() {
        compose.openPage(compose.activity.model, "personalise")
        compose.onNodeWithTag("personalise-none").assertTextContains("Load a saved profile", substring = true)
        compose.onNodeWithTag("backgrounds-now").assertDoesNotExist()
    }

    @Test
    fun showsTheDeviceAndTheRecommendedChoice() {
        compose.onNodeWithTag("device-name").assertTextContains("AYN Thor")
        compose.onNodeWithTag("ayn-modes-note").assertExists()
        page("obtainium")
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
        choose("fdroid")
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

    /** Android's install prompt covers bootible, then goes away. */
    private fun promptCoversBootible() = compose.activityRule.scenario.moveToState(Lifecycle.State.STARTED)

    private fun promptGoes() = compose.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)

    @Test
    fun anInstallPromptClosedWithNoAnswerIsOfferedAgainOrSkipped() {
        world.promptStaysOpen = true
        compose.onNodeWithTag("install").performClick()
        waitForText("status-word:obtainium", "Installing")
        compose.onNodeWithTag("prompt-closed").assertDoesNotExist()

        promptCoversBootible()
        promptGoes()
        waitForText("prompt-closed", "Obtainium")
        compose.onNodeWithTag("stop").assertExists()

        compose.onNodeWithTag("prompt-ask-again").performClick()
        compose.waitForIdle()
        assertEquals(1, world.askedAgain)

        compose.onNodeWithTag("prompt-skip").performClick()
        waitForText("summary", "0 to go")
        compose.onNodeWithTag("status-word:obtainium").assertTextContains("Skipped")
        compose.onNode(hasText("Not installed: the install was cancelled", substring = true)).assertExists()
        compose.onNodeWithTag("prompt-closed").assertDoesNotExist()
    }

    @Test
    fun anAnsweredInstallPromptOffersNothing() {
        world.promptStaysOpen = true
        compose.onNodeWithTag("install").performClick()
        waitForText("status-word:obtainium", "Installing")

        promptCoversBootible()
        world.answerPrompt()
        promptGoes()
        waitForText("summary", "0 to go")
        compose.onNodeWithTag("status-word:obtainium").assertTextContains("Installed")
        compose.onNodeWithTag("prompt-closed").assertDoesNotExist()
    }

    @Test
    fun stoppingWhileAPromptIsClosedTakesTheOfferAway() {
        world.promptStaysOpen = true
        compose.onNodeWithTag("install").performClick()
        waitForText("status-word:obtainium", "Installing")
        promptCoversBootible()
        promptGoes()
        waitForText("prompt-closed", "Obtainium")

        compose.onNodeWithTag("stop").performClick()
        compose.onNodeWithTag("progress-title").assertTextContains("Finished")
        compose.onNodeWithTag("prompt-closed").assertDoesNotExist()
        compose.onNodeWithTag("status-word:obtainium").assertTextContains("Skipped")
    }

    private fun choose(id: String) {
        page(id)
        compose.onNodeWithTag("app-list").performScrollToKey("app:$id")
        compose.onNodeWithTag("app:$id").performClick().assertIsOn()
    }

    private fun installedFromPlay(pkg: String) {
        world.installed[pkg] = InstalledVersion(1, "1.0", fromPlay = true)
    }

    @Test
    fun anAppUnderAnotherShowsOnlyWhileItsParentIsTicked() {
        page("esde")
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
        page("obtainium")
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
        compose.onNodeWithTag("obtainium-note").assertTextContains("let Obtainium install apps", substring = true)
    }

    @Test
    fun whatARunLeavesIsNumberedAndSaysWhichStepIsNext() {
        choose("shizuku")
        choose("chrome")
        compose.onNodeWithTag("install").performClick()
        waitForText("progress-title", "2 steps left")
        compose.onNodeWithTag("finish-word:Obtainium").assertTextContains("Do this next")
        compose.onNodeWithTag("finish-count:Obtainium").assertTextContains("0 of 1 installed")
        compose.onNodeWithTag("finish-word:PlayStore").assertTextContains("To do")
        compose.onNodeWithTag("store-count").assertTextContains("0 of 1 installed")

        // Obtainium installs its app: its step is done and the Play Store's is next.
        world.installed["moe.shizuku.privileged.api"] = InstalledVersion(1, "1.0")
        waitForText("finish-word:Obtainium", "Done")
        compose.onNodeWithTag("progress-title").assertTextContains("Finish in the Play Store")
        compose.onNodeWithTag("finish-word:PlayStore").assertTextContains("Do this next")

        installedFromPlay("com.android.chrome")
        waitForText("progress-title", "Finished")
        compose.onNodeWithTag("finish-word:PlayStore").assertTextContains("Done")
    }

    @Test
    fun theControllerStartsOnTheStepToDoNext() {
        choose("shizuku")
        choose("chrome")
        compose.onNodeWithTag("install").performClick()
        waitForText("progress-title", "2 steps left")
        leaveTouchMode()
        waitForFocus("obtainium-give")
        // Its apps installed, the focus moves on to the Play Store's first app.
        world.installed["moe.shizuku.privileged.api"] = InstalledVersion(1, "1.0")
        waitForFocus("store-install:chrome")
    }

    @Test
    fun oneStepAloneIsNotNumbered() {
        choose("chrome")
        compose.onNodeWithTag("install").performClick()
        waitForText("progress-title", "Finish in the Play Store")
        compose.onNodeWithTag("finish-step:PlayStore").assertDoesNotExist()
    }

    @Test
    fun obtainiumAloneIsNamedInTheTitle() {
        choose("shizuku")
        compose.onNodeWithTag("install").performClick()
        waitForText("progress-title", "Finish in Obtainium")
        compose.onNodeWithTag("finish-step:Obtainium").assertDoesNotExist()
        world.installed["moe.shizuku.privileged.api"] = InstalledVersion(1, "1.0")
        waitForText("progress-title", "Finished")
    }

    @Test
    fun obtainiumIsHandedNothingWithItsSettingOffOrOnlyItself() {
        // Only Obtainium chosen: there is nothing to hand it.
        compose.onNodeWithTag("install").performClick()
        waitForText("summary", "0 to go")
        compose.onNodeWithTag("obtainium-handover").assertDoesNotExist()

        compose.onNodeWithTag("back-to-apps").performClick()
        page("obtainium")
        compose.onNodeWithTag("obtainium-seed").performClick().assertIsOff()
        choose("shizuku")
        compose.onNodeWithTag("install").performClick()
        waitForText("summary", "0 to go")
        compose.onNodeWithTag("obtainium-handover").assertDoesNotExist()
        // With the setting off bootible installs Shizuku itself.
        compose.onNodeWithTag("status-word:shizuku").assertTextContains("Installed")
    }

    @Test
    fun theNotesAboveThePlayStoreAppsScrollWithThem() {
        choose("chrome")
        compose.onNodeWithTag("install").performClick()
        waitForText("progress-title", "Finish in the Play Store")
        compose.onNode(hasTestTag("store-note") and hasAnyAncestor(hasTestTag("store-list"))).assertExists()
        compose.onNode(hasTestTag("store-count") and hasAnyAncestor(hasTestTag("store-list"))).assertDoesNotExist()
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
        page("obtainium")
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
        // Unticking them takes them off. Clear is for the page it is on.
        page("chrome")
        compose.onNodeWithTag("choose-none").performClick()
        compose.onNode(hasText("1 app is left to install from the Play Store.")).assertExists()
        page("discord")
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
        page("obtainium")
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
        // The page's first app takes focus by itself.
        page("obtainium")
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
        page("obtainium")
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
        page("obtainium")
        compose.onNodeWithTag("choose-none").performClick()
        compose.onNodeWithTag("chosen-count").assertTextContains("0 chosen")
        compose.onNodeWithTag("choose-recommended").performClick()
        compose.onNodeWithTag("chosen-count").assertTextContains("1 chosen")
    }
}
