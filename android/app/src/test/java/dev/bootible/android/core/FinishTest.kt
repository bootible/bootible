package dev.bootible.android.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** What a finished run leaves to the person, and in what order. */
class FinishTest {
    private fun steps(obtainium: Boolean? = null, settings: Boolean? = null, store: Boolean? = null) = listOfNotNull(
        obtainium?.let { FinishState(FinishStep.Obtainium, it) },
        settings?.let { FinishState(FinishStep.Settings, it) },
        store?.let { FinishState(FinishStep.PlayStore, it) },
    )

    @Test
    fun theTitleSaysHowManyStepsAreLeft() {
        assertEquals("3 steps left", finishTitle(steps(obtainium = false, settings = false, store = false)))
        assertEquals("2 steps left", finishTitle(steps(obtainium = true, settings = false, store = false)))
    }

    @Test
    fun theOneStepLeftIsNamed() {
        assertEquals("Finish in Obtainium", finishTitle(steps(obtainium = false)))
        assertEquals("Update your settings", finishTitle(steps(obtainium = true, settings = false, store = true)))
        assertEquals("Finish in the Play Store", finishTitle(steps(store = false)))
        assertEquals("Finish in the Play Store", finishTitle(steps(obtainium = true, settings = true, store = false)))
    }

    @Test
    fun nothingLeftIsFinished() {
        assertEquals("Finished", finishTitle(emptyList()))
        assertEquals("Finished", finishTitle(steps(obtainium = true, settings = true, store = true)))
    }

    @Test
    fun theNextStepIsTheFirstNotDone() {
        assertEquals(FinishStep.Obtainium, nextFinishStep(steps(obtainium = false, settings = false, store = false)))
        assertEquals(FinishStep.Settings, nextFinishStep(steps(obtainium = true, settings = false, store = false)))
        assertEquals(FinishStep.PlayStore, nextFinishStep(steps(obtainium = true, store = false)))
        assertNull(nextFinishStep(steps(obtainium = true, store = true)))
    }

    @Test
    fun onlyObtainiumAndTheSettingsHaveAButtonOfTheirOwn() {
        assertTrue(nextStepHasButton(steps(obtainium = false, store = false)))
        assertTrue(nextStepHasButton(steps(obtainium = true, settings = false, store = false)))
        assertFalse(nextStepHasButton(steps(obtainium = true, settings = true, store = false)))
        assertFalse(nextStepHasButton(emptyList()))
    }

    @Test
    fun eachStepSaysItsStateInAWord() {
        val all = steps(obtainium = true, settings = false, store = false)
        assertEquals("Done", finishWord(all, FinishStep.Obtainium))
        assertEquals("Do this next", finishWord(all, FinishStep.Settings))
        assertEquals("To do", finishWord(all, FinishStep.PlayStore))
    }

    @Test
    fun obtainiumIsDoneWhenItsAppsAreInstalled() {
        assertFalse(obtainiumStepDone(leftForIt = 25, installed = 0, opened = true))
        assertFalse(obtainiumStepDone(leftForIt = 25, installed = 24, opened = true))
        assertTrue(obtainiumStepDone(leftForIt = 25, installed = 25, opened = false))
    }

    @Test
    fun theNoteSaysWhyTheListIsLongerThanWhatIsLeftToInstall() {
        val note = obtainiumNote(listed = 26, toInstall = 25)
        assertTrue(note.startsWith("Give Obtainium its list of 26 apps: the 25 left for it to install, and 1 more for it to keep up to date."))
        assertTrue(note.endsWith("Obtainium installs them and keeps them up to date."))
    }

    @Test
    fun theNoteGivesOneNumberWhenThereIsOnlyOne() {
        assertTrue(obtainiumNote(listed = 3, toInstall = 3).startsWith("Give Obtainium its list of 3 apps. Tap Continue there"))
        assertTrue(obtainiumNote(listed = 2, toInstall = 0).startsWith("Give Obtainium its list of 2 apps. Tap Continue there"))
    }

    @Test
    fun withOnlyTheirOwnProjectsObtainiumIsDoneOnceGivenTheList() {
        assertFalse(obtainiumStepDone(leftForIt = 0, installed = 0, opened = false))
        assertTrue(obtainiumStepDone(leftForIt = 0, installed = 0, opened = true))
    }
}
