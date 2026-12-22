package dev.bootible.android.ui

import android.app.Presentation
import android.os.Bundle
import android.view.Display
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.setViewTreeLifecycleOwner
import androidx.savedstate.setViewTreeSavedStateRegistryOwner
import dev.bootible.android.core.CompanionView
import dev.bootible.android.core.Page
import dev.bootible.android.core.Phase
import dev.bootible.android.core.companionViewFor
import dev.bootible.android.core.Step

/**
 * The second screen. While choosing it holds the account: signing in with the QR
 * code, and the saved profiles. It is worked by touch: it never takes the
 * controller's focus, which stays with the pages on the main screen, though B
 * still backs out of what is open here. In a run it shows the install list and
 * its progress, with nothing to press.
 */
class CompanionPresentation(
    private val activity: ComponentActivity,
    display: Display,
    private val model: SetupModel,
) : Presentation(activity, display) {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window?.addFlags(WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE)
        val view = ComposeView(context).apply {
            setViewTreeLifecycleOwner(activity)
            setViewTreeSavedStateRegistryOwner(activity)
            setContent {
                BootibleTheme {
                    // Back is the activity's: this window has none of its own.
                    CompositionLocalProvider(LocalOnBackPressedDispatcherOwner provides activity) {
                        CompanionScreen(model)
                    }
                }
            }
        }
        setContentView(view)
    }
}

@Composable
fun CompanionScreen(model: SetupModel) {
    val t = LocalTokens.current
    Column(
        Modifier
            .fillMaxSize()
            .background(t.bg)
            .padding(24.dp)
            .testTag("companion"),
    ) {
        when (companionViewFor(model.phase)) {
            CompanionView.Account -> when (model.page) {
                Page.SignIn -> SignInScreen(model)
                Page.Profiles -> ProfilesScreen(model)
                Page.Apps -> {
                    Text("bootible", color = t.ink, fontSize = 22.sp, fontWeight = FontWeight.ExtraBold)
                    Text(
                        Step.Account.title,
                        color = t.dim,
                        fontSize = 15.sp,
                        modifier = Modifier.testTag("companion-account"),
                    )
                    AccountBar(model)
                }
            }
            CompanionView.Progress -> {
                val store = model.phase == Phase.Done && model.storeApps.isNotEmpty()
                Text(
                    if (store) storeTitle(model) else "Installing",
                    color = t.ink,
                    fontSize = 22.sp,
                    fontWeight = FontWeight.ExtraBold,
                )
                if (store) StoreCount(model, "companion-store-count")
                if (model.runOrder.isNotEmpty()) {
                    Summary(model)
                    StatusList(model, Modifier.fillMaxSize().padding(top = 12.dp).testTag("companion-status-list"))
                }
            }
        }
    }
}
