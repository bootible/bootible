package dev.bootible.android.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.min
import androidx.compose.ui.unit.sp
import dev.bootible.android.core.QR_QUIET_CELLS
import dev.bootible.android.core.SignInState
import dev.bootible.android.core.qrCode

/** The widest a QR code is drawn: past this a phone has to be held further away. */
private val QrMax = 420.dp

/**
 * Under the header of the app list: sign in to use a saved profile, or who is
 * signed in, the profile in use and the way to the saved profiles. Beside its
 * buttons on a wide screen, above them on a narrow one.
 */
@Composable
fun AccountBar(model: SetupModel) {
    val t = LocalTokens.current
    val state = model.accountState
    val signedIn = state is SignInState.SignedIn
    val words: @Composable () -> Unit = {
        if (state is SignInState.SignedIn) {
            Text(
                state.email?.let { "Signed in as $it" } ?: "Signed in",
                color = t.dim,
                fontSize = 13.sp,
                modifier = Modifier.testTag("signed-in-as"),
            )
        } else {
            Text(
                "Made a profile in the bootible app on a PC? Sign in with your phone to use it here.",
                color = t.dim,
                fontSize = 13.sp,
            )
        }
        model.loaded?.let {
            Text(
                "Using ${it.name}: ${it.line}",
                color = t.ink,
                fontSize = 13.sp,
                modifier = Modifier.testTag("loaded-profile"),
            )
        }
        model.accountNote?.let {
            Text(
                it,
                color = t.warning,
                fontSize = 13.sp,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("account-note"),
            )
        }
    }
    val buttons: @Composable () -> Unit = {
        if (model.loaded != null) SecondaryButton("Stop using it", "profile-drop") { model.dropProfile() }
        if (signedIn) {
            SecondaryButton("Saved profiles", "saved-profiles") { model.showProfiles() }
        } else {
            SecondaryButton("Use a saved profile", "use-saved-profile") { model.startSignIn() }
        }
    }
    BoxWithConstraints(Modifier.fillMaxWidth().padding(top = 8.dp).testTag("account-bar")) {
        if (maxWidth >= 600.dp) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1f)) { words() }
                buttons()
            }
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                words()
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) { buttons() }
            }
        }
    }
}

/**
 * Signing in, on the screen with the controls. With one screen the QR code is
 * here beside the four characters. With two (`companion`) the code is on the
 * other screen, where a phone can be held up to it, and this one keeps the
 * characters and Cancel.
 */
@Composable
fun ColumnScope.SignInScreen(model: SetupModel, companion: Boolean) {
    val t = LocalTokens.current
    val state = model.accountState
    val back = remember { FocusRequester() }
    BackHandler { model.cancelSignIn() }
    Text(
        "Sign in with your phone",
        color = t.ink,
        fontSize = 22.sp,
        fontWeight = FontWeight.ExtraBold,
        modifier = Modifier.testTag("signin-title"),
    )
    BoxWithConstraints(Modifier.weight(1f).fillMaxWidth().padding(top = 16.dp)) {
        when (state) {
            is SignInState.Showing -> {
                // Read here: the Row and Column below have scopes of their own.
                val width = maxWidth
                val height = maxHeight
                val wide = width >= 600.dp
                if (companion) {
                    SignInSteps(state, qrHere = false)
                } else if (wide) {
                    Row(horizontalArrangement = Arrangement.spacedBy(24.dp), verticalAlignment = Alignment.CenterVertically) {
                        QrImage(state.address, min(min(height, width / 2), QrMax))
                        SignInSteps(state, qrHere = true)
                    }
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                        QrImage(state.address, min(min(width, height * 0.55f), QrMax))
                        SignInSteps(state, qrHere = true)
                    }
                }
            }
            SignInState.Finishing -> Text(
                "Signed in. Your phone is asking whether to send your saved files. Answer there.",
                color = t.ink,
                fontSize = 15.sp,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("signin-finishing"),
            )
            is SignInState.Stopped -> Text(
                state.reason,
                color = t.warning,
                fontSize = 15.sp,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("signin-stopped"),
            )
            else -> Text("Getting a code", color = t.dim, fontSize = 15.sp, modifier = Modifier.testTag("signin-starting"))
        }
    }
    Row(
        Modifier.fillMaxWidth().padding(top = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SecondaryButton(
            when (state) {
                is SignInState.Stopped -> "Back to apps"
                SignInState.Finishing -> "Continue without them"
                else -> "Cancel"
            },
            "signin-cancel",
            Modifier.focusRequester(back),
        ) { model.cancelSignIn() }
        if (state is SignInState.Stopped) {
            Spacer(Modifier.weight(1f))
            PrimaryButton("Try again", "signin-retry") { model.startSignIn() }
        }
    }
    LaunchedEffect(Unit) { runCatching { back.requestFocus() } }
}

