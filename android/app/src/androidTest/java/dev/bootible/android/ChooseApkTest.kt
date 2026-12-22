package dev.bootible.android

import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToKey
import androidx.test.ext.junit.runners.AndroidJUnit4
import dev.bootible.android.core.ArchiveInfo
import dev.bootible.android.ui.MainActivity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith

/**
 * An app sold by its maker (EmuDeck): the person hands bootible the APK they
 * have. Android's file picker is Android's own screen, so these tests give the
 * model the address the picker would have answered with.
 */
@RunWith(AndroidJUnit4::class)
class ChooseApkTest {
    private val world = FakeWorld().apply {
        files[EMUDECK_APK] = ArchiveInfo("com.emudeck.emudeck", 21, "2.1")
        files[OTHER_APK] = ArchiveInfo("org.other.app", 3, "0.3")
        notApps += A_PICTURE
    }
    private val compose = createAndroidComposeRule<MainActivity>()

    @get:Rule
    val rules: RuleChain = RuleChain.outerRule(FakeWorldRule(world)).around(compose)

    private fun waitFor(tag: String, text: String) {
        compose.waitUntil(15_000) {
            compose.onAllNodes(hasTestTag(tag) and hasText(text, substring = true)).fetchSemanticsNodes().isNotEmpty()
        }
    }

    private fun tickEmuDeck() {
        compose.openPageOf(compose.activity.model, "emudeck")
        compose.onNodeWithTag("app-list").performScrollToKey("app:emudeck")
        compose.onNodeWithTag("app:emudeck").performClick().assertIsOn()
        compose.onNodeWithTag("app-list").performScrollToKey("choose-apk:emudeck")
    }

    /** What the file picker does when the person chooses `address`, or closes it (null). */
    private fun pick(address: String?) {
        compose.runOnUiThread {
            compose.activity.model.wantApk("emudeck")
            compose.activity.model.apkChosen(address)
        }
    }

    @Test
    fun theWayToChooseIsUnderTheTickedAppOnly() {
        compose.openPageOf(compose.activity.model, "emudeck")
        compose.onNodeWithTag("app-list").performScrollToKey("app:emudeck")
        compose.onNodeWithTag("choose-apk:emudeck").assertDoesNotExist()
        tickEmuDeck()
        compose.onNodeWithTag("choose-apk:emudeck").assertTextContains("Choose APK…")
        compose.onNodeWithTag("apk-choice:emudeck").assertTextContains("Have EmuDeck's APK on this device?", substring = true)
        // Nothing is chosen, so nothing here needs Android's OK or installs.
        compose.onNodeWithTag("install").performClick()
        waitFor("status-word:emudeck", "Skipped")
        assertNull(world.installed["com.emudeck.emudeck"])
    }

    @Test
    fun aChosenApkIsNamedAndInstalledByTheRun() {
        tickEmuDeck()
        pick(EMUDECK_APK)
        waitFor("apk-choice:emudeck", "Chosen: EmuDeck-2.1.apk, version 2.1")
        compose.onNodeWithTag("install").performClick()
        waitFor("status-word:emudeck", "Installed")
        assertEquals(1L, world.installed["com.emudeck.emudeck"]?.code)
        assertEquals(true, EMUDECK_APK in world.installedFrom)
    }

    @Test
    fun aFileThatIsAnotherAppIsSaidAtOnceAndNotInstalled() {
        tickEmuDeck()
        pick(OTHER_APK)
        waitFor("apk-choice:emudeck", "other.apk is a different app (org.other.app). Choose EmuDeck's APK.")
        pick(A_PICTURE)
        waitFor("apk-choice:emudeck", "cover.png isn't an Android app. Choose EmuDeck's APK.")
        pick("content://files/gone.apk")
        waitFor("apk-choice:emudeck", "Couldn't open the file you chose")
        compose.onNodeWithTag("install").performClick()
        waitFor("status-word:emudeck", "Skipped")
        assertNull(world.installed["com.emudeck.emudeck"])
    }

    @Test
    fun closingThePickerKeepsTheChoice() {
        tickEmuDeck()
        pick(EMUDECK_APK)
        waitFor("apk-choice:emudeck", "Chosen: EmuDeck-2.1.apk")
        pick(null)
        compose.onNodeWithTag("apk-choice:emudeck").assertTextContains("Chosen: EmuDeck-2.1.apk", substring = true)
    }

    private companion object {
        const val EMUDECK_APK = "content://files/EmuDeck-2.1.apk"
        const val OTHER_APK = "content://files/other.apk"
        const val A_PICTURE = "content://files/cover.png"
    }
}
