package dev.bootible.android.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.bootible.android.core.ApkChoice
import dev.bootible.android.core.AppStatus
import dev.bootible.android.core.AzaharLayout
import dev.bootible.android.core.Backgrounds
import dev.bootible.android.core.BackgroundsFix
import dev.bootible.android.core.CatalogApp
import dev.bootible.android.core.CatalogGroup
import dev.bootible.android.core.FinishStep
import dev.bootible.android.core.Page
import dev.bootible.android.core.Phase
import dev.bootible.android.core.SelfUpdate
import dev.bootible.android.core.Source
import dev.bootible.android.core.Step
import dev.bootible.android.core.finishTitle
import dev.bootible.android.core.finishWord
import dev.bootible.android.core.nextFinishStep
import dev.bootible.android.core.obtainiumNote
import dev.bootible.android.core.nextStepHasButton
import dev.bootible.android.core.runLine

/** How many frames a page keeps asking for its starting focus: about two seconds. */
private const val STARTING_FOCUS_FRAMES = 120

val RowShape = RoundedCornerShape(8.dp)
val PanelShape = RoundedCornerShape(12.dp)

/** The screen with the pages: choosing, a page at a time, then the progress of
 *  a run. `companion`: a second screen is up. While choosing it holds the account
 *  and its saved profiles; in a run it shows the full list, so this one keeps to
 *  the controls. */
@Composable
fun MainScreen(model: SetupModel, companion: Boolean, onAllowInstalls: () -> Unit, onChooseApk: (appId: String) -> Unit) {
    val t = LocalTokens.current
    BackHandler(enabled = model.phase == Phase.Done) { model.backToChoosing() }
    // While installing, B does nothing: Stop is a button, so it can't happen by accident.
    BackHandler(enabled = model.phase == Phase.Running) {}
    Column(
        Modifier
            .fillMaxSize()
            .background(t.bg)
            .safeDrawingPadding()
            .padding(horizontal = 24.dp, vertical = 16.dp),
    ) {
        when (model.phase) {
            // With a second screen the account is over there, so the pages stay up here.
            Phase.Choosing -> when (if (companion) Page.Apps else model.page) {
                Page.SignIn -> SignInScreen(model)
                Page.Profiles -> ProfilesScreen(model)
                Page.Apps -> ChooseScreen(model, companion, onAllowInstalls, onChooseApk)
            }
            Phase.Running -> ProgressScreen(model, compact = companion)
            Phase.Done ->
                if (model.storeApps.isEmpty()) ProgressScreen(model, compact = companion)
                else StoreScreen(model, compact = companion)
        }
    }
}

@Composable
private fun Header(model: SetupModel) {
    val t = LocalTokens.current
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text("bootible", color = t.ink, fontSize = 22.sp, fontWeight = FontWeight.ExtraBold)
        Spacer(Modifier.width(16.dp))
        Text("THIS DEVICE", color = t.muted, fontFamily = Mono, fontSize = 12.sp)
        Spacer(Modifier.width(8.dp))
        val device = model.device
        Text(
            device?.name ?: "${model.facts.manufacturer} ${model.facts.model}".trim(),
            color = t.ink,
            fontSize = 15.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.testTag("device-name"),
        )
    }
    if (model.device == null) {
        Text(
            "Not a device bootible knows. Installing apps still works.",
            color = t.dim,
            fontSize = 13.sp,
            modifier = Modifier.testTag("device-unknown"),
        )
    }
    if (model.isAyn) {
        Text(
            "Performance and fan modes are set from the bootible app on a PC, over the cable.",
            color = t.dim,
            fontSize = 13.sp,
            modifier = Modifier.testTag("ayn-modes-note"),
        )
    }
}

/** bootible's own update, under the header: "Install update" once it is
 *  downloaded, read out politely. Only on the choosing screen, so it is never
 *  offered while apps are installing. */
@Composable
private fun SelfUpdateBar(model: SetupModel) {
    val t = LocalTokens.current
    val update = model.selfUpdate
    val text = when (update) {
        is SelfUpdate.Ready -> "bootible ${update.version} is ready. Install it, then confirm when Android asks."
        is SelfUpdate.Blocked -> update.reason
        SelfUpdate.None -> return
    }
    Row(
        Modifier
            .fillMaxWidth()
            .padding(top = 8.dp)
            .semantics { liveRegion = LiveRegionMode.Polite }
            .testTag("self-update"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f)) {
            Text(text, color = t.dim, fontSize = 13.sp)
            model.selfUpdateNote?.let { Text(it, color = t.warning, fontSize = 13.sp, modifier = Modifier.testTag("self-update-note")) }
        }
        if (update is SelfUpdate.Ready) {
            SecondaryButton("Install update", "install-update") { model.installSelfUpdate() }
        }
    }
}

