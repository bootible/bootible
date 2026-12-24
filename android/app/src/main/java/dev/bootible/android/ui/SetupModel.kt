package dev.bootible.android.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.bootible.android.Graph
import dev.bootible.android.core.AZAHAR_APP
import dev.bootible.android.core.AndroidChoices
import dev.bootible.android.core.ApkChoice
import dev.bootible.android.core.AppStatus
import dev.bootible.android.core.AzaharLayout
import dev.bootible.android.core.BACKGROUNDS_OPEN_COCOON_YOURSELF
import dev.bootible.android.core.Backgrounds
import dev.bootible.android.core.BackgroundsFix
import dev.bootible.android.core.CatalogApp
import dev.bootible.android.core.CatalogGroup
import dev.bootible.android.core.DeviceSpec
import dev.bootible.android.core.Download
import dev.bootible.android.core.Fetched
import dev.bootible.android.core.FinishState
import dev.bootible.android.core.FinishStep
import dev.bootible.android.core.InstallResult
import dev.bootible.android.core.KeptProfile
import dev.bootible.android.core.ObtainiumApp
import dev.bootible.android.core.Options
import dev.bootible.android.core.Page
import dev.bootible.android.core.Phase
import dev.bootible.android.core.ProfileFit
import dev.bootible.android.core.ProfileSave
import dev.bootible.android.core.RepoLink
import dev.bootible.android.core.SELF_CHECK_EVERY_MS
import dev.bootible.android.core.Saved
import dev.bootible.android.core.SavedProfile
import dev.bootible.android.core.SelfUpdate
import dev.bootible.android.core.SettingsScreen
import dev.bootible.android.core.SignInRow
import dev.bootible.android.core.SignInState
import dev.bootible.android.core.Source
import dev.bootible.android.core.Step
import dev.bootible.android.core.accountApkAddress
import dev.bootible.android.core.accountApkId
import dev.bootible.android.core.asCatalogApp
import dev.bootible.android.core.collectFiles
import dev.bootible.android.core.identifyDevice
import dev.bootible.android.core.judgeChosenApk
import dev.bootible.android.core.leftToObtainium
import dev.bootible.android.core.needsPc
import dev.bootible.android.core.obtainiumHandover
import dev.bootible.android.core.obtainiumLink
import dev.bootible.android.core.obtainiumStepDone
import dev.bootible.android.core.parseRepoLink
import dev.bootible.android.core.planJobs
import dev.bootible.android.core.profileFit
import dev.bootible.android.core.profileLine
import dev.bootible.android.core.readChoices
import dev.bootible.android.core.savedUi
import dev.bootible.android.core.setAzaharLayout
import dev.bootible.android.core.setCocoonBackgrounds
import dev.bootible.android.core.setsBackgroundsHere
import dev.bootible.android.core.setupSteps
import dev.bootible.android.core.signIn
import dev.bootible.android.core.stepAfter
import dev.bootible.android.core.suggestNames
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.UUID
import kotlinx.serialization.json.JsonObject

/** Said after a sign-out the server never heard, so the person can end it from their account. */
private const val SIGNED_OUT_HERE_ONLY =
    "Signed out here. bootible couldn't be reached, so this device still shows in your account's sign-ins. Sign it out there too."

private const val SIGNED_OUT_ELSEWHERE =
    "This device was signed out from your account. Sign in again to use a saved profile."

/** Said on the app list after a scan for the saved files, by how it went. */
const val FILES_HERE = "Your saved pictures can be used on this device now. Press Install, or Set backgrounds now on the Personalise page."
const val FILES_NOT_SENT = "Your phone sent no saved files, so your backgrounds can't be set from here yet."

const val NEEDS_PC = "Needs the bootible app on a PC"
const val NOT_IN_THIS_VERSION = "Not in this version of bootible. Update the app."

const val SAVE_FAILED = "Couldn't save. Check the Wi-Fi, then try again."
const val SAVE_GONE = "This profile is no longer in your account. Pick a name to save your choices as a new one."
const val SAVE_NOT_ALLOWED = "Only profiles for Android handhelds can be saved from here."
const val LOAD_NEWER_FAILED = "Couldn't load the newer one. Check the Wi-Fi, then try again."

/** The day in a suggested name: "23 Dec". */
private val NAME_DAY = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH)

/** Where keeping the choices in the account stands. */
sealed interface SaveState {
    data object Idle : SaveState

    /** Talking to the account: what it is doing, in words. */
    data class Working(val text: String) : SaveState

    /** Kept under this name, and nothing chosen has changed since. */
    data class Kept(val name: String) : SaveState

    /** The account's copy changed on another device after it was loaded here. */
    data object Conflict : SaveState

    data class Problem(val text: String) : SaveState
}

