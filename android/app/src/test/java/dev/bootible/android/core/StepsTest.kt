package dev.bootible.android.core

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The pages of choosing, from the catalog the app ships. */
class StepsTest {
    private val catalog = parseCatalog(File("src/main/assets/catalog.json").readText())

    @Test
    fun oneScreenStartsWithTheAccountAndEndsWithProjectsAndPictures() {
        val steps = setupSteps(catalog, twoScreens = false)
        assertEquals(Step.Account, steps.first())
        assertEquals(listOf(Step.Links, Step.Personalize), steps.takeLast(2))
        assertEquals(catalog.groups.size + 3, steps.size)
    }

    @Test
    fun everyGroupOfAppsHasOnePageAndTheEmulatorsComeAfterTheRest() {
        val groups = setupSteps(catalog, twoScreens = false).filterIsInstance<Step.Group>().map { it.group.id }
        assertEquals(
            listOf(
                "utilities",
                "browsers",
                "comms",
                "media",
                "ai",
                "frontends",
                "launchers",
                "streaming",
                "network",
                "passwords",
                "emulators",
            ),
            groups,
        )
        assertEquals(catalog.groups.map { it.id }.toSet(), groups.toSet())
    }

    @Test
    fun aPageIsHeadedByItsGroupsOwnName() {
        val passwords = setupSteps(catalog, twoScreens = false)
            .filterIsInstance<Step.Group>()
            .first { it.group.id == "passwords" }
        assertEquals("Password managers & 2FA", passwords.title)
        assertEquals("group:passwords", passwords.key)
    }

    @Test
    fun twoScreensLeaveTheAccountToTheSecondOne() {
        val one = setupSteps(catalog, twoScreens = false)
        val two = setupSteps(catalog, twoScreens = true)
        assertFalse(Step.Account in two)
        assertEquals(one - Step.Account, two)
    }

    @Test
    fun everyPageIsKnownByItsOwnKey() {
        val keys = setupSteps(catalog, twoScreens = false).map { it.key }
        assertEquals(keys.size, keys.toSet().size)
        assertTrue("account" in keys && "links" in keys && "personalize" in keys)
    }

    @Test
    fun theSamePageStaysUpWhenASecondScreenComesOrGoes() {
        val one = setupSteps(catalog, twoScreens = false)
        val two = setupSteps(catalog, twoScreens = true)
        assertEquals("group:media", stepAfter(two, "group:media").key)
        assertEquals("links", stepAfter(one, "links").key)
        // The account's page goes to the second screen: the first page of apps is up.
        assertEquals(two.first(), stepAfter(two, "account"))
        assertEquals("group:utilities", stepAfter(two, "account").key)
    }
}