/**
 * Choosing, a page at a time: the account and its saved profiles, each group of
 * apps, the settings, the person's own projects, the pictures, and saving. Back and Next turn the
 * page, as do the shoulder buttons from wherever the focus is; Install is on
 * every page. `companion`: the second screen holds the account, so there is no
 * page for it here.
 */
@Composable
private fun ColumnScope.ChooseScreen(
    model: SetupModel,
    companion: Boolean,
    onAllowInstalls: () -> Unit,
    onChooseApk: (appId: String) -> Unit,
) {
    val t = LocalTokens.current
    val step = model.step
    val first = remember { FocusRequester() }
    // The page whose content has the focus. Kept by page, so focus that was on
    // the page before this one is never taken for this one's.
    var focusedPage by remember { mutableStateOf<String?>(null) }
    // B goes back a page. On the first page it leaves bootible, as Back always has.
    BackHandler(enabled = model.hasPreviousStep) { model.previousStep() }
    Header(model)
    SelfUpdateBar(model)
    StoreReminder(model)
    // The account's own page says these, and so does a second screen that holds it.
    if (!companion && step != Step.Account) AccountLines(model)
    StepHeading(model, step)
    Column(
        Modifier
            .weight(1f)
            .fillMaxWidth()
            .onFocusChanged { focusedPage = if (it.hasFocus) step.key else null },
    ) {
        // Each page starts at its own top.
        key(step.key) {
            when (step) {
                Step.Account -> AccountStep(model)
                is Step.Group -> GroupStep(model, step.group, first, onChooseApk)
                Step.Options -> OptionsStep(model, first)
                Step.Device -> DeviceStep(model, first)
                Step.Links -> LinksStep(model, first)
                Step.Personalise -> PersonaliseStep(model, first)
                Step.Save -> SaveStep(model, first)
            }
        }
    }
    // Touch mode gives nothing focus. The first press on the controller leaves
    // touch mode: then the page's first control takes focus, unless something on
    // the page already has it. The same on each turn of the page, so the
    // controller is in the new page and not left on Back or Next. The rows are
    // laid out a frame after the screen, and Android gives the focus to the
    // first button on it when the window takes focus, so this asks again each
    // frame until the page has it.
    val inputMode = LocalInputModeManager.current.inputMode
    LaunchedEffect(inputMode, step.key) {
        if (inputMode != InputMode.Keyboard) return@LaunchedEffect
        var frames = 0
        while (focusedPage != step.key && frames < STARTING_FOCUS_FRAMES) {
            runCatching { first.requestFocus() }
            withFrameNanos { }
            frames++
        }
    }
    val n = model.chosenApps.size
    if (model.needsInstallPermission) {
        Text(
            "Android needs your OK before bootible can install apps. Allow installs opens the setting: turn it on, then come back.",
            color = t.dim,
            fontSize = 13.sp,
            modifier = Modifier.padding(top = 8.dp),
        )
    }
    if (inputMode == InputMode.Keyboard) {
        Text(
            "L1 and R1 turn the page. B goes back a page.",
            color = t.muted,
            fontSize = 12.sp,
            modifier = Modifier.padding(top = 8.dp).testTag("pad-hint"),
        )
    }
    Row(
        Modifier.fillMaxWidth().padding(top = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        SecondaryButton("Back", "step-back", enabled = model.hasPreviousStep) { model.previousStep() }
        SecondaryButton("Next", "step-next", enabled = model.hasNextStep) { model.nextStep() }
        Spacer(Modifier.weight(1f))
        Text("$n chosen", color = t.dim, fontFamily = Mono, fontSize = 13.sp, modifier = Modifier.testTag("chosen-count"))
        if (model.needsInstallPermission) {
            PrimaryButton("Allow installs", "allow-installs", onClick = onAllowInstalls)
        } else {
            PrimaryButton(
                if (n == 1) "Install 1 app" else "Install $n apps",
                "install",
                enabled = n > 0,
            ) { model.start() }
        }
    }
}

/** Which page this is, and on a page of apps how many of its own are ticked,
 *  with the two buttons that tick or untick that page. */
@Composable
private fun StepHeading(model: SetupModel, step: Step) {
    val t = LocalTokens.current
    Row(
        Modifier.fillMaxWidth().padding(top = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f)) {
            Text(
                "PAGE ${model.stepNumber} OF ${model.steps.size}",
                color = t.muted,
                fontFamily = Mono,
                fontSize = 12.sp,
                modifier = Modifier.testTag("step-count"),
            )
            Text(
                step.title,
                color = t.ink,
                fontSize = 22.sp,
                fontWeight = FontWeight.ExtraBold,
                modifier = Modifier
                    .semantics {
                        heading()
                        liveRegion = LiveRegionMode.Polite
                    }
                    .testTag("step-title"),
            )
            if (step is Step.Group) {
                Text(
                    "${model.chosenIn(step.group)} of ${step.group.apps.size} on this page",
                    color = t.dim,
                    fontFamily = Mono,
                    fontSize = 13.sp,
                    modifier = Modifier.testTag("page-count"),
                )
            }
        }
        if (step is Step.Group) {
            SecondaryButton("Recommended", "choose-recommended") { model.chooseRecommended(step.group) }
            SecondaryButton("Clear", "choose-none") { model.chooseNone(step.group) }
        }
    }
}

