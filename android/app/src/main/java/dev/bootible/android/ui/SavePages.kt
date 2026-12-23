package dev.bootible.android.ui

import android.os.Build
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.selection.selectable
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.bootible.android.core.SettingOption
import dev.bootible.android.core.SettingsScreen

/**
 * The pages for what Android lets no installed app change, and the page that
 * keeps the choices in the account. The settings are chosen here so a profile
 * saved from the handheld carries them; the bootible app on a PC sets them, or
 * the person does, in the device's own settings that these pages open.
 */

/** Said at the top of the two settings pages. */
const val SET_FROM_PC =
    "Android lets no app change these for you. They are kept in your saved profile: the bootible app on a PC " +
        "sets them over the USB cable, or you can open the setting from here and change it yourself."

/** Said after what the dual-screen setting does: this device sets it itself. */
const val DUAL_SCREEN_HERE = "This device sets it when you press Update settings after a run."

/** Where the child-process limit is in Developer options, by Android version (14 gave it its own switch). */
fun childProcessHint(sdk: Int): String =
    if (sdk >= 34) {
        "In Developer options, turn on Disable child process restrictions."
    } else {
        "In Developer options, open Feature flags and turn off settings_enable_monitor_phantom_procs."
    }

const val DEVELOPER_OPTIONS_OFF =
    "If Developer options is off, turn it on first: in Settings, open About and tap Build number seven times."

/** "A", "A and B", "A, B and C". */
private fun listed(names: List<String>): String = when (names.size) {
    0 -> ""
    1 -> names[0]
    else -> names.dropLast(1).joinToString(", ") + " and " + names.last()
}

@Composable
private fun PcNote() {
    Text(
        SET_FROM_PC,
        color = LocalTokens.current.dim,
        fontSize = 13.sp,
        modifier = Modifier.padding(top = 4.dp).testTag("set-from-pc"),
    )
}

/** Why the device's own settings didn't open, said where the button is. */
@Composable
private fun SettingsProblem(model: SetupModel) {
    val problem = model.settingsProblem ?: return
    Text(
        problem,
        color = LocalTokens.current.warning,
        fontSize = 13.sp,
        modifier = Modifier
            .padding(top = 4.dp)
            .semantics { liveRegion = LiveRegionMode.Polite }
            .testTag("settings-problem"),
    )
}

/** A button that opens one of the device's own settings screens, with what to do there. */
@Composable
private fun OpenSettings(model: SetupModel, screen: SettingsScreen, button: String, tag: String, what: String) {
    Row(
        Modifier.fillMaxWidth().padding(start = 8.dp, top = 4.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            what,
            color = LocalTokens.current.dim,
            fontSize = 13.sp,
            modifier = Modifier.weight(1f).testTag("$tag-help"),
        )
        SecondaryButton(button, tag) { model.openSettings(screen) }
    }
}

@Composable
private fun SectionLabel(text: String) {
    Text(
        text.uppercase(),
        color = LocalTokens.current.muted,
        fontFamily = Mono,
        fontSize = 12.sp,
        modifier = Modifier.padding(start = 8.dp, top = 12.dp, bottom = 2.dp).semantics { heading() },
    )
}

/** The dual-screen layouts and Android's child-process limit, as the PC app words them. */
@Composable
internal fun ColumnScope.OptionsStep(model: SetupModel, first: FocusRequester) {
    val options = model.options
    val needing = model.catalog.apps.filter { it.id in model.catalog.childProcessApps }.map { it.name }
    val neededBy = model.childProcessNeededBy
    SettingsProblem(model)
    LazyColumn(
        modifier = Modifier
            .weight(1f)
            .fillMaxWidth()
            .padding(top = 8.dp)
            .testTag("options-list"),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        item(key = "dual-title") { SectionLabel("Dual screen") }
        item(key = "dual") {
            SettingBox(
                "Set up dual-screen layouts",
                options.dualScreenPresets,
                "option-dual-screen",
                Modifier.focusRequester(first),
                desc = "${model.catalog.settings.dualScreenHelp} $DUAL_SCREEN_HERE",
            ) { model.change(options.copy(dualScreenPresets = !options.dualScreenPresets)) }
        }
        item(key = "android-title") { SectionLabel("Android") }
        // Only the setting below is the PC's: the layouts above are set on this device.
        item(key = "pc-note") { PcNote() }
        item(key = "child") {
            SettingBox(
                "Let games run many processes",
                options.liftChildProcessLimit || neededBy.isNotEmpty(),
                "option-child-process",
                Modifier,
                desc = "Turns off Android's child-process limit, which ends Steam, Proton and Wine sessions. " +
                    if (neededBy.isEmpty()) "${listed(needing)} needs this; picking it turns this on."
                    else "${listed(neededBy)} is ticked and needs this, so it is on.",
            ) { model.change(options.copy(liftChildProcessLimit = !options.liftChildProcessLimit)) }
        }
        item(key = "child-open") {
            OpenSettings(
                model,
                SettingsScreen.DeveloperOptions,
                "Open Developer options",
                "open-developer",
                "To do it yourself: ${childProcessHint(Build.VERSION.SDK_INT)} $DEVELOPER_OPTIONS_OFF",
            )
        }
    }
}

