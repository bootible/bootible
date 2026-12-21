package dev.bootible.android.core

/**
 * Which screen shows what. The screen bootible was opened on keeps the controls;
 * a second screen that can show a Presentation gets the companion view (the
 * install list and progress, or a summary of the choice). With one screen,
 * everything stays on it. Decided here from plain display facts so it is tested
 * without a device.
 */

/** What DisplayManager says about one display. */
data class DisplayFact(
    val id: Int,
    val width: Int,
    val height: Int,
    /** In DisplayManager.DISPLAY_CATEGORY_PRESENTATION: a Presentation can go on it. */
    val presentation: Boolean,
    /** Switched on (Display.STATE_ON or unknown). */
    val on: Boolean = true,
)

data class ScreenRoles(
    /** Where the controls are: the display the activity is on. */
    val controls: Int,
    /** Where the companion view goes, or null for one screen. */
    val companion: Int?,
)

/** The roles for these displays, with the activity on `activityDisplay`. The
 *  companion takes the largest other display that can show a Presentation and
 *  is switched on; on a tie, the lowest id, so the choice is stable. */
fun decideScreenRoles(displays: List<DisplayFact>, activityDisplay: Int): ScreenRoles {
    val companion = displays
        .filter { it.id != activityDisplay && it.presentation && it.on && it.width > 0 && it.height > 0 }
        .sortedWith(compareByDescending<DisplayFact> { it.width.toLong() * it.height }.thenBy { it.id })
        .firstOrNull()
    return ScreenRoles(controls = activityDisplay, companion = companion?.id)
}

/** What is up while choosing: the app list, the sign-in, or the saved profiles. */
enum class Page { Apps, SignIn, Profiles }

/** What the companion screen shows for the current phase. */
enum class CompanionView { ChoiceSummary, SignIn, Profile, Progress }

/** `page` only counts while choosing: a run and its results have the screens to themselves. */
fun companionViewFor(phase: Phase, page: Page = Page.Apps): CompanionView = when {
    phase != Phase.Choosing -> CompanionView.Progress
    page == Page.SignIn -> CompanionView.SignIn
    page == Page.Profiles -> CompanionView.Profile
    else -> CompanionView.ChoiceSummary
}

/** Where the app is: choosing apps, installing them, or finished. */
enum class Phase { Choosing, Running, Done }
