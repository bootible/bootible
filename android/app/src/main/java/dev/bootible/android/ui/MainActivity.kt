package dev.bootible.android.ui

import android.hardware.display.DisplayManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Display
import android.view.KeyEvent
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import dev.bootible.android.Bootible
import dev.bootible.android.core.DisplayFact
import dev.bootible.android.core.ScreenRoles
import dev.bootible.android.core.decideScreenRoles

class MainActivity : ComponentActivity() {
    private val graph by lazy { Bootible.graph(applicationContext) }

    private val model: SetupModel by viewModels {
        viewModelFactory { initializer { SetupModel(Bootible.graph(applicationContext)) } }
    }

    private lateinit var displays: DisplayManager
    private var presentation: CompanionPresentation? = null

    /** Which screen shows what, for the UI and the tests. */
    var screenRoles by mutableStateOf<ScreenRoles?>(null)
        private set

    private val displayListener = object : DisplayManager.DisplayListener {
        override fun onDisplayAdded(displayId: Int) = updateScreens()
        override fun onDisplayRemoved(displayId: Int) = updateScreens()
        override fun onDisplayChanged(displayId: Int) = updateScreens()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        displays = getSystemService(DisplayManager::class.java)
        setContent {
            BootibleTheme {
                MainScreen(
                    model = model,
                    companion = screenRoles?.companion != null,
                    onAllowInstalls = { startActivity(model.permissionIntent()) },
                )
            }
        }
    }

    override fun onStart() {
        super.onStart()
        displays.registerDisplayListener(displayListener, Handler(Looper.getMainLooper()))
        updateScreens()
    }

    override fun onStop() {
        displays.unregisterDisplayListener(displayListener)
        presentation?.dismiss()
        presentation = null
        screenRoles = null
        super.onStop()
    }

    override fun onResume() {
        super.onResume()
        graph.returnSignal.resumed()
        model.refreshPermission()
        model.checkSelfUpdate()
    }

    override fun onPause() {
        graph.returnSignal.paused()
        super.onPause()
    }

    /** B on the controller is Back, whatever the device's key map says. */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.keyCode == KeyEvent.KEYCODE_BUTTON_B) {
            if (event.action == KeyEvent.ACTION_UP) onBackPressedDispatcher.onBackPressed()
            return true
        }
        return super.dispatchKeyEvent(event)
    }

    private fun activityDisplayId(): Int =
        if (Build.VERSION.SDK_INT >= 30) display?.displayId ?: Display.DEFAULT_DISPLAY else Display.DEFAULT_DISPLAY

    private fun updateScreens() {
        val presentationIds = displays.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION).map { it.displayId }.toSet()
        val facts = displays.displays.map { d ->
            val mode = d.mode
            DisplayFact(
                id = d.displayId,
                width = mode?.physicalWidth ?: 0,
                height = mode?.physicalHeight ?: 0,
                presentation = d.displayId in presentationIds,
                on = d.state != Display.STATE_OFF,
            )
        }
        val roles = decideScreenRoles(facts, activityDisplayId())
        val current = presentation
        if (current?.display?.displayId != roles.companion || (current != null && !current.isShowing)) {
            current?.dismiss()
            presentation = roles.companion?.let { id -> displays.getDisplay(id) }?.let { display ->
                val p = CompanionPresentation(this, display, model)
                try {
                    p.show()
                    p
                } catch (ignored: WindowManager.InvalidDisplayException) {
                    null
                }
            }
        }
        screenRoles = roles.copy(companion = presentation?.display?.displayId)
    }

    override fun onDestroy() {
        presentation?.dismiss()
        presentation = null
        super.onDestroy()
    }
}
