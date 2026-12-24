package dev.bootible.android.core

/**
 * What a finished run leaves to the person, in the order to do it. Android lets
 * bootible do none of these by itself: Obtainium takes its list and installs
 * from it, the settings wait on what Obtainium installs, and the Play Store's
 * apps are each installed from their own page.
 */
enum class FinishStep(val title: String) {
    Obtainium("Obtainium"),
    Settings("Settings"),
    PlayStore("Play Store"),
}

/** One of a run's steps: `done` when nothing of it is left. */
data class FinishState(val step: FinishStep, val done: Boolean)

/** The step to do now: the first that is not done. Null when none is left. */
fun nextFinishStep(steps: List<FinishState>): FinishStep? = steps.firstOrNull { !it.done }?.step

/** The step to do now has a button of its own (Obtainium's list, the settings).
 *  That button is the screen's main one until the step is done. */
fun nextStepHasButton(steps: List<FinishState>): Boolean =
    nextFinishStep(steps).let { it == FinishStep.Obtainium || it == FinishStep.Settings }

/** What the screen is called once a run is over: how many steps are left, the
 *  one that is left by name, then the result. */
fun finishTitle(steps: List<FinishState>): String {
    val left = steps.filterNot { it.done }.map { it.step }
    return when (left.size) {
        0 -> "Finished"
        1 -> when (left.single()) {
            FinishStep.Obtainium -> "Finish in Obtainium"
            FinishStep.Settings -> "Update your settings"
            FinishStep.PlayStore -> "Finish in the Play Store"
        }
        else -> "${left.size} steps left"
    }
}

/** The word beside a step, so its state never rests on colour or position. */
fun finishWord(steps: List<FinishState>, step: FinishStep): String = when {
    steps.firstOrNull { it.step == step }?.done == true -> "Done"
    nextFinishStep(steps) == step -> "Do this next"
    else -> "To do"
}

/** Obtainium's step is done: every app left for it is installed, or, with only
 *  the person's own projects to hand over, the list has been given. */
fun obtainiumStepDone(leftForIt: Int, installed: Int, opened: Boolean): Boolean =
    if (leftForIt == 0) opened else installed >= leftForIt

/** What to do with Obtainium's list. `listed`: the apps in it. `toInstall`: the
 *  ones left for Obtainium to install, which is fewer when the list also has
 *  apps that are already on the device (Obtainium itself is one). */
fun obtainiumNote(listed: Int, toInstall: Int): String {
    val more = listed - toInstall
    val list = if (toInstall in 1 until listed) {
        "Give Obtainium its list of $listed apps: the $toInstall left for it to install, and $more more for it to keep up to date."
    } else {
        "Give Obtainium its list of $listed apps."
    }
    return "$list Tap Continue there, then install each one from its list: Obtainium installs them and keeps them up to date."
}
