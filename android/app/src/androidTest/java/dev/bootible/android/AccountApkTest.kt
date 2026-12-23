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
import dev.bootible.android.core.AccountToken
import dev.bootible.android.core.ArchiveInfo
import dev.bootible.android.core.FileKey
import dev.bootible.android.core.accountApkAddress
import dev.bootible.android.core.accountApkId
import dev.bootible.android.ui.MainActivity
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith

/**
 * An app sold by its maker (EmuDeck) whose APK the person added in the bootible
 * app on a PC: the account keeps it, the phone sent this device its key at
 * sign-in, and the run installs it with nothing chosen on the device.
 */
@RunWith(AndroidJUnit4::class)
class AccountApkTest {
    private val world = FakeWorld().apply {
        kept = AccountToken(
            "device-token",
            "me@example.com",
            mapOf(accountApkId("emudeck") to FileKey("EmuDeck-2.1.apk", "ab".repeat(32))),
        )
        files[KEPT_APK] = ArchiveInfo("com.emudeck.emudeck", 21, "2.1")
        files[CHOSEN_APK] = ArchiveInfo("com.emudeck.emudeck", 22, "2.2")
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

    @Test
    fun theApkTheAccountKeepsIsNamedAndInstalledByTheRun() {
        tickEmuDeck()
        compose.onNodeWithTag("apk-choice:emudeck")
            .assertTextContains("In your account: EmuDeck-2.1.apk. bootible installs it from there.")
        // A different file can still be chosen here.
        compose.onNodeWithTag("choose-apk:emudeck").assertTextContains("Choose APK…")
        compose.onNodeWithTag("install").performClick()
        waitFor("status-word:emudeck", "Installed")
        assertEquals(true, KEPT_APK in world.installedFrom)
    }

    @Test
    fun aFileChosenOnTheDeviceIsUsedBeforeTheAccounts() {
        tickEmuDeck()
        compose.runOnUiThread {
            compose.activity.model.wantApk("emudeck")
            compose.activity.model.apkChosen(CHOSEN_APK)
        }
        waitFor("apk-choice:emudeck", "Chosen: EmuDeck-2.2.apk, version 2.2")
        compose.onNodeWithTag("install").performClick()
        waitFor("status-word:emudeck", "Installed")
        assertEquals(true, CHOSEN_APK in world.installedFrom)
        assertEquals(false, KEPT_APK in world.installedFrom)
    }

    @Test
    fun signedOutTheAccountsApkIsNotOffered() {
        tickEmuDeck()
        compose.runOnUiThread { compose.activity.model.signOut() }
        compose.openPageOf(compose.activity.model, "emudeck")
        compose.onNodeWithTag("app-list").performScrollToKey("choose-apk:emudeck")
        waitFor("apk-choice:emudeck", "Have EmuDeck's APK on this device?")
        compose.onNodeWithTag("install").performClick()
        waitFor("status-word:emudeck", "Skipped")
        assertEquals(false, KEPT_APK in world.installedFrom)
    }

    private companion object {
        val KEPT_APK = accountApkAddress("emudeck")
        const val CHOSEN_APK = "content://files/EmuDeck-2.2.apk"
    }
}