/** The controller, performance, fan and auto-rotate settings: one choice of each. */
@Composable
internal fun ColumnScope.DeviceStep(model: SetupModel, first: FocusRequester) {
    val t = LocalTokens.current
    val options = model.options
    val settings = model.catalog.settings
    PcNote()
    Text(
        "Only AYN and Retroid handhelds have the controller, performance and fan settings, and bootible sets the " +
            "performance and fan modes on AYN ones only; anywhere else the step is skipped.",
        color = t.dim,
        fontSize = 13.sp,
        modifier = Modifier.padding(top = 4.dp),
    )
    SettingsProblem(model)
    LazyColumn(
        modifier = Modifier
            .weight(1f)
            .fillMaxWidth()
            .padding(top = 8.dp)
            .testTag("device-list"),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        picker("controller", "Controller style", null, settings.controllerStyle, options.controllerStyle, first) {
            model.change(options.copy(controllerStyle = it))
        }
        picker(
            "performance",
            "Performance mode",
            "Higher modes let games run faster and use more battery. Changing the mode also changes the fan, unless you pick a fan mode here.",
            settings.performance,
            options.performance,
            null,
        ) { model.change(options.copy(performance = it)) }
        picker(
            "fan",
            "Fan mode",
            // The PC app skips this pair, as AYN's own settings do.
            "AYN doesn't allow the Quiet fan with High Performance, so the fan is left as it is."
                .takeIf { options.performance == "high" && options.fan == "quiet" },
            settings.fan,
            options.fan,
            null,
        ) { model.change(options.copy(fan = it)) }
        if (model.aynSettings) {
            item(key = "ayn-open") {
                OpenSettings(
                    model,
                    SettingsScreen.Ayn,
                    "Open AYN settings",
                    "open-ayn",
                    "To do it yourself: set the controller style, performance mode and fan mode in AYN's own settings.",
                )
            }
        }
        picker("rotate", "Auto-rotate screen", null, settings.autoRotate, options.autoRotate, null) {
            model.change(options.copy(autoRotate = it))
        }
        item(key = "rotate-open") {
            OpenSettings(
                model,
                SettingsScreen.AutoRotate,
                "Open auto-rotate settings",
                "open-rotate",
                "To do it yourself: turn auto-rotate on or off in Android's settings.",
            )
        }
    }
}

/** One setting: its name, then a row for each choice. `first`: the page's
 *  starting focus goes to this setting's first choice. */
private fun LazyListScope.picker(
    key: String,
    label: String,
    help: String?,
    choices: List<SettingOption>,
    picked: String,
    first: FocusRequester?,
    onPick: (String) -> Unit,
) {
    item(key = "set:$key") {
        Column {
            SectionLabel(label)
            help?.let {
                Text(
                    it,
                    color = LocalTokens.current.dim,
                    fontSize = 13.sp,
                    modifier = Modifier.padding(start = 8.dp).testTag("set-$key-help"),
                )
            }
        }
    }
    choices.forEachIndexed { index, choice ->
        item(key = "set:$key:${choice.id}") {
            ChoiceRow(
                choice.label,
                choice.id == picked,
                "set-$key:${choice.id}",
                if (first != null && index == 0) Modifier.focusRequester(first) else Modifier,
            ) { onPick(choice.id) }
        }
    }
}

