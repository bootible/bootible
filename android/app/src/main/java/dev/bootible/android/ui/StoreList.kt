package dev.bootible.android.ui

import androidx.compose.foundation.border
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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.bootible.android.core.AppStatus
import dev.bootible.android.core.CatalogApp
import dev.bootible.android.core.FinishStep
import dev.bootible.android.core.finishTitle
import dev.bootible.android.core.nextFinishStep
import dev.bootible.android.core.nextStepHasButton
import kotlinx.coroutines.flow.first

private val StoreRowShape = RoundedCornerShape(12.dp)

/** What the screen is called: the job while there is one, then the result. */
fun storeTitle(model: SetupModel): String = finishTitle(model.finishSteps)

/** How many of the Play Store's apps are on the device. */
fun storeCount(model: SetupModel): String =
    "${model.storeApps.size - model.storeLeft.size} of ${model.storeApps.size} installed"

@Composable
fun StoreCount(model: SetupModel, tag: String) {
    val t = LocalTokens.current
    Text(
        storeCount(model),
        color = t.ink,
        fontFamily = Mono,
        fontSize = 13.sp,
        modifier = Modifier
            .semantics { liveRegion = LiveRegionMode.Polite }
            .testTag(tag),
    )
}

/**
 * The apps only the Play Store has, once bootible has installed what it can.
 * Google lets nothing else install them, so each has an Install button that opens
 * its page; the app is ticked when the person comes back and it is there. Nothing
 * opens by itself, the order is theirs, and what they leave is kept for later.
 *
 * `compact`: the other screen shows how the rest went, so this one doesn't.
 */
@Composable
fun ColumnScope.StoreScreen(model: SetupModel, compact: Boolean) {
    val t = LocalTokens.current
    val left = model.storeLeft
    Text(
        storeTitle(model),
        color = t.ink,
        fontSize = 22.sp,
        fontWeight = FontWeight.ExtraBold,
        modifier = Modifier.testTag("progress-title"),
    )
    // With more than one step the count sits with the Play Store's own step.
    if (model.finishSteps.size < 2) StoreCount(model, "store-count")
    model.storeProblem?.let {
        Text(
            it,
            color = t.warning,
            fontSize = 13.sp,
            modifier = Modifier
                .padding(top = 8.dp)
                .semantics { liveRegion = LiveRegionMode.Polite }
                .testTag("store-problem"),
        )
    }

    val next = remember { FocusRequester() }
    val done = remember { FocusRequester() }
    // The step to do now, when it is one with a button of its own above the apps.
    val stepButton = remember { FocusRequester() }
    val nextStep = nextFinishStep(model.finishSteps)
    val stepFirst = nextStepHasButton(model.finishSteps)
    fun buttonOf(step: FinishStep) = if (nextStep == step) Modifier.focusRequester(stepButton) else Modifier
    var hasFocus by remember { mutableStateOf(false) }
    val rows = rememberLazyListState()
    val byBootible = model.counts().installed
    // Where the controller goes: the next app after the last one opened.
    val from = model.storeApps.indexOfFirst { it.id == model.storeLastOpened }.coerceAtLeast(0)
    val nextId = (model.storeApps.drop(from) + model.storeApps.take(from)).firstOrNull { it in left }?.id

    Column(Modifier.weight(1f).fillMaxWidth().onFocusChanged { hasFocus = it.hasFocus }) {
        LazyColumn(
            state = rows,
            modifier = Modifier.weight(1f).fillMaxWidth().padding(top = 12.dp).testTag("store-list"),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            // The notes scroll away with the rows: fixed above them they took most
            // of a small screen and left the list a strip to scroll in.
            item(key = "notes") {
                Column(Modifier.fillMaxWidth()) {
                    ObtainiumHandover(model, buttonOf(FinishStep.Obtainium))
                    SettingsStepPanel(model, buttonOf(FinishStep.Settings))
                    FinishStepHead(model, FinishStep.PlayStore, storeCount(model), countTag = "store-count")
                    if (left.isNotEmpty()) {
                        Text(
                            "Sign in to the Play Store on this device first. Install opens the app's page: " +
                                "tap Install there, then come back here. Do them in any order, and skip any " +
                                "you don't want.",
                            color = t.dim,
                            fontSize = 13.sp,
                            modifier = Modifier.padding(top = 8.dp).testTag("store-note"),
                        )
                    }
                }
            }
            if (byBootible > 0) {
                item(key = "by-bootible") { ByBootibleRow(byBootible) }
            }
            items(model.storeApps, key = { "store:${it.id}" }) { app ->
                StoreRow(
                    app = app,
                    installed = app !in left,
                    opened = app.id in model.storeOpened,
                    buttonModifier = if (app.id == nextId) Modifier.focusRequester(next) else Modifier,
                    onInstall = { model.openInStore(app) },
                )
            }
            if (!compact) {
                // Anything bootible didn't install itself, with why.
                val others = model.runOrder.filter { model.statuses[it.id] !is AppStatus.Installed }
                items(others, key = { "run:${it.id}" }) { app ->
                    StatusRow(app, model.statuses[app.id] ?: AppStatus.Waiting)
                }
                items(model.leftovers, key = { it.key }) { LeftoverRow(it) }
            }
        }
        Row(Modifier.fillMaxWidth().padding(top = 12.dp)) {
            Spacer(Modifier.weight(1f))
            ActionButton("Done", "store-done", main = !stepFirst, Modifier.focusRequester(done)) {
                model.backToChoosing()
            }
        }
    }
    suspend fun focusNext() {
        if (stepFirst) {
            snapshotFlow { rows.layoutInfo.totalItemsCount }.first { it > 0 }
            rows.scrollToItem(0)
            runCatching { stepButton.requestFocus() }
            return
        }
        if (nextId == null) {
            runCatching { done.requestFocus() }
            return
        }
        // A row exists only once the list is laid out and it is on screen.
        snapshotFlow { rows.layoutInfo.totalItemsCount }.first { it > 0 }
        if (rows.layoutInfo.visibleItemsInfo.none { it.key == "store:$nextId" }) {
            // The notes, then the line for what bootible installed.
            val above = if (byBootible > 0) 2 else 1
            rows.scrollToItem(above + model.storeApps.indexOfFirst { it.id == nextId })
        }
        runCatching { next.requestFocus() }
    }
    // A finger leaves nothing focused. The first press on the controller always goes
    // to the next app, wherever Compose put the focus itself (it picks Done).
    val controller = LocalInputModeManager.current.inputMode == InputMode.Keyboard
    // And again when a step is done: the focus moves on to the next one.
    LaunchedEffect(controller, nextStep) { if (controller) focusNext() }
    // An app that has just been ticked loses its button, and the focus with it.
    LaunchedEffect(hasFocus, nextId) { if (controller && !hasFocus) focusNext() }
}

