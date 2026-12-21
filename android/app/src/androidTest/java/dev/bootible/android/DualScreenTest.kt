package dev.bootible.android

import android.hardware.display.DisplayManager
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
import dev.bootible.android.core.InstalledVersion
import dev.bootible.android.core.LinkAnswer
import dev.bootible.android.ui.MainActivity
import org.junit.Assert.assertEquals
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

    private fun companionHas(tag: String, text: String) =
        compose.onAllNodes(hasTestTag(tag) and hasText(text, substring = true)).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun theSecondScreenShowsTheChoiceThenTheProgress() {
        compose.waitUntil(10_000) { compose.activity.screenRoles?.companion != null }
        compose.waitUntil(10_000) { companionHas("companion-summary", "1 app chosen") }
        compose.onNodeWithTag("app:fdroid").performClick()
        compose.waitUntil(5_000) { companionHas("companion-summary", "2 apps chosen") }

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
        compose.onNodeWithTag("stop").assertDoesNotExist()
        compose.onNodeWithTag("back-to-apps").assertExists()
    }

    @Test
    fun theQrCodeIsOnTheSecondScreenWhileSigningIn() {
        compose.waitUntil(10_000) { compose.activity.screenRoles?.companion != null }
        compose.onNodeWithTag("use-saved-profile").performClick()
        compose.waitUntil(10_000) { companionHas("companion-signin", "Scan this") }
        // This screen keeps the characters and Cancel, and says where the code is.
        compose.onNodeWithTag("signin-code").assertTextContains("7KQ2")
        compose.onNodeWithTag("qr-on-companion").assertExists()
        compose.onNodeWithTag("signin-cancel").assertExists()
        // One QR code, and it is on the second screen.
        assertEquals(1, compose.onAllNodes(hasTestTag("signin-qr")).fetchSemanticsNodes().size)
        compose.onNode(hasTestTag("signin-qr") and hasAnyAncestor(hasTestTag("companion"))).assertExists()

        world.linkAnswer = LinkAnswer.Approved("tok-1", "u@example.com")
        compose.waitUntil(15_000) { companionHas("companion-summary", "1 app chosen") }
        compose.onNodeWithTag("signed-in-as").assertTextContains("u@example.com")
        assertEquals(0, compose.onAllNodes(hasTestTag("signin-qr")).fetchSemanticsNodes().size)
    }

    @Test
    fun thePlayStoreListIsOnTheScreenWithTheControls() {
        compose.waitUntil(10_000) { compose.activity.screenRoles?.companion != null }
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
