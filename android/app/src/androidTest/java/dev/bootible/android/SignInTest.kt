package dev.bootible.android

import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import dev.bootible.android.core.AccountToken
import dev.bootible.android.core.LinkAnswer
import dev.bootible.android.core.STOPPED_REFUSED
import dev.bootible.android.core.STOPPED_UNREACHABLE
import dev.bootible.android.core.StartAnswer
import dev.bootible.android.core.Taken
import dev.bootible.android.platform.KeystoreTokenStore
import dev.bootible.android.ui.MainActivity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith

/** Signing in with a phone, on one display, against a fake account server. */
@RunWith(AndroidJUnit4::class)
class SignInTest {
    private val world = FakeWorld()
    private val compose = createAndroidComposeRule<MainActivity>()

    @get:Rule
    val rules: RuleChain = RuleChain.outerRule(FakeWorldRule(world)).around(compose)

    private fun waitFor(tag: String, text: String? = null) {
        compose.waitUntil(15_000) {
            val matcher = if (text == null) hasTestTag(tag) else hasTestTag(tag) and hasText(text, substring = true)
            compose.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty()
        }
    }

    @Test
    fun showsACodeThenSignsInWhenThePhoneSaysYes() {
        compose.onNodeWithTag("signed-in-as").assertDoesNotExist()
        compose.onNodeWithTag("use-saved-profile").performClick()
        waitFor("signin-code", "7KQ2")
        // One screen: the QR code is here, beside the characters and Cancel.
        compose.onNodeWithTag("signin-qr").assertExists()
        compose.onNodeWithTag("signin-scan").assertExists()
        compose.onNodeWithTag("signin-status").assertTextContains("Waiting for your phone")
        compose.onNodeWithTag("signin-cancel").assertExists()
        assertEquals(listOf("AYN Thor"), world.startedAs.toList())

        world.linkAnswer = LinkAnswer.Approved("tok-1", "u@example.com")
        waitFor("signed-in-as", "Signed in as u@example.com")
        // It goes to the saved profiles by itself, read with the token it was just given.
        compose.onNodeWithTag("profiles-title").assertExists()
        waitFor("profiles-empty")
        assertEquals(AccountToken("tok-1", "u@example.com"), world.kept)
        assertEquals(listOf("tok-1"), world.profilesAskedWith.toList())
        compose.onNodeWithTag("profiles-back").performClick()
        compose.onNodeWithTag("step-title").assertTextContains("Sign in and saved profiles")
        compose.onNodeWithTag("saved-profiles").assertExists()
        compose.onNodeWithTag("use-saved-profile").assertDoesNotExist()
    }

    @Test
    fun waitsForThePhoneToSendTheSavedFilesAndCanCarryOnWithout() {
        world.taken = Taken.Waiting
        world.linkAnswer = LinkAnswer.Approved("tok-1", "u@example.com")
        compose.onNodeWithTag("use-saved-profile").performClick()
        // Signed in already: only the files are waited for, and said so in words.
        waitFor("signin-finishing", "Your phone is asking whether to send your saved files")
        assertEquals(AccountToken("tok-1", "u@example.com"), world.kept)
        compose.onNodeWithTag("signin-cancel").assertTextContains("Continue without them")
        compose.onNodeWithTag("signin-cancel").performClick()
        waitFor("profiles-title")
        assertEquals(AccountToken("tok-1", "u@example.com"), world.kept)
    }

    @Test
    fun signsOutHereAndOnTheServer() {
        compose.onNodeWithTag("use-saved-profile").performClick()
        waitFor("signin-code")
        world.linkAnswer = LinkAnswer.Approved("tok-1", "u@example.com")
        waitFor("sign-out")
        compose.onNodeWithTag("sign-out").performClick()
        waitFor("use-saved-profile")
        assertNull(world.kept)
        compose.waitUntil(5_000) { world.signedOut.toList() == listOf("tok-1") }
        compose.onNodeWithTag("account-note").assertDoesNotExist()
    }

    @Test
    fun aSignOutTheServerNeverHeardIsSaid() {
        world.signOutReaches = false
        compose.onNodeWithTag("use-saved-profile").performClick()
        waitFor("signin-code")
        world.linkAnswer = LinkAnswer.Approved("tok-1", null)
        waitFor("signed-in-as", "Signed in")
        compose.onNodeWithTag("sign-out").performClick()
        waitFor("account-note", "Signed out here.")
        assertNull(world.kept)
        compose.onNodeWithTag("use-saved-profile").assertExists()
    }

    @Test
    fun aNoOnThePhoneIsSaidAndCanBeTriedAgain() {
        world.linkAnswer = LinkAnswer.Refused
        compose.onNodeWithTag("use-saved-profile").performClick()
        waitFor("signin-stopped", STOPPED_REFUSED)
        compose.onNodeWithTag("signin-qr").assertDoesNotExist()
        assertNull(world.kept)

        world.linkAnswer = LinkAnswer.Waiting
        compose.onNodeWithTag("signin-retry").performClick()
        waitFor("signin-code", "7KQ2")
        assertEquals(2, world.startedAs.size)
    }

    @Test
    fun noConnectionIsSaidWithNoCodeShown() {
        world.startAnswer = StartAnswer.Unreachable
        compose.onNodeWithTag("use-saved-profile").performClick()
        waitFor("signin-stopped", STOPPED_UNREACHABLE)
        compose.onNodeWithTag("signin-code").assertDoesNotExist()
        compose.onNodeWithTag("signin-cancel").assertTextContains("Back")
        compose.onNodeWithTag("signin-cancel").performClick()
        compose.onNodeWithTag("step-title").assertTextContains("Sign in and saved profiles")
        compose.onNodeWithTag("use-saved-profile").assertExists()
    }

    @Test
    fun cancelGoesBackToTheAppsSignedOut() {
        compose.onNodeWithTag("use-saved-profile").performClick()
        waitFor("signin-code")
        compose.onNodeWithTag("signin-cancel").performClick()
        compose.onNodeWithTag("step-title").assertTextContains("Sign in and saved profiles")
        compose.onNodeWithTag("use-saved-profile").assertExists()
        // The phone answering a code nobody is waiting on signs nothing in.
        world.linkAnswer = LinkAnswer.Approved("tok-late", null)
        Thread.sleep(4_000)
        compose.onNodeWithTag("signed-in-as").assertDoesNotExist()
        assertNull(world.kept)
    }

    @Test
    fun theKeptTokenIsLockedAndReadsBackOnThisDevice() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val store = KeystoreTokenStore(context)
        store.clear()
        assertNull(store.load())
        store.save(AccountToken("tok-kept", "u@example.com"))
        assertEquals(AccountToken("tok-kept", "u@example.com"), KeystoreTokenStore(context).load())
        val files = context.getSharedPreferences("account", android.content.Context.MODE_PRIVATE).all.values.joinToString()
        assertEquals(false, files.contains("tok-kept"))
        store.clear()
        assertNull(KeystoreTokenStore(context).load())
    }
}