@Composable
private fun ByBootibleRow(count: Int) {
    val t = LocalTokens.current
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .border(1.dp, t.line, StoreRowShape)
            .padding(horizontal = 12.dp, vertical = 8.dp)
            .testTag("by-bootible"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            if (count == 1) "1 app installed by bootible" else "$count apps installed by bootible",
            color = t.ink,
            fontSize = 15.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.weight(1f),
        )
        Spacer(Modifier.width(12.dp))
        Text("Installed", color = t.success, fontFamily = Mono, fontSize = 13.sp)
    }
}

@Composable
private fun StoreRow(
    app: CatalogApp,
    installed: Boolean,
    opened: Boolean,
    buttonModifier: Modifier,
    onInstall: () -> Unit,
) {
    val t = LocalTokens.current
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .border(1.dp, t.line, StoreRowShape)
            .padding(horizontal = 12.dp, vertical = 4.dp)
            .testTag("store:${app.id}"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(app.name, color = t.ink, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
            if (opened && !installed) {
                Text("Not installed yet. It is ticked here once it is.", color = t.dim, fontSize = 13.sp)
            }
        }
        Spacer(Modifier.width(12.dp))
        if (installed) {
            Text(
                "Installed",
                color = t.success,
                fontFamily = Mono,
                fontSize = 13.sp,
                modifier = Modifier.testTag("store-installed:${app.id}"),
            )
        } else {
            SecondaryButton(
                "Install",
                "store-install:${app.id}",
                modifier = buttonModifier.semantics { contentDescription = "Install ${app.name}" },
                onClick = onInstall,
            )
        }
    }
}

/** On the choosing screen: the apps left on the list from before, and the way
 *  back to it. */
@Composable
fun StoreReminder(model: SetupModel) {
    val t = LocalTokens.current
    val n = model.storePending.size
    if (n == 0) return
    Row(
        Modifier.fillMaxWidth().padding(top = 8.dp).testTag("store-reminder"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            if (n == 1) "1 app is left to install from the Play Store."
            else "$n apps are left to install from the Play Store.",
            color = t.dim,
            fontSize = 13.sp,
            modifier = Modifier.weight(1f),
        )
        SecondaryButton("Show the list", "store-show") { model.showStoreList() }
    }
}
