package dev.bootible.android.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.bootible.android.Graph
import dev.bootible.android.core.AppStatus
import dev.bootible.android.core.CatalogApp
import dev.bootible.android.core.DeviceSpec
import dev.bootible.android.core.Phase
import dev.bootible.android.core.Source
import dev.bootible.android.core.identifyDevice
import dev.bootible.android.core.planJobs
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** The screens' state: which apps are chosen, and how each install is going. */
class SetupModel(private val graph: Graph) : ViewModel() {
    val catalog = graph.catalog
    val facts = graph.deviceFacts()
    val device: DeviceSpec? = identifyDevice(catalog, facts)

    /** AYN's performance and fan modes are set over the cable, not from here. */
    val isAyn: Boolean get() = facts.vendor == "ayn"

    private val defaults: Set<String> = catalog.defaultApps.filter { catalog.app(it) != null }.toSet()

    var selected by mutableStateOf(defaults)
        private set

    var phase by mutableStateOf(Phase.Choosing)
        private set

    /** The apps of the current run, in the order they run. */
    var runOrder by mutableStateOf(emptyList<CatalogApp>())
        private set

    val statuses = mutableStateMapOf<String, AppStatus>()

    var canInstall by mutableStateOf(graph.permission.granted())
        private set

    private var job: Job? = null

    val chosenApps: List<CatalogApp> get() = catalog.apps.filter { it.id in selected }

    /** Something chosen downloads an APK, which needs Android's OK first. */
    val needsInstallPermission: Boolean
        get() = !canInstall && chosenApps.any { it.android.source !is Source.Play && it.android.source !is Source.Byo }

    fun toggle(id: String) {
        selected = if (id in selected) selected - id else selected + id
    }

    fun chooseRecommended() {
        selected = defaults
    }

    fun chooseNone() {
        selected = emptySet()
    }

    fun refreshPermission() {
        canInstall = graph.permission.granted()
    }

    fun permissionIntent() = graph.permission.settingsIntent()

    fun start() {
        if (phase == Phase.Running || selected.isEmpty()) return
        val jobs = planJobs(chosenApps, facts.abis)
        runOrder = jobs.map { it.app }
        statuses.clear()
        jobs.forEach { statuses[it.app.id] = AppStatus.Waiting }
        phase = Phase.Running
        job = viewModelScope.launch {
            graph.runner().run(jobs, facts.abis) { id, status ->
                // A late progress report after Stop must not undo the skip.
                if (phase == Phase.Running) statuses[id] = status
            }
            phase = Phase.Done
        }
    }

    /** Stop now: whatever hasn't finished is skipped. */
    fun stop() {
        if (phase != Phase.Running) return
        job?.cancel()
        job = null
        for (app in runOrder) {
            if (statuses[app.id]?.finished != true) statuses[app.id] = AppStatus.Skipped("Stopped before it finished")
        }
        phase = Phase.Done
    }

    /** The Play Store opened beside bootible rather than over it: carry on. */
    fun continueFromStore() = graph.returnSignal.continuePressed()

    fun backToChoosing() {
        if (phase != Phase.Done) return
        phase = Phase.Choosing
    }

    /** Counts for the summary line. */
    fun counts(): Counts {
        val all = runOrder.mapNotNull { statuses[it.id] }
        return Counts(
            installed = all.count { it is AppStatus.Installed },
            skipped = all.count { it is AppStatus.Skipped },
            failed = all.count { it is AppStatus.Failed },
            left = all.count { !it.finished },
        )
    }

    data class Counts(val installed: Int, val skipped: Int, val failed: Int, val left: Int)
}
