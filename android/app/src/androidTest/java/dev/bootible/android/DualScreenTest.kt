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
import dev.bootible.android.core.Fetched
import dev.bootible.android.core.InstalledVersion
import dev.bootible.android.core.LinkAnswer
import dev.bootible.android.core.ProfileSummary
import dev.bootible.android.core.SavedProfile
import dev.bootible.android.core.SignInRow
import dev.bootible.android.ui.MainActivity
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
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
        // Signed in: the saved profiles come up here, and the second screen describes one.
        compose.waitUntil(15_000) { companionHas("companion-profile", "Thor main") }
        compose.onNodeWithTag("signed-in-as").assertTextContains("u@example.com", substring = true)
        assertEquals(0, compose.onAllNodes(hasTestTag("signin-qr")).fetchSemanticsNodes().size)
        assertTrue(companionHas("companion-profile-line", "2 apps. 2 settings need the bootible app on a PC."))
        compose.onNode(hasTestTag("companion-needs-pc") and hasAnyAncestor(hasTestTag("companion"))).assertExists()
        compose.onNode(hasText("Set the fan mode") and hasAnyAncestor(hasTestTag("companion"))).assertExists()
        // The detail is over there, so the row here keeps to its one line.
        assertEquals(0, compose.onAllNodes(hasText("Needs a PC: Set the fan mode", substring = true)).fetchSemanticsNodes().size)

        // Where the account is signed in is over there too, once.
        compose.waitUntil(10_000) { companionHas("sign-in:device:d-1", "This device") }
        assertEquals(1, compose.onAllNodes(hasTestTag("signed-in-on")).fetchSemanticsNodes().size)

        compose.onNodeWithTag("profile:p-thor").performClick()
        compose.waitUntil(10_000) { companionHas("companion-summary", "2 apps chosen") }
        compose.onNodeWithTag("loaded-profile").assertTextContains("Using Thor main", substring = true)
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
