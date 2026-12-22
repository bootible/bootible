package dev.bootible.android.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.bootible.android.core.AppStatus
import dev.bootible.android.core.SignInRow
import dev.bootible.android.core.SignInState
import dev.bootible.android.core.lastUsedLine
import dev.bootible.android.core.updatedLine
import java.time.Instant
import java.time.ZoneId
import kotlinx.coroutines.flow.first

/**
 * The account's saved profiles, whole on the screen they are drawn on: the one
 * with the pages, or the second screen when there is one. Each row says how much
 * of the profile this device does, or why it can't be used here. Under the
 * profiles is everywhere the account is signed in; Sign out ends this device's
 * sign-in and no other.
 */
@Composable
fun ColumnScope.ProfilesScreen(model: SetupModel) {
    val t = LocalTokens.current
    val state = model.profiles
    val back = remember { FocusRequester() }
    val first = remember { FocusRequester() }
    val list = rememberLazyListState()
    BackHandler { model.closeProfiles() }
    Text(
        "Saved profiles",
        color = t.ink,
        fontSize = 22.sp,
        fontWeight = FontWeight.ExtraBold,
        modifier = Modifier.testTag("profiles-title"),
    )
    (model.accountState as? SignInState.SignedIn)?.let {
        Text(
            it.email?.let { email -> "Signed in as $email" } ?: "Signed in",
            color = t.dim,
            fontSize = 13.sp,
            modifier = Modifier.testTag("signed-in-as"),
        )
    }
    Box(Modifier.weight(1f).fillMaxWidth().padding(top = 12.dp)) {
        when (state) {
            ProfilesState.Loading -> Text(
                "Getting your profiles",
                color = t.dim,
                fontSize = 15.sp,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("profiles-loading"),
            )
            ProfilesState.Failed -> Text(
                "Couldn't get your profiles. Check the connection, then try again.",
                color = t.warning,
                fontSize = 15.sp,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("profiles-failed"),
            )
            is ProfilesState.Listed -> {
                val firstUsable = state.rows.firstOrNull { it.usable }?.id
                LazyColumn(
                    state = list,
                    modifier = Modifier.fillMaxWidth().testTag("profile-list"),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    items(state.rows, key = { it.id }) { row ->
                        ProfileRowView(
                            row = row,
                            modifier = if (row.id == firstUsable) Modifier.focusRequester(first) else Modifier,
                            onLoad = { model.loadProfile(row.id) },
                        )
                    }
                    if (state.rows.isEmpty()) {
                        item(key = "profiles-empty") {
                            Text(
                                "No saved profiles yet. Save one from the bootible app on a PC and it shows here.",
                                color = t.dim,
                                fontSize = 15.sp,
                                modifier = Modifier.testTag("profiles-empty"),
                            )
                        }
                    }
                    signedInOn(model.signIns)
                }
            }
        }
    }
    Row(
        Modifier.fillMaxWidth().padding(top = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SecondaryButton("Back", "profiles-back", Modifier.focusRequester(back)) { model.closeProfiles() }
        SecondaryButton("Sign out", "sign-out") { model.signOut() }
        if (state == ProfilesState.Failed) {
            Spacer(Modifier.weight(1f))
            PrimaryButton("Try again", "profiles-retry") { model.showProfiles() }
        }
    }
    // The controller starts on the first profile that can be used; with none, on the way back.
    val start = (state as? ProfilesState.Listed)?.rows?.indexOfFirst { it.usable } ?: -1
    LaunchedEffect(state) {
        if (state == ProfilesState.Loading) return@LaunchedEffect
        if (start < 0) {
            runCatching { back.requestFocus() }
            return@LaunchedEffect
        }
        // A row exists only once the list is laid out and it is on screen.
        snapshotFlow { list.layoutInfo.totalItemsCount }.first { it > 0 }
        if (list.layoutInfo.visibleItemsInfo.none { it.index == start }) list.scrollToItem(start)
        runCatching { first.requestFocus() }
    }
}

/** One profile. A usable one is a button that loads it; another is text with its reason. */
@Composable
private fun ProfileRowView(
    row: ProfileRow,
    modifier: Modifier,
    onLoad: () -> Unit,
) {
    val t = LocalTokens.current
    val press = if (row.usable) {
        modifier
            .focusRing(RowShape)
            .onButtonA(onLoad)
            .clickable(role = Role.Button, onClick = onLoad)
    } else {
        Modifier
    }
    Column(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .border(1.dp, t.line, PanelShape)
            .then(press)
            .padding(horizontal = 12.dp, vertical = 8.dp)
            .testTag("profile:${row.id}"),
    ) {
        Text(
            row.name,
            color = if (row.usable) t.ink else t.dim,
            fontSize = 15.sp,
            fontWeight = FontWeight.SemiBold,
        )
        Text(row.line, color = t.dim, fontSize = 13.sp, modifier = Modifier.testTag("profile-line:${row.id}"))
        UpdatedLine(row, "profile-updated:${row.id}")
        if (row.usable) {
            for (step in row.pcOnly) Text("Needs a PC: $step", color = t.dim, fontSize = 13.sp)
            for (id in row.choices?.missing.orEmpty()) {
                Text("$id: $NOT_IN_THIS_VERSION", color = t.dim, fontSize = 13.sp)
            }
        }
    }
}

/** When the profile last changed, on this device's clock. Nothing when it does not say. */
@Composable
private fun UpdatedLine(row: ProfileRow, tag: String) {
    val now = remember { Instant.now() }
    val line = updatedLine(row.updatedAt, now, ZoneId.systemDefault())
    if (line.isNotEmpty()) Text(line, color = LocalTokens.current.dim, fontSize = 13.sp, modifier = Modifier.testTag(tag))
}

/** Everywhere the account is signed in. Nothing here is pressed: Sign out is this device's own. */
private fun LazyListScope.signedInOn(rows: List<SignInRow>) {
    if (rows.isEmpty()) return
    item(key = "signed-in-on") { SectionTitle("SIGNED IN ON", "signed-in-on") }
    items(rows, key = { "sign-in:${it.id}" }) { SignInLine(it) }
}

@Composable
private fun SectionTitle(text: String, tag: String) {
    Text(
        text,
        color = LocalTokens.current.muted,
        fontFamily = Mono,
        fontSize = 12.sp,
        modifier = Modifier.padding(top = 12.dp).testTag(tag),
    )
}

@Composable
private fun SignInLine(row: SignInRow) {
    val t = LocalTokens.current
    val now = remember { Instant.now() }
    val line = if (row.current) "This device" else lastUsedLine(row.lastUsedAt, now, ZoneId.systemDefault())
    Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.testTag("sign-in:${row.id}")) {
        Text(row.device, color = t.ink, fontSize = 15.sp)
        if (line.isNotEmpty()) Text(line, color = t.dim, fontSize = 13.sp)
    }
}

/** A part of the loaded profile a run leaves out, drawn as the skipped row it is. */
@Composable
fun LeftoverRow(leftover: Leftover) {
    StatusLine(leftover.name, leftover.key, AppStatus.Skipped(leftover.reason))
}
