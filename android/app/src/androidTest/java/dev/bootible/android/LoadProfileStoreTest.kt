package dev.bootible.android

import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import dev.bootible.android.core.AccountToken
import dev.bootible.android.core.Fetched
import dev.bootible.android.core.ProfileSummary
import dev.bootible.android.core.SavedProfile
import dev.bootible.android.core.storeAppId
import dev.bootible.android.ui.MainActivity
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith

/** Loading a profile on a device where an earlier run left Play Store apps. */
@RunWith(AndroidJUnit4::class)
class LoadProfileStoreTest {
    private val world = FakeWorld().apply {
        kept = AccountToken("tok-kept", "u@example.com")
        profileList = Fetched.Ok(listOf(ProfileSummary("p-thor", "Thor main", 3, 300)))
        savedProfiles = mapOf("p-thor" to Fetched.Ok(SavedProfile("p-thor", "Thor main", "ayn-thor", 3, UI)))
        // The profile's own app is known only once the profile is loaded.
        pending = setOf(storeAppId("com.example.own"))
    }
    private val compose = createAndroidComposeRule<MainActivity>()

    @get:Rule
    val rules: RuleChain = RuleChain.outerRule(FakeWorldRule(world)).around(compose)

    private fun waitFor(tag: String) {
        compose.waitUntil(15_000) { compose.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty() }
    }

    @Test
    fun theProfilesOwnAppIsLeftForThePlayStoreAsSoonAsItIsLoaded() {
        assertEquals(emptySet<String>(), compose.activity.model.storePending)
        compose.onNodeWithTag("saved-profiles").performClick()
        waitFor("profile:p-thor")
        compose.onNodeWithTag("profile:p-thor").performClick()
        waitFor("loaded-profile")
        assertEquals(setOf(storeAppId("com.example.own")), compose.activity.model.storePending)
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