/** What to do, the four characters to check on the phone, and how the wait is going. */
@Composable
private fun SignInSteps(state: SignInState.Showing, qrHere: Boolean) {
    val t = LocalTokens.current
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            if (qrHere) "Scan this with your phone's camera." else "Scan the code on the other screen with your phone's camera.",
            color = t.ink,
            fontSize = 15.sp,
            modifier = Modifier.testTag(if (qrHere) "signin-scan" else "qr-on-companion"),
        )
        Text("Your phone will ask if this device shows:", color = t.dim, fontSize = 13.sp)
        Text(
            state.code,
            color = t.ink,
            fontFamily = Mono,
            fontSize = 40.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 6.sp,
            modifier = Modifier.testTag("signin-code"),
        )
        Text(
            if (state.unreachable) "Can't reach bootible. Still trying." else "Waiting for your phone",
            color = if (state.unreachable) t.warning else t.dim,
            fontSize = 13.sp,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("signin-status"),
        )
    }
}

/** The second screen while signing in: the QR code and nothing to press. */
@Composable
fun CompanionSignIn(state: SignInState) {
    val t = LocalTokens.current
    Text("bootible", color = t.ink, fontSize = 22.sp, fontWeight = FontWeight.ExtraBold)
    if (state is SignInState.Showing) {
        Text(
            "Scan this with your phone's camera.",
            color = t.dim,
            fontSize = 15.sp,
            modifier = Modifier.testTag("companion-signin"),
        )
        BoxWithConstraints(Modifier.fillMaxSize().padding(top = 16.dp), contentAlignment = Alignment.Center) {
            QrImage(state.address, min(min(maxWidth, maxHeight), QrMax * 1.5f))
        }
    } else {
        Text(
            "Signing in on the other screen.",
            color = t.dim,
            fontSize = 15.sp,
            modifier = Modifier.testTag("companion-signin"),
        )
    }
}

/**
 * A QR code, always dark on white whatever the theme: that is what a camera
 * reads. Each cell is a whole number of pixels, so no cell is a blur.
 */
@Composable
fun QrImage(text: String, side: Dp) {
    val code = remember(text) { qrCode(text) }
    Canvas(
        Modifier
            .size(side)
            .semantics { contentDescription = "QR code to sign in with your phone" }
            .testTag("signin-qr"),
    ) {
        val cells = code.size + QR_QUIET_CELLS * 2
        val cell = (size.minDimension / cells).toInt().coerceAtLeast(1).toFloat()
        val drawn = cell * cells
        val left = (size.width - drawn) / 2
        val top = (size.height - drawn) / 2
        drawRect(Color.White, Offset(left, top), Size(drawn, drawn))
        for (y in 0 until code.size) {
            for (x in 0 until code.size) {
                if (!code[x, y]) continue
                drawRect(
                    Color.Black,
                    Offset(left + (x + QR_QUIET_CELLS) * cell, top + (y + QR_QUIET_CELLS) * cell),
                    Size(cell, cell),
                )
            }
        }
    }
}
