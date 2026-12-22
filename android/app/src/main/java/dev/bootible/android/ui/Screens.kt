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
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.bootible.android.core.ApkChoice
import dev.bootible.android.core.AppStatus
import dev.bootible.android.core.Backgrounds
import dev.bootible.android.core.BackgroundsFix
import dev.bootible.android.core.CatalogApp
import dev.bootible.android.core.Page
import dev.bootible.android.core.Phase
import dev.bootible.android.core.SelfUpdate
import dev.bootible.android.core.Source
import dev.bootible.android.core.runLine

/** How many frames the app list keeps asking for the starting focus: about two seconds. */
private const val STARTING_FOCUS_FRAMES = 120

val RowShape = RoundedCornerShape(8.dp)
val PanelShape = RoundedCornerShape(12.dp)

/** The controls screen: choosing apps, then their progress. `companion`: a
 *  second screen shows the full list, so this one keeps to the controls. */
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
            Phase.Choosing -> when (model.page) {
                Page.SignIn -> SignInScreen(model, companion)
                Page.Profiles -> ProfilesScreen(model, companion)
                Page.Apps -> ChooseScreen(model, onAllowInstalls, onChooseApk)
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

@Composable
private fun ColumnScope.ChooseScreen(model: SetupModel, onAllowInstalls: () -> Unit, onChooseApk: (appId: String) -> Unit) {
    val t = LocalTokens.current
    val first = remember { FocusRequester() }
    val firstId = model.catalog.apps.firstOrNull()?.id
    Header(model)
    AccountBar(model)
    SelfUpdateBar(model)
    StoreReminder(model)
    Spacer(Modifier.padding(top = 8.dp))
    var listHasFocus by remember { mutableStateOf(false) }
    LazyColumn(
        modifier = Modifier
            .weight(1f)
            .fillMaxWidth()
            .onFocusChanged { listHasFocus = it.hasFocus }
            .testTag("app-list"),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        for (group in model.catalog.groups) {
            val layout = group.rows()
            item(key = "group:${group.id}") {
                Column(Modifier.padding(top = 16.dp, bottom = 4.dp)) {
                    Text(group.label.uppercase(), color = t.muted, fontFamily = Mono, fontSize = 12.sp)
                    for (note in group.notes) Text(note, color = t.dim, fontSize = 12.sp)
                }
            }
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
    // Touch mode gives nothing focus. The first press on the controller leaves
    // touch mode: then the first app takes focus, unless a row already has it.
    // The rows are laid out a frame after the screen, and Android gives the focus
    // to the first button on it (the account's) when the window takes focus, so
    // this asks again each frame until a row has it.
    val inputMode = LocalInputModeManager.current.inputMode
    LaunchedEffect(inputMode) {
        if (inputMode != InputMode.Keyboard) return@LaunchedEffect
        var frames = 0
        while (!listHasFocus && frames < STARTING_FOCUS_FRAMES) {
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
    Row(
        Modifier.fillMaxWidth().padding(top = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        SecondaryButton("Recommended", "choose-recommended") { model.chooseRecommended() }
        SecondaryButton("Clear", "choose-none") { model.chooseNone() }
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
                ChooseApkRow(app, model.apkChoices[app.id], UnderRow) { onChooseApk(app.id) }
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
 *  and what bootible made of the file chosen. */
@Composable
private fun ChooseApkRow(app: CatalogApp, choice: ApkChoice?, modifier: Modifier, onChoose: () -> Unit) {
    val t = LocalTokens.current
    val (text, color) = when (choice) {
        null -> "Have ${app.name}'s APK on this device? Choose it and bootible installs it." to t.dim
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

/** A setting that belongs to one app, under that app's row. */
@Composable
private fun SettingBox(label: String, checked: Boolean, tag: String, modifier: Modifier, onToggle: () -> Unit) {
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
        Text(label, color = t.ink, fontSize = 15.sp)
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
            null -> Unit
        }
    }
}

/** After a run: the chosen apps Obtainium installs and keeps up to date, and the
 *  button that hands it the list. Nothing opens by itself. */
@Composable
fun ObtainiumHandover(model: SetupModel) {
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
                if (model.obtainiumOpened) "Tap Continue in Obtainium, then install each app from its list."
                else "Give Obtainium its list of $n apps. Tap Continue there, then install each one from its list: Obtainium installs them and keeps them up to date.",
                color = t.dim,
                fontSize = 13.sp,
                modifier = Modifier.testTag("obtainium-note"),
            )
            model.obtainiumProblem?.let {
                Text(it, color = t.warning, fontSize = 13.sp, modifier = Modifier.testTag("obtainium-problem"))
            }
        }
        SecondaryButton("Give Obtainium the list", "obtainium-give") { model.giveToObtainium() }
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
fun SecondaryButton(text: String, tag: String, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val t = LocalTokens.current
    OutlinedButton(
        onClick = onClick,
        shape = RowShape,
        modifier = modifier
            .heightIn(min = 48.dp)
            .focusRing(RowShape)
            .onButtonA(onClick)
            .testTag(tag),
    ) { Text(text, color = t.ink) }
}

@Composable
private fun ColumnScope.ProgressScreen(model: SetupModel, compact: Boolean) {
    val t = LocalTokens.current
    val running = model.phase == Phase.Running
    Text(
        if (running) "Installing your apps" else "Finished",
        color = t.ink,
        fontSize = 22.sp,
        fontWeight = FontWeight.ExtraBold,
        modifier = Modifier.testTag("progress-title"),
    )
    Summary(model)
    ObtainiumHandover(model)
    BackgroundsPanel(model)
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
    Row(
        Modifier.fillMaxWidth().padding(top = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (running) {
            SecondaryButton("Stop", "stop") { model.stop() }
        } else {
            val first = remember { FocusRequester() }
            Spacer(Modifier.weight(1f))
            PrimaryButton("Back to apps", "back-to-apps", modifier = Modifier.focusRequester(first)) {
                model.backToChoosing()
            }
            LaunchedEffect(Unit) { runCatching { first.requestFocus() } }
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
