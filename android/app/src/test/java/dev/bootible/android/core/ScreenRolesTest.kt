package dev.bootible.android.core

import org.junit.Assert.assertEquals
import org.junit.Test

class ScreenRolesTest {
    private val top = DisplayFact(0, 1920, 1080, presentation = false)
    private val bottom = DisplayFact(2, 1240, 1080, presentation = true)

    @Test
    fun oneScreenKeepsEverything() {
        assertEquals(ScreenRoles(controls = 0, companion = null), decideScreenRoles(listOf(top), 0))
    }

    @Test
    fun theSecondScreenGetsTheCompanion() {
        assertEquals(ScreenRoles(controls = 0, companion = 2), decideScreenRoles(listOf(top, bottom), 0))
    }

    @Test
    fun aScreenThatCannotShowAPresentationGetsNothing() {
        val notPresentation = bottom.copy(presentation = false)
        assertEquals(ScreenRoles(0, null), decideScreenRoles(listOf(top, notPresentation), 0))
    }

    @Test
    fun aScreenThatIsOffGetsNothing() {
        assertEquals(ScreenRoles(0, null), decideScreenRoles(listOf(top, bottom.copy(on = false)), 0))
    }

    @Test
    fun openedOnTheBottomScreenTheControlsStayThere() {
        // The top screen is the default display, which can't show a Presentation.
        assertEquals(ScreenRoles(controls = 2, companion = null), decideScreenRoles(listOf(top, bottom), 2))
    }

    @Test
    fun theLargestOtherScreenWinsThenTheLowestId() {
        val small = DisplayFact(3, 800, 600, presentation = true)
        val sameAsBottom = DisplayFact(5, 1240, 1080, presentation = true)
        assertEquals(2, decideScreenRoles(listOf(top, small, sameAsBottom, bottom), 0).companion)
    }

    @Test
    fun aDisplayWithNoSizeIsIgnored() {
        assertEquals(null, decideScreenRoles(listOf(top, DisplayFact(4, 0, 0, presentation = true)), 0).companion)
    }

    @Test
    fun theCompanionShowsTheChoiceThenTheProgress() {
        assertEquals(CompanionView.ChoiceSummary, companionViewFor(Phase.Choosing))
        assertEquals(CompanionView.Progress, companionViewFor(Phase.Running))
        assertEquals(CompanionView.Progress, companionViewFor(Phase.Done))
    }

    @Test
    fun theCompanionFollowsThePageOnlyWhileChoosing() {
        assertEquals(CompanionView.ChoiceSummary, companionViewFor(Phase.Choosing, Page.Apps))
        assertEquals(CompanionView.SignIn, companionViewFor(Phase.Choosing, Page.SignIn))
        assertEquals(CompanionView.Profile, companionViewFor(Phase.Choosing, Page.Profiles))
        for (page in Page.entries) {
            assertEquals(CompanionView.Progress, companionViewFor(Phase.Running, page))
            assertEquals(CompanionView.Progress, companionViewFor(Phase.Done, page))
        }
    }
}