@Composable
private fun ChoiceRow(label: String, picked: Boolean, tag: String, modifier: Modifier, onPick: () -> Unit) {
    val t = LocalTokens.current
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .focusRing(RowShape)
            .onButtonA(onPick)
            .selectable(selected = picked, role = Role.RadioButton, onClick = onPick)
            .then(if (picked) Modifier.background(t.raised, RowShape) else Modifier)
            .padding(horizontal = 8.dp, vertical = 6.dp)
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RadioButton(
            selected = picked,
            onClick = null,
            colors = RadioButtonDefaults.colors(selectedColor = t.brand, unselectedColor = t.lineStrong),
        )
        Spacer(Modifier.width(12.dp))
        Text(label, color = t.ink, fontSize = 15.sp)
    }
}

/** What a save keeps, in one line. */
private fun saveSummary(model: SetupModel): String {
    val apps = model.selected.size
    val links = model.links.size
    val projects = when (links) {
        0 -> ""
        1 -> ", 1 project of your own"
        else -> ", $links projects of your own"
    }
    return "Keeps ${if (apps == 1) "1 app" else "$apps apps"}$projects and your settings in your bootible account."
}

/** Keeping the choices in the account: over the loaded profile, or as a new one
 *  under a name picked from a short list, so nothing is typed. */
@Composable
internal fun ColumnScope.SaveStep(model: SetupModel, first: FocusRequester) {
    val t = LocalTokens.current
    if (!model.signedIn) {
        Text(
            "Sign in to keep what you chose in your bootible account. It is then there for this device after a reset, and in the bootible app on a PC.",
            color = t.ink,
            fontSize = 15.sp,
            modifier = Modifier.padding(top = 4.dp).testTag("save-signed-out"),
        )
        Row(Modifier.padding(top = 12.dp)) {
            SecondaryButton("Sign in", "save-sign-in", Modifier.focusRequester(first)) { model.startSignIn() }
        }
        Spacer(Modifier.weight(1f))
        return
    }
    val busy = model.saveState is SaveState.Working
    val profile = model.savable
    Text(saveSummary(model), color = t.dim, fontSize = 13.sp, modifier = Modifier.padding(top = 4.dp).testTag("save-summary"))
    if (profile != null) {
        Row(
            Modifier.fillMaxWidth().padding(top = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            SecondaryButton("Save changes", "save-changes", Modifier.focusRequester(first), enabled = !busy) {
                model.saveChanges()
            }
            Text(
                "Puts your choices in ${profile.name}, in place of what it has now.",
                color = t.dim,
                fontSize = 13.sp,
                modifier = Modifier.weight(1f).testTag("save-changes-note"),
            )
        }
    }
    SectionLabel("Save as new")
    if (model.canSaveNew) {
        Text(
            "Pick a name for a new profile. Nothing is typed.",
            color = t.dim,
            fontSize = 13.sp,
            modifier = Modifier.padding(start = 8.dp),
        )
        model.newNames.forEachIndexed { index, name ->
            Row(Modifier.padding(top = 8.dp)) {
                SecondaryButton(
                    name,
                    "save-new:$index",
                    if (profile == null && index == 0) Modifier.focusRequester(first) else Modifier,
                    enabled = !busy,
                ) { model.saveAsNew(name) }
            }
        }
    } else {
        Text(
            "bootible doesn't know this device, so it can't keep a new profile for it. Load a saved profile made for an Android handheld, then save your changes to that.",
            color = t.warning,
            fontSize = 13.sp,
            modifier = Modifier.padding(start = 8.dp).testTag("save-new-unknown"),
        )
    }
    SaveNote(model)
    Spacer(Modifier.weight(1f))
}

/** How the last save went, read out as it changes. */
@Composable
private fun SaveNote(model: SetupModel) {
    val t = LocalTokens.current
    val state = model.saveState
    val (words, colour) = when (state) {
        SaveState.Idle -> return
        is SaveState.Working -> state.text to t.dim
        is SaveState.Kept -> "Saved as ${state.name}." to t.ink
        SaveState.Conflict ->
            "This profile was changed on another device, so nothing was replaced. Load the newer one, or pick a name above to save yours as new." to t.warning
        is SaveState.Problem -> state.text to t.warning
    }
    Row(
        Modifier
            .fillMaxWidth()
            .padding(top = 12.dp)
            .semantics { liveRegion = LiveRegionMode.Polite },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(words, color = colour, fontSize = 15.sp, modifier = Modifier.weight(1f).testTag("save-note"))
        if (state == SaveState.Conflict) {
            SecondaryButton("Load the newer one", "save-load-newer") { model.loadNewer() }
        }
    }
}
