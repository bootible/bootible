package dev.bootible.android

import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToKey
import androidx.test.ext.junit.runners.AndroidJUnit4
import dev.bootible.android.core.AccountToken
import dev.bootible.android.core.Fetched
import dev.bootible.android.core.ProfileSummary
import dev.bootible.android.core.SavedProfile
import dev.bootible.android.core.SignInRow
import dev.bootible.android.ui.MainActivity
import dev.bootible.android.ui.NEEDS_PC
import dev.bootible.android.ui.NOT_IN_THIS_VERSION
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith

/** The account's saved profiles on a signed-in device with one display. */
@RunWith(AndroidJUnit4::class)
class ProfilesTest {
    private val world = FakeWorld().apply {
        kept = AccountToken("tok-kept", "u@example.com")
        profileList = Fetched.Ok(
            listOf(
                ProfileSummary("p-thor", "Thor main", 3, 300),
                ProfileSummary("p-ally", "Ally desk", 1, 200),
                ProfileSummary("p-gone", "Half saved", 1, 100),
            ),
        )
        savedProfiles = mapOf(
            "p-thor" to Fetched.Ok(SavedProfile("p-thor", "Thor main", "ayn-thor", 3, THOR_UI)),
            "p-ally" to Fetched.Ok(SavedProfile("p-ally", "Ally desk", "rog-ally", 1, JsonObject(emptyMap()))),
        )
        signIns = Fetched.Ok(
            listOf(
                SignInRow("device:d-1", "bootible on AYN Thor", "2026-12-21T08:00:00.000Z", current = true),
                SignInRow("s-2", "Chrome on Windows", "2020-03-04T12:00:00.000Z", current = false),
            ),
        )
    }
    private val compose = createAndroidComposeRule<MainActivity>()

    @get:Rule
    val rules: RuleChain = RuleChain.outerRule(FakeWorldRule(world)).around(compose)

    private fun waitFor(tag: String, text: String? = null) {
        compose.waitUntil(15_000) {
            val matcher = if (text == null) hasTestTag(tag) else hasTestTag(tag) and hasText(text, substring = true)
            compose.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty()
        }
    }

    /** Turn to the page an app is on. */
    private fun page(appId: String) = compose.openPageOf(compose.activity.model, appId)

    private fun loadThor() {
        compose.onNodeWithTag("saved-profiles").performClick()
        waitFor("profile:p-thor")
        compose.onNodeWithTag("profile:p-thor").performClick()
        waitFor("loaded-profile")
    }

    @Test
    fun saysWhenEachProfileLastChanged() {
        compose.onNodeWithTag("saved-profiles").performClick()
        waitFor("profile:p-thor", "Thor main")
        for (id in listOf("p-thor", "p-ally", "p-gone")) {
            compose.onNodeWithTag("profile-updated:$id", useUnmergedTree = true).assertTextContains("Updated ", substring = true)
        }
    }

    @Test
    fun listsEachProfileWithWhatThisDeviceDoesOfIt() {
        compose.onNodeWithTag("saved-profiles").performClick()
        waitFor("profile:p-thor", "Thor main")
        assertEquals(listOf("tok-kept"), world.profilesAskedWith.toList())
        compose.onNodeWithTag("profile:p-thor")
            .assertTextContains("3 apps. 2 settings need the bootible app on a PC.", substring = true)
        // One screen: what only a PC does is on the row itself.
        compose.onNodeWithTag("profile:p-thor").assertTextContains("Needs a PC: Turn off auto-rotate", substring = true)
        compose.onNodeWithTag("profile:p-thor").assertTextContains("Needs a PC: Set the performance mode", substring = true)
        compose.onNodeWithTag("profile:p-thor")
            .assertTextContains("an-app-from-a-newer-bootible: $NOT_IN_THIS_VERSION", substring = true)
        compose.onNodeWithTag("profile-line:p-ally").assertTextContains("This one is for", substring = true)
        compose.onNodeWithTag("profile-line:p-ally")
            .assertTextContains("Set it up from the bootible app on a PC.", substring = true)
        compose.onNodeWithTag("profile-line:p-gone").assertTextContains("Couldn't read this one.")
        // A profile for another kind of device is not something to press.
        compose.onNodeWithTag("profile:p-ally").performClick()
        compose.onNodeWithTag("profiles-title").assertExists()
        compose.onNodeWithTag("loaded-profile").assertDoesNotExist()
    }

