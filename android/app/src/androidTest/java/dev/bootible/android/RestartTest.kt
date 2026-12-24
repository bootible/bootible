package dev.bootible.android

import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import dev.bootible.android.core.AccountToken
import dev.bootible.android.core.KeptProfile
import dev.bootible.android.core.SavedProfile
import dev.bootible.android.core.storeAppId
import dev.bootible.android.ui.MainActivity
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith

/** bootible starting again on a device that had a profile in use. */
@RunWith(AndroidJUnit4::class)
class RestartTest {
    private val world = FakeWorld().apply {
        kept = AccountToken("tok-kept", "u@example.com")
        loadedProfile = KeptProfile(SavedProfile("p-thor", "Thor main", "ayn-thor", 3, UI), 300)
        // What a run left for the Play Store: one of bootible's apps is not in it,
        // the profile's own app is.
        pending = setOf(storeAppId("com.example.own"))
    }
    private val compose = createAndroidComposeRule<MainActivity>()

    @get:Rule
    val rules: RuleChain = RuleChain.outerRule(FakeWorldRule(world)).around(compose)

    @Test
    fun theProfileInUseIsStillInUse() {
        compose.waitUntil(15_000) { compose.onAllNodes(hasTestTag("loaded-profile")).fetchSemanticsNodes().isNotEmpty() }
        assertEquals("p-thor", world.loadedProfile?.profile?.id)
        // Its own Play Store app is still on the list of what is left.
        assertEquals(setOf(storeAppId("com.example.own")), compose.activity.model.storePending)
    }

    @Test
    fun stopUsingItForgetsIt() {
        compose.waitUntil(15_000) { compose.onAllNodes(hasTestTag("profile-drop")).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("profile-drop").performClick()
        compose.waitUntil(5_000) { world.loadedProfile == null }
        assertNull(world.loadedProfile)
    }

    private companion object {
        val UI = Json.parseToJsonElement(
            """{
                "apps": ["obtainium", "fdroid"],
                "storeApps": [{"package": "com.example.own", "name": "My own app"}]
            }""",
        ) as JsonObject
    }
}
