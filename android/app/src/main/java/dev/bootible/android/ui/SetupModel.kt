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
import dev.bootible.android.core.SignInState
import dev.bootible.android.core.Source
import dev.bootible.android.core.ObtainiumApp
import dev.bootible.android.core.identifyDevice
import dev.bootible.android.core.obtainiumApps
import dev.bootible.android.core.obtainiumLink
import dev.bootible.android.core.planJobs
import dev.bootible.android.core.signIn
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Said after a sign-out the server never heard, so the person can end it from their account. */
private const val SIGNED_OUT_HERE_ONLY =
    "Signed out here. bootible couldn't be reached, so this device still shows in your account's sign-ins. Sign it out there too."

/** How often to look for a Play Store app that has finished installing. */
private const val STORE_CHECK_EVERY_MS = 2_000L

/** The screens' state: which apps are chosen, and how each install is going. */
class SetupModel(private val graph: Graph) : ViewModel() {
    val catalog = graph.catalog
    val facts = graph.deviceFacts()
    val device: DeviceSpec? = identifyDevice(catalog, facts)

    /** AYN's performance and fan modes are set over the cable, not from here. */
    val isAyn: Boolean get() = facts.vendor == "ayn"

    private val defaults: Set<String> = catalog.defaultApps.filter { catalog.app(it) != null }.toSet()

    /** The Play Store apps chosen in a run and not installed yet. Always part of
     *  the choice, so unticking one takes it off, and kept on the device. */
    var storePending by mutableStateOf(
        graph.pendingStoreApps.load().filter { id -> catalog.app(id)?.let { isStoreApp(it) && !has(it) } == true }.toSet(),
    )
        private set

    var selected by mutableStateOf(catalog.settle(defaults + storePending))
        private set

    var phase by mutableStateOf(Phase.Choosing)
        private set

    /** The apps of the current run, in the order they run. */
    var runOrder by mutableStateOf(emptyList<CatalogApp>())
        private set

    val statuses = mutableStateMapOf<String, AppStatus>()

    var canInstall by mutableStateOf(graph.permission.granted())
        private set

    /** The Play Store list on screen, and what is still to install from it. */
    var storeApps by mutableStateOf(emptyList<CatalogApp>())
        private set
    val storeLeft: List<CatalogApp> get() = storeApps.filter { it.id in storePending }

    /** The apps whose page was opened from the list, and the last of them. */
    var storeOpened by mutableStateOf(emptySet<String>())
        private set
    var storeLastOpened by mutableStateOf<String?>(null)
        private set
    var storeProblem by mutableStateOf<String?>(null)
        private set

    /** Obtainium's one setting: it is handed the chosen apps it can follow. */
    var seedObtainium by mutableStateOf(true)
        private set

    /** The apps chosen for the last run: what Obtainium is handed. */
    private var handed by mutableStateOf(emptyList<CatalogApp>())

    /** The hand-over link has been opened in Obtainium, where Continue adds the apps. */
    var obtainiumOpened by mutableStateOf(false)
        private set
    var obtainiumProblem by mutableStateOf<String?>(null)
        private set

    private var storeWatch: Job? = null
    private var job: Job? = null

    /** bootible's own update: none, ready to install, or one Android won't take. */
    var selfUpdate by mutableStateOf<SelfUpdate>(SelfUpdate.None)
        private set

    /** What happened to the last try at installing it, when it didn't go ahead. */
    var selfUpdateNote by mutableStateOf<String?>(null)
        private set

    private var selfCheck: Job? = null
    private var lastSelfCheck = 0L

    /** The name the phone's page shows for this device. */
    val deviceName: String get() = device?.name ?: "${facts.manufacturer} ${facts.model}".trim()

    /** The bootible account on this device: signed out, signing in, or signed in. */
    var accountState by mutableStateOf<SignInState>(
        graph.tokens.load()?.let { SignInState.SignedIn(it.email) } ?: SignInState.SignedOut,
    )
        private set

    /** The sign-in page is up in place of the app list. */
    var signingIn by mutableStateOf(false)
        private set

    /** What the person should know about the last sign-out, when it wasn't clean. */
    var accountNote by mutableStateOf<String?>(null)
        private set

    private var signInJob: Job? = null

    /** Show a code and wait for the phone. Also "Try again" after one that ended. */
    fun startSignIn() {
        if (phase != Phase.Choosing || accountState is SignInState.SignedIn) return
        signInJob?.cancel()
        accountNote = null
        signingIn = true
        signInJob = viewModelScope.launch {
            val token = signIn(graph.account, deviceName, System::currentTimeMillis, { accountState = it })
            if (token != null) {
                graph.tokens.save(token)
                accountState = SignInState.SignedIn(token.email)
                signingIn = false
            }
        }
    }