    @Test
    fun saysWhereTheAccountIsSignedInAndSignsOutOnlyThisDevice() {
        compose.onNodeWithTag("saved-profiles").performClick()
        waitFor("profile:p-thor")
        compose.onNodeWithTag("profile-list").performScrollToKey("sign-in:s-2")
        waitFor("sign-in:s-2", "Chrome on Windows")
        compose.onNodeWithTag("sign-in:s-2").assertTextContains("Last used", substring = true)
        compose.onNodeWithTag("sign-in:s-2").assertTextContains("2020", substring = true)
        compose.onNodeWithTag("sign-in:device:d-1").assertTextContains("bootible on AYN Thor")
        compose.onNodeWithTag("sign-in:device:d-1").assertTextContains("This device")
        // The one Sign out is this device's own.
        assertEquals(1, compose.onAllNodes(hasText("Sign out")).fetchSemanticsNodes().size)
    }

    @Test
    fun theProfilesStillListWhenTheSignInsCannotBeRead() {
        world.signIns = Fetched.Failed
        compose.onNodeWithTag("saved-profiles").performClick()
        waitFor("profile:p-thor")
        compose.onNodeWithTag("signed-in-on").assertDoesNotExist()
        compose.onNodeWithTag("profiles-failed").assertDoesNotExist()
    }

    @Test
    fun loadingOneTicksItsAppsAndInstallsNothingByItself() {
        loadThor()
        // Back on the account's page, which says what is in use.
        compose.onNodeWithTag("step-title").assertTextContains("Sign in and saved profiles")
        compose.onNodeWithTag("loaded-profile")
            .assertTextContains("Using Thor main: 3 apps. 2 settings need the bootible app on a PC.", substring = true)
        // Its ticks are on the pages that follow, which say whose they are.
        page("obtainium")
        compose.onNodeWithTag("using-profile").assertTextContains("Using Thor main")
        compose.onNodeWithTag("app:obtainium").assertIsOn()
        page("fdroid")
        compose.onNodeWithTag("app-list").performScrollToKey("app:fdroid")
        compose.onNodeWithTag("app:fdroid").assertIsOn()
        compose.onNodeWithTag("chosen-count").assertTextContains("3 chosen")
        compose.onNodeWithTag("install").assertTextContains("Install 3 apps")
        assertTrue("nothing installs until Install is pressed", world.installed.isEmpty())
    }

