package dev.bootible.android

import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import dev.bootible.android.ui.MainActivity
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith

/** A device bootible doesn't know, before Android has allowed installs. */
@RunWith(AndroidJUnit4::class)
class OtherDeviceTest {
    // It was left part way through the Play Store list before Android closed it.
    private val world = FakeWorld(facts = FakeWorld.UNKNOWN, permissionGranted = false)
        .apply { pending = setOf("chrome", "not-in-the-catalog") }
    private val compose = createAndroidComposeRule<MainActivity>()

    @get:Rule
    val rules: RuleChain = RuleChain.outerRule(FakeWorldRule(world)).around(compose)

    @Test
    fun anUnknownDeviceStillWorksAndAsksToAllowInstalls() {
        compose.onNodeWithTag("device-unknown").assertExists()
        compose.onNodeWithTag("ayn-modes-note").assertDoesNotExist()
        compose.onNodeWithTag("allow-installs").assertExists()
        compose.onNodeWithTag("install").assertDoesNotExist()
    }

    @Test
    fun thePlayStoreListIsStillThereAfterAndroidClosesBootible() {
        compose.onNodeWithTag("store-reminder").assertExists()
        compose.onNodeWithTag("store-show").performClick()
        compose.onNodeWithTag("store-count").assertTextContains("0 of 1 installed")
        compose.onNodeWithTag("store-install:chrome").assertExists()
    }
}
