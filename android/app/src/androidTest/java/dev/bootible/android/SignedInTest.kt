package dev.bootible.android

import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.test.ext.junit.runners.AndroidJUnit4
import dev.bootible.android.core.AccountToken
import dev.bootible.android.ui.MainActivity
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith

/** Opened on a device that signed in before. */
@RunWith(AndroidJUnit4::class)
class SignedInTest {
    private val world = FakeWorld().apply { kept = AccountToken("tok-kept", "u@example.com") }
    private val compose = createAndroidComposeRule<MainActivity>()

    @get:Rule
    val rules: RuleChain = RuleChain.outerRule(FakeWorldRule(world)).around(compose)

    @Test
    fun isStillSignedInWithNoCodeAndNoCallToTheServer() {
        compose.onNodeWithTag("signed-in-as").assertTextContains("Signed in as u@example.com")
        compose.onNodeWithTag("saved-profiles").assertExists()
        compose.onNodeWithTag("use-saved-profile").assertDoesNotExist()
        compose.onNodeWithTag("step-title").assertTextContains("Sign in and saved profiles")
        assertTrue(world.startedAs.isEmpty())
    }
}