/** A saved profile as the list shows it. */
data class ProfileRow(
    val id: String,
    val name: String,
    /** Null when the profile itself could not be read. */
    val fit: ProfileFit?,
    val choices: AndroidChoices?,
    /** The steps only the PC app does, by its names for them. */
    val pcOnly: List<String>,
    /** When it last changed, in the server's milliseconds; 0 when the list does not say. */
    val updatedAt: Long = 0,
    /** The profile as the account holds it; null when it could not be read. */
    val saved: SavedProfile? = null,
) {
    val usable: Boolean get() = fit?.usable == true && choices != null

    private val summary: String get() = choices?.let { profileLine(it, pcOnly) }.orEmpty()

    /** Under the name: how much of it this device does, or why it can't be used here. */
    val line: String
        get() = when (fit) {
            null -> "Couldn't read this one."
            ProfileFit.Here -> summary
            is ProfileFit.OtherAndroid -> "Made for ${fit.name}. $summary"
            is ProfileFit.OtherFamily -> "This one is for ${fit.name}. Set it up from the bootible app on a PC."
            ProfileFit.Unknown -> "This version of bootible doesn't know the device this is for. Update the app."
        }
}

/** Where the list of saved profiles stands. */
sealed interface ProfilesState {
    data object Loading : ProfilesState

    data class Listed(val rows: List<ProfileRow>) : ProfilesState

    data object Failed : ProfilesState
}

/** A part of a loaded profile that a run on this device leaves out, with why. */
data class Leftover(val key: String, val name: String, val reason: String)

/** How often to look for a Play Store app that has finished installing. */
private const val STORE_CHECK_EVERY_MS = 2_000L