/** On a page that is not the account's, with one screen: the profile in use and
 *  anything the account has to say. */
@Composable
private fun AccountLines(model: SetupModel) {
    val t = LocalTokens.current
    model.loaded?.let {
        Text("Using ${it.name}", color = t.dim, fontSize = 13.sp, modifier = Modifier.padding(top = 8.dp).testTag("using-profile"))
    }
    model.accountNote?.let {
        Text(
            it,
            color = t.warning,
            fontSize = 13.sp,
            modifier = Modifier
                .padding(top = 8.dp)
                .semantics { liveRegion = LiveRegionMode.Polite }
                .testTag("account-note"),
        )
    }
}

/** The account's page, with one screen: sign in, or who is signed in and the
 *  way to the saved profiles. */
@Composable
private fun AccountStep(model: SetupModel) {
    val t = LocalTokens.current
    AccountBar(model)
    Text(
        "A saved profile ticks its apps on the pages that follow. Without one, press Next and choose your apps.",
        color = t.dim,
        fontSize = 13.sp,
        modifier = Modifier.padding(top = 12.dp),
    )
}

/** One group of apps. */
@Composable
private fun ColumnScope.GroupStep(
    model: SetupModel,
    group: CatalogGroup,
    first: FocusRequester,
    onChooseApk: (appId: String) -> Unit,
) {
    val t = LocalTokens.current
    val layout = group.rows()
    val firstId = (layout.rows + layout.brought).firstOrNull()?.id
    for (note in group.notes) Text(note, color = t.dim, fontSize = 12.sp, modifier = Modifier.padding(top = 4.dp))
    LazyColumn(
        modifier = Modifier
            .weight(1f)
            .fillMaxWidth()
            .padding(top = 8.dp)
            .testTag("app-list"),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        appRows(model, layout.rows, firstId, first, onChooseApk)
        if (layout.brought.isNotEmpty()) {
            item(key = "brought:${group.id}") {
                Text(
                    "YOU BRING THE APK",
                    color = t.muted,
                    fontFamily = Mono,
                    fontSize = 11.sp,
                    modifier = Modifier
                        .padding(start = 8.dp, top = 8.dp, bottom = 2.dp)
                        .testTag("brought:${group.id}"),
                )
            }
            appRows(model, layout.brought, firstId, first, onChooseApk)
        }
    }
}

/** The person's own projects for Obtainium. An address is pasted, never typed. */
@Composable
private fun ColumnScope.LinksStep(model: SetupModel, first: FocusRequester) {
    val t = LocalTokens.current
    Text(
        "Obtainium can install and follow any app that releases on GitHub or GitLab. " +
            "Copy the project's address in your browser, then press Paste a link. Nothing is typed.",
        color = t.dim,
        fontSize = 13.sp,
        modifier = Modifier.padding(top = 4.dp),
    )
    if (!model.obtainiumChosen) {
        Text(
            "Obtainium does this, and it isn't ticked." +
                (model.obtainiumPage?.let { " Tick it on the $it page." } ?: ""),
            color = t.warning,
            fontSize = 13.sp,
            modifier = Modifier.padding(top = 8.dp).testTag("links-need-obtainium"),
        )
    }
    Row(Modifier.padding(top = 12.dp)) {
        SecondaryButton("Paste a link", "link-paste", Modifier.focusRequester(first)) { model.pasteLink() }
    }
    model.linkNote?.let {
        Text(
            it,
            color = t.warning,
            fontSize = 13.sp,
            modifier = Modifier
                .padding(top = 8.dp)
                .semantics { liveRegion = LiveRegionMode.Polite }
                .testTag("link-note"),
        )
    }
    LazyColumn(
        modifier = Modifier
            .weight(1f)
            .fillMaxWidth()
            .padding(top = 12.dp)
            .testTag("link-list"),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        items(model.links, key = { "link:${it.url}" }) { link ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 56.dp)
                    .border(1.dp, t.line, PanelShape)
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Column(Modifier.weight(1f)) {
                    Text("${link.author}/${link.name}", color = t.ink, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                    Text(link.url, color = t.dim, fontSize = 13.sp)
                }
                SecondaryButton("Remove", "link-remove:${link.author}/${link.name}") { model.removeLink(link.url) }
            }
        }
        if (model.links.isEmpty()) {
            item(key = "links-empty") {
                Text("No projects of your own yet.", color = t.dim, fontSize = 15.sp, modifier = Modifier.testTag("links-empty"))
            }
        }
    }
}