    /** Leave the sign-in page. A code still waiting is dropped: it runs out by itself. */
    fun cancelSignIn() {
        signInJob?.cancel()
        signInJob = null
        signingIn = false
        if (accountState !is SignInState.SignedIn) accountState = SignInState.SignedOut
    }

    /** Sign this device out. It is signed out here whatever the server says. */
    fun signOut() {
        val token = graph.tokens.load()
        graph.tokens.clear()
        accountState = SignInState.SignedOut
        accountNote = null
        if (token == null) return
        viewModelScope.launch {
            if (!graph.account.signOut(token.token)) accountNote = SIGNED_OUT_HERE_ONLY
        }
    }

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

    fun toggle(id: String) = choose(if (id in selected) selected - id else selected + id)

    fun chooseRecommended() = choose(defaults)

    fun chooseNone() = choose(emptySet())

    /** Unticking an app takes the apps under it off too. */
    private fun choose(ids: Set<String>) {
        val settled = catalog.settle(ids)
        selected = settled
        keepPending(storePending intersect settled)
    }

    fun toggleObtainiumSeed() {
        seedObtainium = !seedObtainium
    }

    /** What Obtainium is handed once a run is over: the apps chosen for it that
     *  Obtainium can follow. Nothing while the setting is off, when Obtainium was
     *  not chosen or is not on the device, or when it would be handed only itself. */
    private fun handover(): List<ObtainiumApp> {
        val obtainium = catalog.obtainium ?: return emptyList()
        if (phase != Phase.Done || !seedObtainium || handed.none { it.id == obtainium.app }) return emptyList()
        if (graph.installed.versionOf(obtainium.packageName) == null) return emptyList()
        val list = obtainiumApps(handed, facts.abis)
        return if (list.any { it.id != obtainium.packageName }) list else emptyList()
    }

    /** How many apps Obtainium is offered; 0 when there is nothing to hand over. */
    val obtainiumCount: Int get() = handover().size

    /** Open the list in Obtainium: only ever from its own button. */
    fun giveToObtainium() {
        val obtainium = catalog.obtainium ?: return
        val list = handover()
        if (list.isEmpty()) return
        if (graph.obtainium.open(obtainium.packageName, obtainiumLink(list))) {
            obtainiumOpened = true
            obtainiumProblem = null
        } else {
            obtainiumProblem = "Obtainium couldn't be opened. Open it once yourself, then try again."
        }
    }

    private fun isStoreApp(app: CatalogApp): Boolean = app.android.source is Source.Play

    private fun has(app: CatalogApp): Boolean =
        graph.installed.versionOf(app.android.packageFor(facts.abis)) != null

    private fun keepPending(ids: Set<String>) {
        if (ids == storePending) return
        storePending = ids
        graph.pendingStoreApps.save(ids)
    }

    /** Take what is installed now off what is left. */
    private fun refreshStore() {
        keepPending(storePending.filter { id -> catalog.app(id)?.let { !has(it) } == true }.toSet())
    }

    /** bootible is in front: look for finished installs now, and again while it
     *  stays there (the Play Store carries on downloading behind it). */
    fun resumed() {
        storeWatch?.cancel()
        storeWatch = viewModelScope.launch {
            while (true) {
                refreshStore()
                delay(STORE_CHECK_EVERY_MS)
            }
        }
    }

    fun paused() {
        storeWatch?.cancel()
        storeWatch = null
    }

    /** Open one app's Play Store page: only ever from its own Install button. */
    fun openInStore(app: CatalogApp) {
        if (graph.store.open(app.android.packageFor(facts.abis))) {
            storeProblem = null
            storeOpened = storeOpened + app.id
            storeLastOpened = app.id
        } else {
            storeProblem = "This device has no Play Store, so ${app.name} can't be installed this way."
        }
    }

    private fun listStoreApps(apps: List<CatalogApp>) {
        storeApps = apps
        storeOpened = emptySet()
        storeLastOpened = null
        storeProblem = null
    }

    /** Back to the apps left from an earlier run, with nothing else to install. */
    fun showStoreList() {
        if (phase != Phase.Choosing || storePending.isEmpty()) return
        runOrder = emptyList()
        statuses.clear()
        handed = emptyList()
        listStoreApps(catalog.apps.filter { it.id in storePending })
        phase = Phase.Done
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
        handed = chosenApps
        obtainiumOpened = false
        obtainiumProblem = null
        listStoreApps(chosenApps.filter(::isStoreApp))
        keepPending(storeApps.filterNot(::has).map { it.id }.toSet())
        if (jobs.isEmpty()) {
            phase = Phase.Done
            return
        }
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