/** Android's answer reaches bootible a moment after its install prompt goes. */
private const val PROMPT_ANSWER_MS = 1_500L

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

    /** The app whose install prompt Android took away with no answer (a tap
     *  beside it, Back): bootible would wait on it for good, so it offers the
     *  prompt again or to skip the app. Null when there is none. */
    var promptClosedFor by mutableStateOf<String?>(null)
        private set
    private var promptWatch: Job? = null

    /** Obtainium's one setting: it is handed the chosen apps it can follow. */
    var seedObtainium by mutableStateOf(true)
        private set

    /** The apps chosen for the last run, and the person's own projects: what
     *  Obtainium is handed. */
    private var handed by mutableStateOf(emptyList<CatalogApp>())
    private var handedLinks by mutableStateOf(emptyList<RepoLink>())

    /** The apps of the last run left for Obtainium to install. */
    var forObtainium by mutableStateOf(emptyList<CatalogApp>())
        private set

    /** How many of the apps left for Obtainium are on the device now. */
    var obtainiumInstalled by mutableStateOf(0)
        private set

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

    /** The names of the account's kept files this device was sent the keys of, by file id. */
    private var keptNames by mutableStateOf(keptNamesNow())

    private fun keptNamesNow(): Map<String, String> =
        graph.tokens.load()?.files?.mapValues { it.value.name }.orEmpty()

    /** The name of the APK the account keeps for an app bootible can't download,
     *  when this device can open it. Null when there is none to use. */
    fun accountApk(app: CatalogApp): String? =
        if (app.android.source is Source.Byo) keptNames[accountApkId(app.id)] else null

    /** Where the account stands while choosing: nothing open, the sign-in, or the saved profiles. */
    var page by mutableStateOf(Page.Apps)
        private set

    /** A second screen holds the account and its saved profiles, so the pages here leave them out. */
    var twoScreens by mutableStateOf(false)
        private set

    private val pagesOnOneScreen = setupSteps(catalog, twoScreens = false)
    private val pagesBesideTheAccount = setupSteps(catalog, twoScreens = true)

    /** The pages of choosing, in order. */
    val steps: List<Step> get() = if (twoScreens) pagesBesideTheAccount else pagesOnOneScreen

    private var stepKey by mutableStateOf(Step.Account.key)

    /** The page that is up. */
    val step: Step get() = stepAfter(steps, stepKey)

    /** Its place among the pages, counted from 1. */
    val stepNumber: Int get() = steps.indexOfFirst { it.key == step.key } + 1
    val hasPreviousStep: Boolean get() = stepNumber > 1
    val hasNextStep: Boolean get() = stepNumber < steps.size

    /** The pages turn only while they are up: not under a run, nor under the
     *  sign-in or the saved profiles when those take the one screen. */
    private val pagesUp: Boolean get() = phase == Phase.Choosing && (twoScreens || page == Page.Apps)

    fun nextStep() {
        if (pagesUp && hasNextStep) stepKey = steps[stepNumber].key
    }

    fun previousStep() {
        if (pagesUp && hasPreviousStep) stepKey = steps[stepNumber - 2].key
    }

    /** A second screen came or went. The page stays, unless it was the account's
     *  and the second screen has it now. */
    fun screens(two: Boolean) {
        if (two == twoScreens) return
        twoScreens = two
        stepKey = step.key
    }

    var profiles by mutableStateOf<ProfilesState>(ProfilesState.Loading)
        private set

    /** The profile the choices came from, until it is dropped or the device signs out. */
    var loaded by mutableStateOf<ProfileRow?>(null)
        private set

    /** The loaded profile's Play Store apps of the person's own. */
    var ownStore by mutableStateOf(emptyList<CatalogApp>())
        private set

    /** The person's own projects for Obtainium to follow: a loaded profile's, and
     *  the ones pasted in here. */
    var links by mutableStateOf(emptyList<RepoLink>())
        private set

    /** What became of the last address pasted, when it was not added. */
    var linkNote by mutableStateOf<String?>(null)
        private set

    /** Add the project the copied address names. Nothing is typed. */
    fun pasteLink() {
        val pasted = graph.copied()?.trim().orEmpty()
        val link = parseRepoLink(pasted)
        linkNote = when {
            pasted.isEmpty() -> "Nothing is copied. Copy a project's address in your browser, then press Paste a link."
            link == null -> "Not a GitHub or GitLab project address: ${pasted.take(80)}"
            links.any { it.url.equals(link.url, ignoreCase = true) } -> "${link.author}/${link.name} is already in the list."
            else -> null
        }
        if (link != null && linkNote == null) {
            links = links + link
            edited()
        }
    }

    fun removeLink(url: String) {
        links = links.filterNot { it.url == url }
        linkNote = null
        edited()
    }

    /** Obtainium is one of the chosen apps, so it is there to follow the projects. */
    val obtainiumChosen: Boolean get() = catalog.obtainium?.app?.let { it in selected } == true

    /** Everywhere the account is signed in, read with the profiles. Empty when it couldn't be read. */
    var signIns by mutableStateOf(emptyList<SignInRow>())
        private set

    private var profilesJob: Job? = null

    /** What the person should know about the last sign-out, when it wasn't clean. */
    var accountNote by mutableStateOf<String?>(null)
        private set

    private var signInJob: Job? = null

    /** Signing in again while signed in, to get the saved files' keys from the phone. */
    private var scanning = false

    /** How setting Cocoon's backgrounds went in the last run; null when the run had none to set. */
    var backgrounds by mutableStateOf<Backgrounds?>(null)
        private set

    /** The last run left its settings for the person to start: Obtainium was
     *  still to install apps, and a setting for an app that isn't there is skipped. */
    var settingsHeld by mutableStateOf(false)
        private set

    /** The last run chose Azahar with the dual-screen layouts on, so its layout is one of the run's settings. */
    var azaharWanted by mutableStateOf(false)
        private set

    /** How setting Azahar's layout went in the last run; null when it wasn't tried. */
    var azaharLayout by mutableStateOf<AzaharLayout?>(null)
        private set

    /** One of the run's settings is being made. */
    val settingsWorking: Boolean
        get() = backgrounds == Backgrounds.Working || azaharLayout == AzaharLayout.Working

    /** A finished run has settings this device makes itself, so its last step is offered. */
    val settingsStep: Boolean get() = phase == Phase.Done && (pictures != null || azaharWanted)

    /** The run's settings are all made. */
    private val settingsDone: Boolean
        get() = (pictures == null || backgrounds is Backgrounds.Done) &&
            (!azaharWanted || azaharLayout is AzaharLayout.Done)

    /** What the finished run leaves to the person, in the order to do it:
     *  Obtainium's apps, the settings that wait on them, then the Play Store's. */
    val finishSteps: List<FinishState>
        get() {
            if (phase != Phase.Done) return emptyList()
            return buildList {
                if (obtainiumCount > 0) {
                    val done = obtainiumStepDone(forObtainium.size, obtainiumInstalled, obtainiumOpened)
                    add(FinishState(FinishStep.Obtainium, done))
                }
                if (settingsStep) add(FinishState(FinishStep.Settings, settingsDone))
                if (storeApps.isNotEmpty()) add(FinishState(FinishStep.PlayStore, storeLeft.isEmpty()))
            }
        }

    /** Make the run's settings: only ever from its own button, as often as it takes. */
    fun updateSettings() {
        if (!settingsStep || settingsWorking) return
        val choices = pictures
        settingsHeld = false
        viewModelScope.launch { makeSettings(choices) }
    }

    /** The settings this device makes itself: Cocoon's backgrounds, then Azahar's layout. */
    private suspend fun makeSettings(pictures: AndroidChoices?) {
        if (pictures != null) setBackgrounds(pictures)
        if (azaharWanted) setAzahar()
    }

    private suspend fun setAzahar() {
        val pkg = catalog.app(AZAHAR_APP)?.android?.packageFor(facts.abis) ?: return
        azaharLayout = AzaharLayout.Working
        azaharLayout = try {
            // Looking through the folders and writing is kept off the screen's thread.
            withContext(Dispatchers.Default) { setAzaharLayout(graph.azahar, pkg) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // Something bootible didn't expect: said, and left for another try.
            AzaharLayout.Skipped("bootible couldn't finish this: ${e.message ?: e.javaClass.simpleName}. Try again.")
        }
    }

    /** Why the device's own settings didn't open, when they didn't. */
    var settingsProblem by mutableStateOf<String?>(null)
        private set

    /** This is an AYN handheld, whose own settings hold the controller, performance and fan choices. */
    val aynSettings: Boolean get() = facts.vendor == "ayn"

    /** Open the device's own settings where a choice is made by hand. */
    fun openSettings(screen: SettingsScreen) {
        settingsProblem = if (graph.settings.open(screen)) {
            null
        } else {
            "This device has no settings screen for that. The bootible app on a PC can set it over the USB cable."
        }
    }

    /** Show a code and wait for the phone. Also "Try again" after one that ended. */
    fun startSignIn() {
        if (phase != Phase.Choosing) return
        if (accountState is SignInState.SignedIn && !scanning) return
        signInJob?.cancel()
        accountNote = null
        page = Page.SignIn
        signInJob = viewModelScope.launch {
            val approved = signIn(graph.account, deviceName, System::currentTimeMillis, { accountState = it })
                ?: return@launch
            val before = graph.tokens.load()
            graph.tokens.save(approved.token)
            // The sign-in this one replaces is ended, so the account lists this device once.
            if (before != null) viewModelScope.launch { graph.account.signOut(before.token) }
            accountState = SignInState.Finishing
            val files = collectFiles(graph.account, approved, System::currentTimeMillis)
            if (files.isNotEmpty()) graph.tokens.save(approved.token.copy(files = files))
            signedIn(gotFiles = files.isNotEmpty())
        }
    }

    /** The sign-in is over: on to the saved profiles, or back to the apps after a scan for files. */
    private fun signedIn(gotFiles: Boolean) {
        val token = graph.tokens.load() ?: return
        accountState = SignInState.SignedIn(token.email)
        keptNames = keptNamesNow()
        if (!scanning) return showProfiles()
        scanning = false
        page = Page.Apps
        accountNote = if (gotFiles) FILES_HERE else FILES_NOT_SENT
    }

    /** Stop waiting for the phone to send the saved files. The device stays signed in. */
    private fun continueWithoutFiles() {
        signInJob?.cancel()
        signInJob = null
        signedIn(gotFiles = false)
    }

    /** Sign in again to get the saved files' keys: the way out of a run whose
     *  backgrounds were skipped for want of them. */
    fun scanForFiles() {
        if (phase == Phase.Running) return
        phase = Phase.Choosing
        scanning = true
        startSignIn()
    }

    /** The Settings screen where the person lets bootible write in Cocoon's folder. */
    fun filesAccessIntent() = graph.filesAccess()

    /** Back from Settings: what only waited on file access is done now. */
    fun refreshFilesAccess() {
        if (phase == Phase.Running || graph.cocoon.allowed() != true) return
        val fix = (backgrounds as? Backgrounds.Skipped)?.fix
        // Back from Cocoon too: once it has made its folder, the pictures can go in.
        val ready = fix == BackgroundsFix.AllowFiles || (fix == BackgroundsFix.OpenCocoon && graph.cocoon.themesExist())
        val pictures = loaded?.choices?.takeIf { ready }
        val azahar = (azaharLayout as? AzaharLayout.Skipped)?.fix == BackgroundsFix.AllowFiles
        if (pictures == null && !azahar) return
        viewModelScope.launch {
            if (pictures != null) setBackgrounds(pictures)
            if (azahar) setAzahar()
        }
    }

    /** Cocoon's package on this device; null when this catalog has no Cocoon. */
    private val cocoonPackage: String? get() = catalog.app("cocoon")?.android?.packageFor(facts.abis)

    /** Open Cocoon for the person to finish its setup: only ever from its own button. */
    fun openCocoon() {
        val pkg = cocoonPackage ?: return
        if (!graph.openApp(pkg)) backgrounds = Backgrounds.Skipped(BACKGROUNDS_OPEN_COCOON_YOURSELF)
    }

    /** The loaded profile's choices, when this device can set its Cocoon pictures itself. */
    val pictures: AndroidChoices? get() = loaded?.choices?.takeIf { setsBackgroundsHere(it, catalog) }

    /** Set the backgrounds without installing anything: from the Personalise page. */
    fun setBackgroundsNow() {
        val choices = pictures ?: return
        if (phase != Phase.Choosing || backgrounds == Backgrounds.Working) return
        viewModelScope.launch { setBackgrounds(choices) }
    }

    private suspend fun setBackgrounds(choices: AndroidChoices) {
        val token = graph.tokens.load() ?: return
        backgrounds = Backgrounds.Working
        val cocoonInstalled = cocoonPackage?.let { graph.installed.versionOf(it) != null } == true
        // Opening the pictures and writing them is kept off the screen's thread.
        val outcome = try {
            withContext(Dispatchers.Default) {
                setCocoonBackgrounds(choices.cocoonTopFile, choices.cocoonBottomFile, token, graph.account, graph.cocoon, cocoonInstalled)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // Something bootible didn't expect: said, and left for another try.
            Backgrounds.Skipped("bootible couldn't finish this: ${e.message ?: e.javaClass.simpleName}. Try again.")
        }
        if (outcome == Backgrounds.SignedOut) {
            backgrounds = null
            signedOutElsewhere()
        } else {
            backgrounds = outcome
        }
    }

    /** The list of saved profiles, read again each time it is opened. */
    fun showProfiles() {
        val token = graph.tokens.load()
        if (phase != Phase.Choosing || token == null) return
        page = Page.Profiles
        profiles = ProfilesState.Loading
        signIns = emptyList()
        profilesJob?.cancel()
        profilesJob = viewModelScope.launch {
            when (val list = graph.account.profiles(token.token)) {
                Fetched.SignedOut -> signedOutElsewhere()
                Fetched.Failed -> profiles = ProfilesState.Failed
                is Fetched.Ok -> {
                    // The list names no device, so each profile is read for its own.
                    val rows = mutableListOf<ProfileRow>()
                    for (summary in list.value) {
                        when (val one = graph.account.profile(token.token, summary.id)) {
                            Fetched.SignedOut -> return@launch signedOutElsewhere()
                            Fetched.Failed -> rows += ProfileRow(summary.id, summary.name, null, null, emptyList(), summary.updatedAt)
                            is Fetched.Ok -> rows += row(one.value, summary.updatedAt)
                        }
                    }
                    profiles = ProfilesState.Listed(rows)
                    when (val answer = graph.account.signIns(token.token)) {
                        Fetched.SignedOut -> signedOutElsewhere()
                        Fetched.Failed -> Unit
                        is Fetched.Ok -> signIns = answer.value
                    }
                }
            }
        }
    }

    private fun row(profile: SavedProfile, updatedAt: Long): ProfileRow {
        val fit = profileFit(profile.deviceId, catalog, device)
        val choices = if (fit.usable) readChoices(profile.ui, catalog) else null
        return ProfileRow(profile.id, profile.name, fit, choices, choices?.let { needsPc(it, catalog) }.orEmpty(), updatedAt, profile)
    }

    /** The account ended this device's sign-in: say so, and offer the QR code again. */
    private fun signedOutElsewhere() {
        graph.tokens.clear()
        accountState = SignInState.SignedOut
        keptNames = emptyMap()
        signIns = emptyList()
        dropProfile()
        page = Page.Apps
        accountNote = SIGNED_OUT_ELSEWHERE
    }

    /** Back from the saved profiles to the app list, with the choices as they were. */
    fun closeProfiles() {
        profilesJob?.cancel()
        profilesJob = null
        if (page == Page.Profiles) page = Page.Apps
    }

    /** Tick what the profile chose. Nothing installs until Install is pressed. */
    fun loadProfile(id: String) {
        val row = (profiles as? ProfilesState.Listed)?.rows?.firstOrNull { it.id == id } ?: return
        val choices = row.choices?.takeIf { row.usable } ?: return
        use(row, choices)
        page = Page.Apps
    }

    /** Make a profile's choices the ones on the pages. */
    private fun use(row: ProfileRow, choices: AndroidChoices) {
        loaded = row
        keepLoaded()
        ownStore = choices.storeApps.map { it.asCatalogApp() }
        links = choices.obtainiumLinks
        linkNote = null
        seedObtainium = choices.obtainiumSeed
        options = choices.options
        backgrounds = null
        choose(choices.apps.toSet())
        saveState = SaveState.Idle
    }

    /** Keep the profile in use on the device, so it is still the one in use
     *  after Android closes bootible. */
    private fun keepLoaded() {
        graph.loadedProfile.save(loaded?.let { row -> row.saved?.let { KeptProfile(it, row.updatedAt) } })
    }

    /** Stop using the loaded profile. The ticks stay; what was only in the profile goes. */
    fun dropProfile() {
        loaded = null
        keepLoaded()
        ownStore = emptyList()
        links = emptyList()
        linkNote = null
        backgrounds = null
        saveState = SaveState.Idle
        keepPending(storePending intersect selected)
    }

    /** The settings a saved profile carries for the bootible app on a PC to set. */
    var options by mutableStateOf(Options())
        private set

    fun change(options: Options) {
        if (phase != Phase.Choosing) return
        this.options = options
        edited()
    }

    /** The chosen apps that need Android's child-process limit off, whatever its tick says. */
    val childProcessNeededBy: List<String>
        get() = catalog.apps.filter { it.id in selected && it.id in catalog.childProcessApps }.map { it.name }

    /** The ticked apps, in the catalog's order. */
    private val tickedIds: List<String> get() = catalog.apps.filter { it.id in selected }.map { it.id }

    /** A profile's choices as they stand on the pages now. */
    private fun current(base: AndroidChoices): AndroidChoices =
        base.with(options).copy(apps = tickedIds, obtainiumSeed = seedObtainium, obtainiumLinks = links)

    var saveState by mutableStateOf<SaveState>(SaveState.Idle)
        private set

    private var saveJob: Job? = null

    /** Something chosen changed, so what was saved is no longer what is on the pages. */
    private fun edited() {
        if (saveState is SaveState.Kept) saveState = SaveState.Idle
    }

    val signedIn: Boolean get() = accountState is SignInState.SignedIn

    /** The loaded profile, when changes can be saved over it. */
    val savable: ProfileRow? get() = loaded?.takeIf { it.usable && it.saved != null }

    /** The device a new profile is for: the loaded profile's, else this one when bootible knows it. */
    private val newDeviceId: String? get() = savable?.saved?.deviceId ?: device?.id

    val canSaveNew: Boolean get() = newDeviceId != null

    /** Names offered for a new profile: none the account already uses, as far as its list was read. */
    val newNames: List<String>
        get() = suggestNames(
            loaded?.name,
            deviceName,
            (profiles as? ProfilesState.Listed)?.rows?.map { it.name }.orEmpty(),
            LocalDate.now().format(NAME_DAY),
        )

    private fun uiNow(base: JsonObject?): JsonObject =
        savedUi(base, tickedIds, loaded?.choices?.missing.orEmpty(), options, seedObtainium, links)

    /** Put the choices in the loaded profile, if the account's copy is still the one loaded. */
    fun saveChanges() {
        val was = savable?.saved ?: return
        save(ProfileSave(was.id, was.name, uiNow(was.ui), was.version, null), was.deviceId)
    }

    /** Keep the choices as a new profile under one of the offered names. */
    fun saveAsNew(name: String) {
        val deviceId = newDeviceId ?: return
        save(ProfileSave(UUID.randomUUID().toString(), name, uiNow(savable?.saved?.ui), null, deviceId), deviceId)
    }

    private fun save(save: ProfileSave, deviceId: String?) {
        val token = graph.tokens.load() ?: return
        if (phase != Phase.Choosing || saveState is SaveState.Working) return
        saveState = SaveState.Working("Saving")
        saveJob = viewModelScope.launch {
            when (val answer = graph.account.saveProfile(token.token, save)) {
                is Saved.Ok -> {
                    showSaved(row(SavedProfile(save.id, save.name, deviceId, answer.version, save.ui), System.currentTimeMillis()))
                    saveState = SaveState.Kept(save.name)
                }
                Saved.Changed -> saveState = SaveState.Conflict
                Saved.Gone -> saveState = SaveState.Problem(SAVE_GONE)
                Saved.NotAllowed -> saveState = SaveState.Problem(SAVE_NOT_ALLOWED)
                Saved.Failed -> saveState = SaveState.Problem(SAVE_FAILED)
                // A server from before handhelds could save refuses the same way, so
                // ask it something it has always answered before signing out here.
                Saved.SignedOut ->
                    if (graph.account.profiles(token.token) == Fetched.SignedOut) {
                        saveState = SaveState.Idle
                        signedOutElsewhere()
                    } else {
                        saveState = SaveState.Problem(SAVE_FAILED)
                    }
            }
        }
    }

    /** The profile in use is this one now, and the list of saved profiles has it first. */
    private fun showSaved(row: ProfileRow) {
        loaded = row
        keepLoaded()
        (profiles as? ProfilesState.Listed)?.let { listed ->
            profiles = ProfilesState.Listed(listOf(row) + listed.rows.filterNot { it.id == row.id })
        }
    }

    /** After a save found the account's copy changed: take that copy's choices. */
    fun loadNewer() {
        val id = loaded?.id ?: return
        val token = graph.tokens.load() ?: return
        if (saveState != SaveState.Conflict) return
        saveState = SaveState.Working("Loading the newer one")
        saveJob = viewModelScope.launch {
            when (val one = graph.account.profile(token.token, id)) {
                Fetched.SignedOut -> {
                    saveState = SaveState.Idle
                    signedOutElsewhere()
                }
                Fetched.Failed -> saveState = SaveState.Problem(LOAD_NEWER_FAILED)
                is Fetched.Ok -> {
                    val row = row(one.value, System.currentTimeMillis())
                    val choices = row.choices?.takeIf { row.usable }
                    if (choices == null) {
                        saveState = SaveState.Problem(LOAD_NEWER_FAILED)
                    } else {
                        use(row, choices)
                        showSaved(row)
                    }
                }
            }
        }
    }

    /** What a run leaves out of the loaded profile: the PC's steps, and apps this
     *  version of bootible does not have. */
    val leftovers: List<Leftover>
        get() {
            val choices = loaded?.choices ?: return emptyList()
            return needsPc(current(choices), catalog).map { Leftover("pc:$it", it, NEEDS_PC) } +
                choices.missing.map { Leftover("missing:$it", it, NOT_IN_THIS_VERSION) }
        }

    /** Leave the sign-in page. A code still waiting is dropped: it runs out by
     *  itself. Once the phone has said yes, leaving only gives up on the files. */
    fun cancelSignIn() {
        if (accountState == SignInState.Finishing) return continueWithoutFiles()
        signInJob?.cancel()
        signInJob = null
        scanning = false
        if (page == Page.SignIn) page = Page.Apps
        // A scan that was backed out of leaves the device signed in as it was.
        accountState = graph.tokens.load()?.let { SignInState.SignedIn(it.email) } ?: SignInState.SignedOut
    }

    /** Sign this device out. It is signed out here whatever the server says. */
    fun signOut() {
        val token = graph.tokens.load()
        graph.tokens.clear()
        accountState = SignInState.SignedOut
        keptNames = emptyMap()
        accountNote = null
        scanning = false
        signIns = emptyList()
        closeProfiles()
        dropProfile()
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

    /** The ticked apps, then the loaded profile's own Play Store apps. */
    val chosenApps: List<CatalogApp> get() = catalog.apps.filter { it.id in selected } + ownStore

    /** A catalog app, or one of the loaded profile's own, by id. */
    private fun known(id: String): CatalogApp? = catalog.app(id) ?: ownStore.firstOrNull { it.id == id }

    /** Something chosen installs from an APK (a download, or a file brought for an
     *  app bootible can't download), which needs Android's OK first. */
    val needsInstallPermission: Boolean
        get() = !canInstall && chosenApps.any {
            when (it.android.source) {
                is Source.Play -> false
                is Source.Byo -> broughtFile(it) != null
                else -> true
            }
        }

    /** Where the run gets the APK of an app bootible can't download: the file
     *  chosen on this device, else the one the account keeps. Null for neither. */
    private fun broughtFile(app: CatalogApp): String? =
        (apkChoices[app.id] as? ApkChoice.Ready)?.address ?: accountApk(app)?.let { accountApkAddress(app.id) }

    /** The file chosen for each app bootible can't download, by app id. */
    val apkChoices = mutableStateMapOf<String, ApkChoice>()

    /** The app Choose APK… was pressed for, while Android's file picker is up. */
    private var apkWanted: String? = null

    fun wantApk(id: String) {
        apkWanted = id
    }

    /** What the file picker answered: an address, or null when it was closed with
     *  nothing chosen, which leaves the choice as it was. */
    fun apkChosen(address: String?) {
        val app = apkWanted?.let(::known)
        apkWanted = null
        if (app == null || address == null) return
        val pkg = app.android.packageFor(facts.abis)
        apkChoices[app.id] = ApkChoice.Checking
        viewModelScope.launch {
            // Read once now so a wrong file is said here, not after the run.
            val read = graph.downloader.download(address, pkg) { }
            if (read is Download.Done) read.file.delete()
            apkChoices[app.id] = judgeChosenApk(app.name, pkg, address, graph.fileNames.nameOf(address), read)
        }
    }

    /** The device has nothing that can show its files. */
    fun noFilePicker() {
        val id = apkWanted ?: return
        apkWanted = null
        apkChoices[id] = ApkChoice.Wrong("This device has no file picker. Install it from the bootible app on a PC.")
    }

    fun toggle(id: String) = choose(if (id in selected) selected - id else selected + id)

    /** On one page: tick what bootible recommends there, and nothing else on it. */
    fun chooseRecommended(group: CatalogGroup) {
        val ids = group.apps.map { it.id }.toSet()
        choose(selected - ids + (ids intersect defaults))
    }

    /** Untick every app on one page. */
    fun chooseNone(group: CatalogGroup) = choose(selected - group.apps.map { it.id }.toSet())

    /** How many of a page's apps are ticked. */
    fun chosenIn(group: CatalogGroup): Int = group.apps.count { it.id in selected }

    /** The page Obtainium is on, by its heading. */
    val obtainiumPage: String?
        get() = catalog.obtainium?.let { o -> catalog.groups.firstOrNull { g -> g.apps.any { it.id == o.app } }?.label }

    /** Unticking an app takes the apps under it off too. */
    private fun choose(ids: Set<String>) {
        val settled = catalog.settle(ids)
        if (settled != selected) edited()
        selected = settled
        keepPending(storePending intersect (settled + ownStore.map { it.id }))
    }

    fun toggleObtainiumSeed() {
        seedObtainium = !seedObtainium
        edited()
    }

    /** What Obtainium is handed once a run is over: the apps chosen for it that
     *  Obtainium can follow. Nothing while the setting is off, when Obtainium was
     *  not chosen or is not on the device, or when it would be handed only itself. */
    private fun handover(): List<ObtainiumApp> {
        val obtainium = catalog.obtainium ?: return emptyList()
        if (phase != Phase.Done || !seedObtainium || handed.none { it.id == obtainium.app }) return emptyList()
        if (graph.installed.versionOf(obtainium.packageName) == null) return emptyList()
        val list = obtainiumHandover(handed, handedLinks, facts.abis)
        return if (list.any { it.id != obtainium.packageName }) list else emptyList()
    }

    /** Obtainium's id in the catalog when it installs the chosen apps it follows:
     *  its setting is on and it is one of the chosen apps. */
    private fun obtainiumInstalls(): String? =
        catalog.obtainium?.app?.takeIf { seedObtainium && it in selected }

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

    /** Count the apps left for Obtainium that are installed now. */
    private fun refreshObtainium() {
        obtainiumInstalled = forObtainium.count(::has)
    }

    /** Take what is installed now off what is left. */
    private fun refreshStore() {
        keepPending(storePending.filter { id -> known(id)?.let { !has(it) } == true }.toSet())
    }

    /** bootible is in front: look for finished installs now, and again while it
     *  stays there (the Play Store carries on downloading behind it). */
    fun resumed() {
        storeWatch?.cancel()
        storeWatch = viewModelScope.launch {
            while (true) {
                refreshStore()
                refreshObtainium()
                delay(STORE_CHECK_EVERY_MS)
            }
        }
        promptWatch?.cancel()
        promptWatch = viewModelScope.launch {
            delay(PROMPT_ANSWER_MS)
            if (!graph.prompt.waiting()) return@launch
            // Only for an app of a run: bootible's own update is offered again from its bar.
            val app = runOrder.firstOrNull { statuses[it.id] == AppStatus.Installing }
            if (phase == Phase.Running && app != null) promptClosedFor = app.name
        }
    }

    fun paused() {
        storeWatch?.cancel()
        storeWatch = null
        promptWatch?.cancel()
        promptWatch = null
        promptClosedFor = null
    }

    /** Show Android's install prompt again. It covers bootible, which takes the
     *  offer away until bootible is back in front. */
    fun askAgain() = graph.prompt.askAgain()

    /** Leave the app whose prompt was closed, and carry on with the rest. */
    fun skipPrompt() {
        promptClosedFor = null
        graph.prompt.skip()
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
        handedLinks = emptyList()
        forObtainium = emptyList()
        backgrounds = null
        azaharLayout = null
        azaharWanted = false
        settingsHeld = false
        listStoreApps((catalog.apps + ownStore).filter { it.id in storePending })
        phase = Phase.Done
    }

    fun refreshPermission() {
        canInstall = graph.permission.granted()
    }

    fun permissionIntent() = graph.permission.settingsIntent()

    fun start() {
        if (phase == Phase.Running || chosenApps.isEmpty()) return
        val viaObtainium = obtainiumInstalls()
        val jobs = planJobs(chosenApps, facts.abis, viaObtainium)
        forObtainium = chosenApps.filter { leftToObtainium(it, viaObtainium) }
        runOrder = jobs.map { it.app }
        statuses.clear()
        jobs.forEach { statuses[it.app.id] = AppStatus.Waiting }
        handed = chosenApps
        handedLinks = links
        obtainiumOpened = false
        obtainiumProblem = null
        refreshObtainium()
        listStoreApps(chosenApps.filter(::isStoreApp))
        keepPending(storeApps.filterNot(::has).map { it.id }.toSet())
        // A loaded profile whose pictures the account keeps has its backgrounds set
        // after the apps. When Obtainium still has apps to install, that waits for
        // the person: Update settings, once Obtainium has finished.
        val pictures = this.pictures
        val hold = forObtainium.isNotEmpty()
        backgrounds = null
        azaharLayout = null
        azaharWanted = options.dualScreenPresets && chosenApps.any { it.id == AZAHAR_APP }
        settingsHeld = false
        if (jobs.isEmpty() && pictures == null && !azaharWanted) {
            phase = Phase.Done
            return
        }
        phase = Phase.Running
        job = viewModelScope.launch {
            if (jobs.isNotEmpty()) {
                val brought = chosenApps.mapNotNull { app -> broughtFile(app)?.let { app.id to it } }.toMap()
                graph.runner().run(jobs, facts.abis, brought = brought) { id, status ->
                    // A late progress report after Stop must not undo the skip.
                    if (phase == Phase.Running) statuses[id] = status
                    if (status.finished) promptClosedFor = null
                }
            }
            if (pictures != null || azaharWanted) {
                if (hold) settingsHeld = true else makeSettings(pictures)
            }
            phase = Phase.Done
        }
    }

    /** Stop now: whatever hasn't finished is skipped. */
    fun stop() {
        if (phase != Phase.Running) return
        job?.cancel()
        job = null
        promptClosedFor = null
        for (app in runOrder) {
            if (statuses[app.id]?.finished != true) statuses[app.id] = AppStatus.Skipped("Stopped before it finished")
        }
        if (backgrounds == Backgrounds.Working) backgrounds = null
        if (azaharLayout == AzaharLayout.Working) azaharLayout = null
        // Stopped before the settings were made: they are still there to start.
        if (backgrounds == null && azaharLayout == null && (pictures != null || azaharWanted)) settingsHeld = true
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
            skipped = all.count { it is AppStatus.Skipped } + leftovers.size,
            failed = all.count { it is AppStatus.Failed },
            left = all.count { !it.finished },
            store = storeApps.size,
            obtainium = forObtainium.size,
        )
    }

    init {
        // The profile in use when bootible was last open is in use again, with
        // what was left of its Play Store list (its own apps are known only now).
        val kept = graph.loadedProfile.load()
        if (kept != null && graph.tokens.load() == null) {
            graph.loadedProfile.save(null)
        } else if (kept != null) {
            val row = row(kept.profile, kept.updatedAt)
            val choices = row.choices?.takeIf { row.usable }
            if (choices != null) {
                val left = graph.pendingStoreApps.load()
                use(row, choices)
                val chosen = chosenApps.map { it.id }.toSet()
                keepPending(left.filter { id -> id in chosen && known(id)?.let { isStoreApp(it) && !has(it) } == true }.toSet())
            }
        }
    }

    /** `store` and `obtainium`: the chosen apps the Play Store and Obtainium
     *  install, which a run only lists. */
    data class Counts(val installed: Int, val skipped: Int, val failed: Int, val left: Int, val store: Int, val obtainium: Int)
}