    @Test
    fun aRunSaysWhatItLeftForThePcAndOffersTheProfilesOwnApps() {
        loadThor()
        compose.onNodeWithTag("install").performClick()
        // The profile's own Play Store app is in the list at the end.
        waitFor("store-install:store:com.example.game")
        compose.onNodeWithTag("store-install:store:com.example.game").performClick()
        assertEquals(listOf("com.example.game"), world.opened.toList())
        // Its own project goes to Obtainium with the chosen apps.
        waitFor("obtainium-give")
        compose.onNodeWithTag("obtainium-give").performClick()
        val link = world.handedToObtainium.single()
        assertTrue(link, link.contains("dev.imranr.obtainium") && link.contains("someone.their-app"))
        // What a PC has to do, and the app this version lacks, are said as skipped.
        compose.onNodeWithTag("store-list").performScrollToKey("pc:Set the performance mode")
        compose.onNodeWithTag("status-word:pc:Set the performance mode").assertTextContains("Skipped")
        assertTrue(compose.onAllNodes(hasText(NEEDS_PC), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
        compose.onNodeWithTag("store-list").performScrollToKey("missing:an-app-from-a-newer-bootible")
        compose.onNodeWithText(NOT_IN_THIS_VERSION, useUnmergedTree = true).assertExists()
    }

    @Test
    fun stopUsingItKeepsTheTicksAndDropsWhatWasOnlyInTheProfile() {
        loadThor()
        compose.onNodeWithTag("profile-drop").performClick()
        compose.onNodeWithTag("loaded-profile").assertDoesNotExist()
        compose.onNodeWithTag("profile-drop").assertDoesNotExist()
        page("fdroid")
        compose.onNodeWithTag("app-list").performScrollToKey("app:fdroid")
        compose.onNodeWithTag("app:fdroid").assertIsOn()
        compose.onNodeWithTag("using-profile").assertDoesNotExist()
        compose.onNodeWithTag("chosen-count").assertTextContains("2 chosen")
    }

    @Test
    fun signingOutDropsTheProfile() {
        loadThor()
        compose.onNodeWithTag("saved-profiles").performClick()
        waitFor("sign-out")
        compose.onNodeWithTag("sign-out").performClick()
        waitFor("use-saved-profile")
        compose.onNodeWithTag("loaded-profile").assertDoesNotExist()
        compose.onNodeWithTag("chosen-count").assertTextContains("2 chosen")
        assertNull(world.kept)
        compose.waitUntil(5_000) { world.signedOut.toList() == listOf("tok-kept") }
    }

    @Test
    fun aDeviceSignedOutFromTheAccountIsToldAndCanSignInAgain() {
        world.profileList = Fetched.SignedOut
        compose.onNodeWithTag("saved-profiles").performClick()
        waitFor("account-note", "This device was signed out from your account.")
        compose.onNodeWithTag("step-title").assertTextContains("Sign in and saved profiles")
        compose.onNodeWithTag("use-saved-profile").assertExists()
        assertNull(world.kept)
    }

    @Test
    fun noConnectionIsSaidAndCanBeTriedAgain() {
        val list = world.profileList
        world.profileList = Fetched.Failed
        compose.onNodeWithTag("saved-profiles").performClick()
        waitFor("profiles-failed", "Couldn't get your profiles.")
        compose.onNodeWithTag("profile-list").assertDoesNotExist()
        world.profileList = list
        compose.onNodeWithTag("profiles-retry").performClick()
        waitFor("profile:p-thor")
        compose.onNodeWithTag("profiles-failed").assertDoesNotExist()
    }

    @Test
    fun backLeavesTheChoicesAsTheyWere() {
        page("obtainium")
        compose.onNodeWithTag("app:obtainium").performClick().assertIsOff()
        compose.openPage(compose.activity.model, "account")
        compose.onNodeWithTag("saved-profiles").performClick()
        waitFor("profile:p-thor")
        compose.onNodeWithTag("profiles-back").assertTextContains("Back")
        compose.onNodeWithTag("profiles-back").performClick()
        compose.onNodeWithTag("loaded-profile").assertDoesNotExist()
        page("obtainium")
        compose.onNodeWithTag("app:obtainium").assertIsOff()
        compose.onNodeWithTag("using-profile").assertDoesNotExist()
    }

    @Test
    fun aProfilesOwnProjectsAreOnTheirPageAndCanBeRemoved() {
        loadThor()
        compose.openPage(compose.activity.model, "links")
        compose.onNodeWithTag("link-remove:someone/their-app").assertExists()
        compose.onNodeWithTag("link-remove:someone/their-app").performClick()
        compose.onNodeWithTag("links-empty").assertExists()
    }

    @Test
    fun personalizeSaysWhenTheProfileHasNoPictures() {
        loadThor()
        compose.openPage(compose.activity.model, "personalize")
        compose.onNodeWithTag("personalize-none").assertTextContains("Thor main has no pictures", substring = true)
        compose.onNodeWithTag("backgrounds-now").assertDoesNotExist()
    }

    @Test
    fun picturesTheAccountDoesNotKeepAreNamedWithTheWayToFixIt() {
        world.savedProfiles = world.savedProfiles +
            ("p-thor" to Fetched.Ok(SavedProfile("p-thor", "Thor main", "ayn-thor", 3, PICTURES_UI)))
        loadThor()
        compose.openPage(compose.activity.model, "personalize")
        compose.onNodeWithTag("personalize-top").assertTextContains("top.png")
        compose.onNodeWithTag("personalize-bottom").assertTextContains("No picture")
        compose.onNodeWithTag("personalize-not-kept").assertExists()
        // Nothing here can set them, so there is no button that would do nothing.
        compose.onNodeWithTag("backgrounds-now").assertDoesNotExist()
    }

    private companion object {
        /** Pictures chosen on a PC that the account does not keep. */
        val PICTURES_UI = Json.parseToJsonElement(
            """{
                "apps": ["obtainium", "cocoon"],
                "cocoonBackgrounds": {"top": "C:\\Users\\me\\Pictures\\top.png", "bottom": ""}
            }""",
        ) as JsonObject
        val THOR_UI = Json.parseToJsonElement(
            """{
                "apps": ["obtainium", "fdroid", "an-app-from-a-newer-bootible"],
                "autoRotate": "off",
                "ayn": {"performance": "high"},
                "obtainium": {"seed": true, "links": ["github.com/someone/their-app"]},
                "storeApps": [{"package": "com.example.game", "name": "A Game"}]
            }""",
        ) as JsonObject
    }
}