/** A picture's file name, from where it was on the PC it was chosen on. */
private fun pictureName(path: String): String = path.substringAfterLast('\\').substringAfterLast('/')

/** Cocoon's two backgrounds, from the pictures the loaded profile keeps in the
 *  account: what they are, the way to set them without a run, and how that went. */
@Composable
private fun ColumnScope.PersonaliseStep(model: SetupModel, first: FocusRequester) {
    val t = LocalTokens.current
    val profile = model.loaded
    val choices = profile?.choices
    Text(
        "Cocoon's top and bottom screen backgrounds, from the pictures your saved profile keeps in your account.",
        color = t.dim,
        fontSize = 13.sp,
        modifier = Modifier.padding(top = 4.dp),
    )
    when {
        profile == null || choices == null -> Text(
            "Load a saved profile to set its pictures here. Pictures are chosen in the bootible app on a PC.",
            color = t.ink,
            fontSize = 15.sp,
            modifier = Modifier.padding(top = 12.dp).testTag("personalise-none"),
        )
        choices.cocoonTop.isEmpty() && choices.cocoonBottom.isEmpty() -> Text(
            "${profile.name} has no pictures. Choose them in the bootible app on a PC, then save the profile.",
            color = t.ink,
            fontSize = 15.sp,
            modifier = Modifier.padding(top = 12.dp).testTag("personalise-none"),
        )
        else -> {
            for ((screen, path, tag) in listOf(
                Triple("Top screen", choices.cocoonTop, "personalise-top"),
                Triple("Bottom screen", choices.cocoonBottom, "personalise-bottom"),
            )) {
                Row(Modifier.padding(top = 12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(screen.uppercase(), color = t.muted, fontFamily = Mono, fontSize = 12.sp)
                    Text(
                        if (path.isEmpty()) "No picture" else pictureName(path),
                        color = t.ink,
                        fontSize = 15.sp,
                        modifier = Modifier.testTag(tag),
                    )
                }
            }
            if (model.pictures == null) {
                Text(
                    "This device can't set these: your account doesn't keep them. " +
                        "Open the profile in the bootible app on a PC and save it again, or set them from there.",
                    color = t.warning,
                    fontSize = 13.sp,
                    modifier = Modifier.padding(top = 12.dp).testTag("personalise-not-kept"),
                )
            } else {
                Row(
                    Modifier.fillMaxWidth().padding(top = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    SecondaryButton("Set backgrounds now", "backgrounds-now", Modifier.focusRequester(first)) {
                        model.setBackgroundsNow()
                    }
                    Text("They are also set when you press Install.", color = t.dim, fontSize = 13.sp, modifier = Modifier.weight(1f))
                }
            }
            BackgroundsPanel(model)
        }
    }
    Spacer(Modifier.weight(1f))
}

/** Set in under the app's row it belongs to. */
private val UnderRow = Modifier.padding(start = 40.dp)

/** A row for each app, and under a ticked one, set in, its own setting and a row
 *  for each app that adds to it. */
private fun LazyListScope.appRows(
    model: SetupModel,
    apps: List<CatalogApp>,
    firstId: String?,
    first: FocusRequester,
    onChooseApk: (appId: String) -> Unit,
) {
    for (app in apps) {
        item(key = "app:${app.id}") {
            AppRow(
                app = app,
                checked = app.id in model.selected,
                onToggle = { model.toggle(app.id) },
                modifier = if (app.id == firstId) Modifier.focusRequester(first) else Modifier,
            )
        }
        if (app.id !in model.selected) continue
        // An app sold by its maker: the person can hand bootible the APK they have.
        if (app.android.source is Source.Byo) {
            item(key = "choose-apk:${app.id}") {
                ChooseApkRow(app, model.apkChoices[app.id], model.accountApk(app), UnderRow) { onChooseApk(app.id) }
            }
        }
        // Obtainium's one setting sits under its row, as in the PC app.
        val obtainium = model.catalog.obtainium
        if (obtainium != null && app.id == obtainium.app) {
            item(key = "obtainium-seed") {
                SettingBox(obtainium.label, model.seedObtainium, "obtainium-seed", UnderRow) {
                    model.toggleObtainiumSeed()
                }
            }
        }
        for (child in model.catalog.under(app.id)) {
            item(key = "app:${child.id}") {
                AppRow(
                    app = child,
                    checked = child.id in model.selected,
                    onToggle = { model.toggle(child.id) },
                    modifier = UnderRow,
                )
            }
        }
    }
}

@Composable
private fun AppRow(app: CatalogApp, checked: Boolean, onToggle: () -> Unit, modifier: Modifier = Modifier) {
    val t = LocalTokens.current
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .focusRing(RowShape)
            .onButtonA(onToggle)
            .toggleable(value = checked, role = Role.Checkbox, onValueChange = { onToggle() })
            .then(if (checked) Modifier.background(t.raised, RowShape) else Modifier)
            .padding(horizontal = 8.dp, vertical = 6.dp)
            .testTag("app:${app.id}"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        TickBox(checked)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(app.name, color = t.ink, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                if (app.recommended) Tag("Recommended")
                if (app.dualScreen) Tag("Uses both screens")
                if (app.android.source is Source.Play) Tag("Play Store")
            }
            app.desc?.let { Text(it, color = t.dim, fontSize = 13.sp) }
            if (app.android.source is Source.Byo) {
                Text(
                    "Sold by its maker, so bootible can't download it. Tick it and choose its APK here, or install it from the bootible app on a PC.",
                    color = t.dim,
                    fontSize = 13.sp,
                    modifier = Modifier.testTag("brought-note:${app.id}"),
                )
            }
        }
    }
}

/** Under a ticked app that is sold by its maker: the way to hand over its APK,
 *  and what bootible made of the file chosen. `kept`: the name of the APK the
 *  account keeps for it, which is used when nothing is chosen here. */
@Composable
private fun ChooseApkRow(app: CatalogApp, choice: ApkChoice?, kept: String?, modifier: Modifier, onChoose: () -> Unit) {
    val t = LocalTokens.current
    val (text, color) = when (choice) {
        null -> if (kept != null) {
            "In your account: $kept. bootible installs it from there." to t.ink
        } else {
            "Have ${app.name}'s APK on this device? Choose it and bootible installs it." to t.dim
        }
        ApkChoice.Checking -> "Checking the file" to t.dim
        is ApkChoice.Ready -> "Chosen: ${choice.label}" to t.ink
        is ApkChoice.Wrong -> choice.reason to t.warning
    }
    Row(
        modifier.fillMaxWidth().padding(vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        SecondaryButton("Choose APK…", "choose-apk:${app.id}", onClick = onChoose)
        Text(
            text,
            color = color,
            fontSize = 13.sp,
            modifier = Modifier
                .weight(1f)
                .semantics { liveRegion = LiveRegionMode.Polite }
                .testTag("apk-choice:${app.id}"),
        )
    }
}

/** The tick itself: the row around it is what takes the press. */
@Composable
private fun TickBox(checked: Boolean) {
    val t = LocalTokens.current
    Checkbox(
        checked = checked,
        onCheckedChange = null,
        colors = CheckboxDefaults.colors(
            checkedColor = t.brand,
            checkmarkColor = t.onBrand,
            uncheckedColor = t.lineStrong,
        ),
    )
}

/** A setting that is on or off: one that belongs to an app, under that app's
 *  row, or one of a page of settings, with a line saying what it does. */
@Composable
internal fun SettingBox(
    label: String,
    checked: Boolean,
    tag: String,
    modifier: Modifier,
    desc: String? = null,
    onToggle: () -> Unit,
) {
    val t = LocalTokens.current
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .focusRing(RowShape)
            .onButtonA(onToggle)
            .toggleable(value = checked, role = Role.Checkbox, onValueChange = { onToggle() })
            .padding(horizontal = 8.dp, vertical = 6.dp)
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        TickBox(checked)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(label, color = t.ink, fontSize = 15.sp)
            desc?.let { Text(it, color = t.dim, fontSize = 13.sp) }
        }
    }
}

