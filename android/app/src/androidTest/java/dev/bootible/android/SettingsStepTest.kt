package dev.bootible.android

import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToKey
import androidx.test.ext.junit.runners.AndroidJUnit4
import dev.bootible.android.core.AZAHAR_ALREADY
import dev.bootible.android.core.AZAHAR_NOT_ALLOWED
import dev.bootible.android.core.AZAHAR_NOT_OPENED
import dev.bootible.android.core.AZAHAR_NOT_READ
import dev.bootible.android.core.AZAHAR_SET
import dev.bootible.android.core.AccountToken
import dev.bootible.android.core.BACKGROUNDS_NOT_ALLOWED
import dev.bootible.android.core.BACKGROUNDS_NO_KEY
import dev.bootible.android.core.Fetched
import dev.bootible.android.core.ProfileSummary
import dev.bootible.android.core.SavedProfile
import dev.bootible.android.core.SettingsScreen
import dev.bootible.android.ui.MainActivity
import dev.bootible.android.ui.SETTINGS_AFTER_OBTAINIUM
import dev.bootible.android.ui.childProcessHint
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith

/** A run's last step, the settings this device makes itself, and the buttons
 *  that open the device's own settings for the ones it can't. One display. */
@RunWith(AndroidJUnit4::class)
class SettingsStepTest {
    private val world = FakeWorld().apply {
        kept = AccountToken("tok-kept", "u@example.com")
        profileList = Fetched.Ok(listOf(ProfileSummary("p-thor", "Thor main", 3, 300)))
        savedProfiles = mapOf("p-thor" to Fetched.Ok(SavedProfile("p-thor", "Thor main", "ayn-thor", 3, PICTURES_UI)))
    }
    private val compose = createAndroidComposeRule<MainActivity>()

    @get:Rule
    val rules: RuleChain = RuleChain.outerRule(FakeWorldRule(world)).around(compose)

    private val model get() = compose.activity.model

    private fun waitFor(tag: String, text: String? = null) {
        compose.waitUntil(15_000) {
            val matcher = if (text == null) hasTestTag(tag) else hasTestTag(tag) and hasText(text, substring = true)
            compose.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty()
        }
    }

    private fun loadThor() {
        compose.onNodeWithTag("saved-profiles").performClick()
        waitFor("profile:p-thor")
        compose.onNodeWithTag("profile:p-thor").performClick()
        waitFor("loaded-profile")
    }

    @Test
    fun settingsWaitForTheirButtonWhileObtainiumStillHasAppsToInstall() {
        loadThor()
        compose.onNodeWithTag("install").performClick()
        waitFor("settings-step")
        // Cocoon is Obtainium's to install, so nothing was tried for it yet.
        assertTrue(model.forObtainium.any { it.id == "cocoon" })
        compose.onNodeWithTag("settings-wait").assertTextContains(SETTINGS_AFTER_OBTAINIUM)
        compose.onNodeWithTag("backgrounds-note").assertDoesNotExist()

        // Pressed: it runs, and what stopped it is said with the way to fix it.
        compose.onNodeWithTag("settings-update").performClick()
        waitFor("backgrounds-note", BACKGROUNDS_NO_KEY)
        compose.onNodeWithTag("backgrounds-scan").assertExists()
        compose.onNodeWithTag("settings-wait").assertDoesNotExist()
        // The button is still there for another go.
        compose.onNodeWithTag("settings-update").assertIsEnabled()

        world.filesAllowed = false
        compose.onNodeWithTag("settings-update").performClick()
        waitFor("backgrounds-note", BACKGROUNDS_NOT_ALLOWED)
        compose.onNodeWithTag("backgrounds-allow").assertExists()
        compose.onNodeWithTag("settings-update").assertIsEnabled()
    }

    @Test
    fun settingsAreMadeStraightAwayWhenNothingIsLeftToObtainium() {
        loadThor()
        // Obtainium's setting off: bootible installs Cocoon itself.
        compose.runOnUiThread { model.toggleObtainiumSeed() }
        compose.onNodeWithTag("install").performClick()
        waitFor("backgrounds-note", BACKGROUNDS_NO_KEY)
        assertEquals(emptyList<String>(), model.forObtainium.map { it.id })
        compose.onNodeWithTag("settings-wait").assertDoesNotExist()
        compose.onNodeWithTag("settings-update").assertIsEnabled()
    }

    private fun chooseAzahar() {
        compose.openPageOf(model, "azahar")
        compose.onNodeWithTag("app-list").performScrollToKey("app:azahar")
        compose.onNodeWithTag("app:azahar").performClick()
        assertTrue("azahar" in model.selected)
    }

    @Test
    fun azaharsScreensAreSetFromUpdateSettingsOnceItHasBeenOpened() {
        chooseAzahar()
        compose.onNodeWithTag("install").performClick()
        waitFor("settings-step")
        // Obtainium installs Azahar, so its screens wait for the button.
        assertTrue(model.forObtainium.any { it.id == "azahar" })
        compose.onNodeWithTag("settings-wait").assertTextContains(SETTINGS_AFTER_OBTAINIUM)
        compose.onNodeWithTag("azahar-layout-note").assertDoesNotExist()

        // Pressed before Azahar has been opened: said, and nothing is touched.
        compose.onNodeWithTag("settings-update").performClick()
        waitFor("azahar-layout-note", AZAHAR_NOT_OPENED)
        compose.onNodeWithTag("settings-wait").assertDoesNotExist()
        assertEquals(emptyList<String>(), world.stopped)
        compose.onNodeWithTag("settings-update").assertIsEnabled()

        // Azahar opened and given its folder: the same button now sets it.
        world.azaharFiles = mapOf(INI to "layout_option = 2\nsecondary_display_layout = 0\n")
        compose.onNodeWithTag("settings-update").performClick()
        waitFor("azahar-layout-note", AZAHAR_SET)
        assertEquals("layout_option = 1\nsecondary_display_layout = 0\n", world.azaharFiles?.get(INI))
        // Azahar was ended first, so it can't write the old layout back.
        assertEquals(listOf("org.azahar_emu.azahar"), world.stopped)

        // Pressed again: already as wanted, and Azahar is left running.
        compose.onNodeWithTag("settings-update").performClick()
        waitFor("azahar-layout-note", AZAHAR_ALREADY)
        assertEquals(1, world.stopped.size)
    }

