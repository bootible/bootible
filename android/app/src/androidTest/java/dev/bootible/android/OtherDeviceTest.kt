package dev.bootible.android

import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.test.ext.junit.runners.AndroidJUnit4
import dev.bootible.android.ui.MainActivity
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith

/** A device bootible doesn't know, before Android has allowed installs. */
@RunWith(AndroidJUnit4::class)
class OtherDeviceTest {
    private val world = FakeWorld(facts = FakeWorld.UNKNOWN, permissionGranted = false)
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
}