/** Said when a run's settings wait for Obtainium. */
const val SETTINGS_AFTER_OBTAINIUM = "Check Obtainium has finished installing apps before updating settings."

/** Said when a run's settings are there to start and nothing is waited on. */
const val SETTINGS_READY = "Your saved settings for this device are ready to make."

/**
 * A run's last step: the settings this device makes itself (Cocoon's
 * backgrounds and Azahar's dual-screen layout). They start from Update
 * settings, and how they went is said
 * beside it with the way to put right what stopped them, so the button can be
 * pressed again. Nothing here when the run has no such settings.
 */
@Composable
fun SettingsStepPanel(model: SetupModel, buttonModifier: Modifier = Modifier) {
    if (!model.settingsStep) {
        BackgroundsPanel(model)
        AzaharPanel(model)
        return
    }
    val t = LocalTokens.current
    val working = model.settingsWorking
    Column(Modifier.fillMaxWidth().padding(top = 8.dp).testTag("settings-step")) {
        FinishStepHead(model, FinishStep.Settings)
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Column(Modifier.weight(1f)) {
                // One step alone has no numbered head, so it names itself here.
                if (model.finishSteps.size < 2) {
                    Text(
                        "Settings",
                        color = t.ink,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.semantics { heading() },
                    )
                }
                if (model.backgrounds == null && model.azaharLayout == null) {
                    Text(
                        if (model.settingsHeld && model.forObtainium.isNotEmpty()) SETTINGS_AFTER_OBTAINIUM else SETTINGS_READY,
                        color = t.dim,
                        fontSize = 13.sp,
                        modifier = Modifier.testTag("settings-wait"),
                    )
                }
            }
            val main = nextFinishStep(model.finishSteps) == FinishStep.Settings
            ActionButton("Update settings", "settings-update", main, buttonModifier, enabled = !working) {
                model.updateSettings()
            }
        }
        BackgroundsPanel(model)
        AzaharPanel(model)
    }
}