    @Test
    fun azaharsScreensAskForFileAccessAndCarryOnOnceItIsGiven() {
        world.filesAllowed = false
        world.azaharFiles = mapOf(INI to "layout_option = 0\nsecondary_display_layout = 0\n")
        chooseAzahar()
        compose.onNodeWithTag("install").performClick()
        waitFor("settings-step")
        compose.onNodeWithTag("settings-update").performClick()
        waitFor("azahar-layout-note", AZAHAR_NOT_ALLOWED)
        compose.onNodeWithTag("azahar-allow").assertExists()
        assertEquals("layout_option = 0\nsecondary_display_layout = 0\n", world.azaharFiles?.get(INI))

        // Back from Android's setting with it turned on.
        world.filesAllowed = true
        compose.runOnUiThread { model.refreshFilesAccess() }
        waitFor("azahar-layout-note", AZAHAR_SET)
        compose.onNodeWithTag("azahar-allow").assertDoesNotExist()
        assertEquals("layout_option = 1\nsecondary_display_layout = 0\n", world.azaharFiles?.get(INI))
    }

    @Test
    fun aStorageThatCannotBeReadIsSaidAndCanBeTriedAgain() {
        world.azaharFiles = null
        chooseAzahar()
        compose.onNodeWithTag("install").performClick()
        waitFor("settings-step")
        compose.onNodeWithTag("settings-update").performClick()
        waitFor("azahar-layout-note", AZAHAR_NOT_READ)
        compose.onNodeWithTag("settings-update").assertIsEnabled()
    }

    @Test
    fun azaharsScreensAreSetStraightAwayWhenBootibleInstalledIt() {
        world.azaharFiles = mapOf(INI to "layout_option = 0\nsecondary_display_layout = 0\n")
        chooseAzahar()
        // Obtainium's setting off: bootible installs Azahar itself, so nothing is waited on.
        compose.runOnUiThread { model.toggleObtainiumSeed() }
        compose.onNodeWithTag("install").performClick()
        waitFor("azahar-layout-note", AZAHAR_SET)
        assertEquals(emptyList<String>(), model.forObtainium.map { it.id })
        compose.onNodeWithTag("settings-wait").assertDoesNotExist()
    }

    @Test
    fun withTheLayoutsSettingOffAzaharsScreensAreLeftAlone() {
        world.azaharFiles = mapOf(INI to "layout_option = 0\nsecondary_display_layout = 0\n")
        chooseAzahar()
        compose.openPage(model, "options")
        compose.onNodeWithTag("option-dual-screen").performClick()
        compose.onNodeWithTag("install").performClick()
        waitFor("back-to-apps")
        compose.onNodeWithTag("settings-step").assertDoesNotExist()
        compose.onNodeWithTag("azahar-layout").assertDoesNotExist()
        assertEquals("layout_option = 0\nsecondary_display_layout = 0\n", world.azaharFiles?.get(INI))
        assertEquals(emptyList<String>(), world.stopped)
    }

    @Test
    fun aRunWithNoSettingsOfItsOwnHasNoSettingsStep() {
        compose.onNodeWithTag("install").performClick()
        waitFor("back-to-apps")
        compose.onNodeWithTag("settings-step").assertDoesNotExist()
    }

    @Test
    fun theSettingsPagesOpenTheDevicesOwnSettings() {
        compose.openPage(model, "options")
        compose.onNodeWithTag("options-list").performScrollToKey("child-open")
        compose.onNodeWithTag("open-developer-help")
            .assertTextContains(childProcessHint(android.os.Build.VERSION.SDK_INT), substring = true)
        compose.onNodeWithTag("open-developer").performClick()

        compose.openPage(model, "device")
        compose.onNodeWithTag("device-list").performScrollToKey("ayn-open")
        compose.onNodeWithTag("open-ayn").performClick()
        compose.onNodeWithTag("device-list").performScrollToKey("rotate-open")
        compose.onNodeWithTag("open-rotate").performClick()
        assertEquals(
            listOf(SettingsScreen.DeveloperOptions, SettingsScreen.Ayn, SettingsScreen.AutoRotate),
            world.settingsOpened,
        )
        compose.onNodeWithTag("settings-problem").assertDoesNotExist()

        // A device with no such screen says so, and says what still sets it.
        world.settingsScreens = emptySet()
        compose.onNodeWithTag("open-rotate").performClick()
        waitFor("settings-problem", "The bootible app on a PC can set it")
    }

    private companion object {
        const val INI = "/sdcard/Azahar/config/config.ini"

        /** Cocoon, followed by Obtainium, with a picture the account keeps. */
        val PICTURES_UI = Json.parseToJsonElement(
            """{
                "apps": ["obtainium", "cocoon"],
                "cocoonBackgrounds": {"top": "C:\\Users\\me\\Pictures\\top.png", "bottom": ""},
                "cocoonBackgroundFiles": {"top": "cocoon-0123456789abcdef0123456789abcdef", "bottom": ""}
            }""",
        ) as JsonObject
    }
}
