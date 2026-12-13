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
import dev.bootible.android.core.InstallResult
import dev.bootible.android.core.Phase
import dev.bootible.android.core.SELF_CHECK_EVERY_MS
import dev.bootible.android.core.SelfUpdate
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

    /** bootible's own update: none, ready to install, or one Android won't take. */
    var selfUpdate by mutableStateOf<SelfUpdate>(SelfUpdate.None)
        private set

    /** What happened to the last try at installing it, when it didn't go ahead. */
    var selfUpdateNote by mutableStateOf<String?>(null)
        private set

    private var selfCheck: Job? = null
    private var lastSelfCheck = 0L

    init {
        checkSelfUpdate()
    }

    /** Look for bootible's own update, at most every few hours, and never while
     *  one is already waiting. */
    fun checkSelfUpdate(now: Long = System.currentTimeMillis()) {
        val updater = graph.selfUpdater ?: return
        if (selfCheck?.isActive == true || selfUpdate != SelfUpdate.None) return
        if (lastSelfCheck != 0L && now - lastSelfCheck < SELF_CHECK_EVERY_MS) return
        lastSelfCheck = now
        selfCheck = viewModelScope.launch { selfUpdate = updater.check() }
    }

    /** Hand the update to Android, which asks the person to confirm. Not while
     *  apps are installing: Android replaces bootible, which would stop them. */
    fun installSelfUpdate() {
        val updater = graph.selfUpdater ?: return
        val update = selfUpdate as? SelfUpdate.Ready ?: return
        if (phase == Phase.Running) return
        selfUpdateNote = null
        viewModelScope.launch {
            selfUpdateNote = when (val r = updater.install(update)) {
                InstallResult.Success -> null
                is InstallResult.Skip -> r.reason
                is InstallResult.Fail -> r.reason
            }
        }
    }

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
