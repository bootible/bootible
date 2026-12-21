package dev.bootible.android.ui

import android.app.Presentation
import android.os.Bundle
import android.view.Display
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.setViewTreeLifecycleOwner
import androidx.savedstate.setViewTreeSavedStateRegistryOwner
import dev.bootible.android.core.CompanionView
import dev.bootible.android.core.Phase
import dev.bootible.android.core.companionViewFor

/**
 * The second screen: what is chosen, the QR code while signing in, the saved
 * profile the controller is on, or the install list and its progress. It has no controls and never takes the controller's
 * focus, which stays with the main screen.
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
            setContent { BootibleTheme { CompanionScreen(model) } }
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
        when (companionViewFor(model.phase, model.page)) {
            CompanionView.SignIn -> CompanionSignIn(model.accountState)
            CompanionView.Profile -> CompanionProfile(model)
            CompanionView.ChoiceSummary -> {
                val apps = model.chosenApps
                Text("bootible", color = t.ink, fontSize = 22.sp, fontWeight = FontWeight.ExtraBold)
                Text(
                    if (apps.size == 1) "1 app chosen" else "${apps.size} apps chosen",
                    color = t.dim,
                    fontSize = 15.sp,
                    modifier = Modifier.testTag("companion-summary"),
                )
                LazyColumn(Modifier.fillMaxSize().padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    items(apps, key = { it.id }) { app ->
                        Text(app.name, color = t.ink, fontSize = 15.sp, modifier = Modifier.testTag("companion-app:${app.id}"))
                    }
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