/** How setting Azahar's dual-screen layout went, with the way to put right what
 *  stopped it. Nothing here when it wasn't tried. */
@Composable
fun AzaharPanel(model: SetupModel) {
    val t = LocalTokens.current
    val context = LocalContext.current
    val state = model.azaharLayout ?: return
    val (words, colour) = when (state) {
        AzaharLayout.Working -> "Azahar's screens: looking for its settings" to t.dim
        is AzaharLayout.Done -> state.detail to t.dim
        is AzaharLayout.Skipped -> "Azahar's screens skipped. ${state.reason}" to t.warning
    }
    Row(
        Modifier
            .fillMaxWidth()
            .padding(top = 8.dp)
            .semantics { liveRegion = LiveRegionMode.Polite }
            .testTag("azahar-layout"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(words, color = colour, fontSize = 13.sp, modifier = Modifier.weight(1f).testTag("azahar-layout-note"))
        if ((state as? AzaharLayout.Skipped)?.fix == BackgroundsFix.AllowFiles) {
            SecondaryButton("Allow file access", "azahar-allow") {
                model.filesAccessIntent()?.let { intent -> runCatching { context.startActivity(intent) } }
            }
        }
    }
}

/** How setting Cocoon's backgrounds went in a run, with the way to put right
 *  what stopped it. Nothing here when the run had none to set. */
@Composable
fun BackgroundsPanel(model: SetupModel) {
    val t = LocalTokens.current
    val context = LocalContext.current
    val state = model.backgrounds ?: return
    val (words, colour) = when (state) {
        Backgrounds.Working -> "Cocoon backgrounds: getting your pictures" to t.dim
        is Backgrounds.Done -> state.detail to t.dim
        is Backgrounds.Skipped -> "Cocoon backgrounds skipped. ${state.reason}" to t.warning
        Backgrounds.SignedOut -> return
    }
    Row(
        Modifier
            .fillMaxWidth()
            .padding(top = 8.dp)
            .semantics { liveRegion = LiveRegionMode.Polite }
            .testTag("backgrounds"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(words, color = colour, fontSize = 13.sp, modifier = Modifier.weight(1f).testTag("backgrounds-note"))
        when ((state as? Backgrounds.Skipped)?.fix) {
            BackgroundsFix.AllowFiles -> SecondaryButton("Allow file access", "backgrounds-allow") {
                model.filesAccessIntent()?.let { intent -> runCatching { context.startActivity(intent) } }
            }
            BackgroundsFix.ScanForFiles -> SecondaryButton("Scan to get your files", "backgrounds-scan") {
                model.scanForFiles()
            }
            BackgroundsFix.OpenCocoon -> SecondaryButton("Open Cocoon", "backgrounds-open-cocoon") {
                model.openCocoon()
            }
            null -> Unit
        }
    }
}

/**
 * The head of one of a finished run's steps: its number, its name and, in a
 * word, whether it is done, next or still to do. `count`: how far along it is,
 * under `countTag`.
 * Nothing when the run leaves one step or none: one step needs no numbering.
 */
@Composable
fun FinishStepHead(
    model: SetupModel,
    step: FinishStep,
    count: String? = null,
    countTag: String = "finish-count:${step.name}",
) {
    val steps = model.finishSteps
    val at = steps.indexOfFirst { it.step == step }
    if (steps.size < 2 || at < 0) return
    val t = LocalTokens.current
    val word = finishWord(steps, step)
    Row(
        Modifier.fillMaxWidth().padding(top = 12.dp).testTag("finish-step:${step.name}"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("${at + 1}", color = t.dim, fontFamily = Mono, fontSize = 13.sp)
        Spacer(Modifier.width(8.dp))
        Text(
            step.title,
            color = t.ink,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.semantics { heading() },
        )
        if (count != null) {
            Spacer(Modifier.width(12.dp))
            Text(
                count,
                color = t.dim,
                fontFamily = Mono,
                fontSize = 13.sp,
                modifier = Modifier
                    .semantics { liveRegion = LiveRegionMode.Polite }
                    .testTag(countTag),
            )
        }
        Spacer(Modifier.weight(1f))
        Text(
            word,
            color = when {
                steps[at].done -> t.success
                word == "To do" -> t.muted
                else -> t.ink
            },
            fontFamily = Mono,
            fontSize = 13.sp,
            modifier = Modifier
                .semantics { liveRegion = LiveRegionMode.Polite }
                .testTag("finish-word:${step.name}"),
        )
    }
}

/** The screen's main button when `main`, an ordinary one otherwise: the step of
 *  a finished run to do next takes the main place from the screen's own button. */
@Composable
fun ActionButton(
    text: String,
    tag: String,
    main: Boolean,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    if (main) {
        PrimaryButton(text, tag, enabled, modifier, onClick)
    } else {
        SecondaryButton(text, tag, modifier, enabled, onClick)
    }
}

/** After a run: the chosen apps Obtainium installs and keeps up to date, and the
 *  button that hands it the list. Nothing opens by itself. */
@Composable
fun ObtainiumHandover(model: SetupModel, buttonModifier: Modifier = Modifier) {
    val t = LocalTokens.current
    val n = model.obtainiumCount
    if (n == 0) {
        // Apps were left for Obtainium, and it is not on the device to take them.
        val left = model.forObtainium.size
        if (left > 0 && model.phase == Phase.Done) {
            Text(
                "Obtainium isn't installed, so the $left ${if (left == 1) "app" else "apps"} left for it couldn't be handed over. Go back and press Install again.",
                color = t.warning,
                fontSize = 13.sp,
                modifier = Modifier
                    .padding(top = 8.dp)
                    .semantics { liveRegion = LiveRegionMode.Polite }
                    .testTag("obtainium-missing"),
            )
        }
        return
    }
    val forIt = model.forObtainium.size
    FinishStepHead(
        model,
        FinishStep.Obtainium,
        count = if (forIt > 0) "${model.obtainiumInstalled} of $forIt installed" else null,
    )
    Row(
        Modifier
            .fillMaxWidth()
            .padding(top = 8.dp)
            .semantics { liveRegion = LiveRegionMode.Polite }
            .testTag("obtainium-handover"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f)) {
            Text(
                if (model.obtainiumOpened) {
                    "Tap Continue in Obtainium, then install each app from its list. " +
                        "Android asks once to let Obtainium install apps: allow it."
                }
                else obtainiumNote(n, forIt),
                color = t.dim,
                fontSize = 13.sp,
                modifier = Modifier.testTag("obtainium-note"),
            )
            model.obtainiumProblem?.let {
                Text(it, color = t.warning, fontSize = 13.sp, modifier = Modifier.testTag("obtainium-problem"))
            }
        }
        val main = nextFinishStep(model.finishSteps) == FinishStep.Obtainium
        ActionButton("Give Obtainium the list", "obtainium-give", main, buttonModifier) { model.giveToObtainium() }
    }
}

@Composable
private fun Tag(text: String) {
    val t = LocalTokens.current
    Spacer(Modifier.width(8.dp))
    Text(
        text.uppercase(),
        color = t.dim,
        fontFamily = Mono,
        fontSize = 10.sp,
        modifier = Modifier
            .border(1.dp, t.line, RoundedCornerShape(6.dp))
            .padding(horizontal = 6.dp, vertical = 2.dp),
    )
}

@Composable
fun PrimaryButton(
    text: String,
    tag: String,
    enabled: Boolean = true,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    val t = LocalTokens.current
    Button(
        onClick = onClick,
        enabled = enabled,
        shape = RowShape,
        colors = ButtonDefaults.buttonColors(containerColor = t.brand, contentColor = t.onBrand),
        modifier = modifier
            .heightIn(min = 48.dp)
            .focusRing(RowShape)
            .onButtonA { if (enabled) onClick() }
            .testTag(tag),
    ) { Text(text, fontWeight = FontWeight.SemiBold) }
}

@Composable
fun SecondaryButton(
    text: String,
    tag: String,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    val t = LocalTokens.current
    OutlinedButton(
        onClick = onClick,
        enabled = enabled,
        shape = RowShape,
        modifier = modifier
            .heightIn(min = 48.dp)
            .focusRing(RowShape)
            .onButtonA { if (enabled) onClick() }
            .testTag(tag),
    ) { Text(text, color = if (enabled) t.ink else t.muted) }
}

@Composable
private fun ColumnScope.ProgressScreen(model: SetupModel, compact: Boolean) {
    val t = LocalTokens.current
    val running = model.phase == Phase.Running
    Text(
        if (running) "Installing your apps" else finishTitle(model.finishSteps),
        color = t.ink,
        fontSize = 22.sp,
        fontWeight = FontWeight.ExtraBold,
        modifier = Modifier.testTag("progress-title"),
    )
    Summary(model)
    // The step to do next, when it has a button of its own: that button is the
    // main one, and where the controller starts.
    val stepButton = remember { FocusRequester() }
    val nextStep = nextFinishStep(model.finishSteps)
    val stepFirst = nextStepHasButton(model.finishSteps)
    fun buttonOf(step: FinishStep) = if (nextStep == step) Modifier.focusRequester(stepButton) else Modifier
    ObtainiumHandover(model, buttonOf(FinishStep.Obtainium))
    SettingsStepPanel(model, buttonOf(FinishStep.Settings))
    if (compact) {
        val current = model.runOrder.firstOrNull { model.statuses[it.id]?.finished == false && model.statuses[it.id] != AppStatus.Waiting }
        Column(Modifier.weight(1f).padding(top = 16.dp)) {
            Text(
                "The full list is on the other screen.",
                color = t.dim,
                fontSize = 13.sp,
                modifier = Modifier.testTag("list-on-companion"),
            )
            if (current != null) {
                StatusRow(current, model.statuses[current.id] ?: AppStatus.Waiting)
            }
        }
    } else {
        StatusList(model, Modifier.weight(1f).padding(top = 12.dp).testTag("status-list"))
    }
    val closedFor = model.promptClosedFor.takeIf { running }
    if (closedFor != null) {
        Text(
            "Android's install prompt for $closedFor was closed with no answer.",
            color = t.ink,
            fontSize = 13.sp,
            modifier = Modifier
                .padding(top = 12.dp)
                .testTag("prompt-closed")
                .semantics { liveRegion = LiveRegionMode.Polite },
        )
    }
    Row(
        Modifier.fillMaxWidth().padding(top = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (running) {
            if (closedFor != null) {
                val ask = remember { FocusRequester() }
                PrimaryButton("Ask again", "prompt-ask-again", modifier = Modifier.focusRequester(ask)) {
                    model.askAgain()
                }
                SecondaryButton("Skip this app", "prompt-skip") { model.skipPrompt() }
                LaunchedEffect(Unit) { runCatching { ask.requestFocus() } }
            }
            SecondaryButton("Stop", "stop") { model.stop() }
        } else {
            val first = remember { FocusRequester() }
            Spacer(Modifier.weight(1f))
            ActionButton("Back to apps", "back-to-apps", main = !stepFirst, Modifier.focusRequester(first)) {
                model.backToChoosing()
            }
            LaunchedEffect(nextStep) { runCatching { (if (stepFirst) stepButton else first).requestFocus() } }
        }
    }
}

@Composable
fun Summary(model: SetupModel) {
    val t = LocalTokens.current
    val c = model.counts()
    Text(
        runLine(c.installed, c.skipped, c.failed, c.left, c.store, c.obtainium),
        color = t.dim,
        fontFamily = Mono,
        fontSize = 13.sp,
        modifier = Modifier.testTag("summary"),
    )
}

@Composable
fun StatusList(model: SetupModel, modifier: Modifier = Modifier) {
    LazyColumn(modifier, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        items(model.runOrder, key = { it.id }) { app ->
            StatusRow(app, model.statuses[app.id] ?: AppStatus.Waiting)
        }
        if (model.phase == Phase.Done) {
            items(model.leftovers, key = { it.key }) { LeftoverRow(it) }
        }
    }
}

/** One app's state as a word (never colour alone) and the reason under it. */
@Composable
fun StatusRow(app: CatalogApp, status: AppStatus) = StatusLine(app.name, app.id, status)

/** A row of a run's results: a name, how it went, and why. */
@Composable
fun StatusLine(name: String, key: String, status: AppStatus) {
    val t = LocalTokens.current
    val (word, colour, detail) = describe(status, t)
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .border(1.dp, t.line, PanelShape)
            .padding(horizontal = 12.dp, vertical = 8.dp)
            .testTag("status:$key"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(name, color = t.ink, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
            detail?.let { Text(it, color = t.dim, fontSize = 13.sp) }
        }
        Spacer(Modifier.width(12.dp))
        Text(word, color = colour, fontFamily = Mono, fontSize = 13.sp, modifier = Modifier.testTag("status-word:$key"))
    }
}

private data class Described(val word: String, val colour: Color, val detail: String?)

private fun describe(status: AppStatus, t: Tokens): Described = when (status) {
    AppStatus.Waiting -> Described("Waiting", t.muted, null)
    AppStatus.Checking -> Described("Checking", t.info, "Finding the download")
    is AppStatus.Downloading -> Described(
        status.fraction?.let { "Downloading ${(it * 100).toInt()}%" } ?: "Downloading",
        t.info,
        null,
    )
    AppStatus.Installing -> Described("Installing", t.info, "Confirm the install on screen")
    is AppStatus.Installed -> Described("Installed", t.success, status.detail)
    is AppStatus.Skipped -> Described("Skipped", t.warning, status.reason)
    is AppStatus.Failed -> Described("Failed", t.danger, status.reason)
}
