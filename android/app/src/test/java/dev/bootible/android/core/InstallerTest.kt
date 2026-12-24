package dev.bootible.android.core

import java.io.File
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class InstallerTest {
    private fun app(
        id: String,
        source: Source,
        pkg: String = "pkg.$id",
        abiPackages: Map<String, String> = emptyMap(),
        playPackage: String? = null,
    ) = CatalogApp(id = id, name = id.uppercase(), android = AndroidInstall(pkg, source, abiPackages, playPackage))

    private val github = Source.Github("o/r", """^app\.apk$""")

    /** Fakes for every port, recording what was asked of them. */
    private class Fakes {
        val installed = mutableMapOf<String, InstalledVersion>()
        var resolution: (String) -> Resolution = { Resolution.Found("https://x/$it.apk", versionName = "v2.0.0") }
        var download: (String) -> Download = { pkg ->
            Download.Done(File.createTempFile("bootible", ".apk"), ArchiveInfo(pkg, 200, "2.0.0"))
        }
        var installResult: InstallResult = InstallResult.Success
        val installedFiles = mutableListOf<String>()
        val downloads = mutableListOf<String>()
        /** The downloads read so far: the version code by app and exact file. */
        val read = mutableMapOf<Pair<String, String>, Long>()
        /** What tells the file at an address from a later one there; none by default. */
        val stamps = mutableMapOf<String, String>()

        fun runner() = InstallRunner(
            installed = { installed[it] },
            resolver = { _, pkg, _ -> resolution(pkg) },
            downloader = object : Downloader {
                override suspend fun download(url: String, pkg: String, onProgress: (Float?) -> Unit): Download {
                    downloads += url
                    onProgress(0.5f)
                    return this@Fakes.download(pkg)
                }

                override suspend fun stampOf(address: String): String? = stamps[address]
            },
            installer = { _, pkg ->
                installedFiles += pkg
                if (installResult == InstallResult.Success) installed[pkg] = InstalledVersion(200, "2.0.0")
                installResult
            },
            known = object : KnownDownloads {
                override fun codeOf(pkg: String, file: String) = read[pkg to file]

                override fun remember(pkg: String, file: String, code: Long) {
                    read[pkg to file] = code
                }
            },
        )
    }

    private suspend fun run(
        f: Fakes,
        apps: List<CatalogApp>,
        abis: List<String> = listOf("arm64-v8a"),
        stopped: () -> Boolean = { false },
        brought: Map<String, String> = emptyMap(),
    ): List<Pair<String, AppStatus>> {
        val log = mutableListOf<Pair<String, AppStatus>>()
        f.runner().run(planJobs(apps, abis), abis, stopped, brought) { id, s -> log += id to s }
        return log
    }

    private fun List<Pair<String, AppStatus>>.final(id: String) = last { it.first == id }.second

    @Test
    fun installsADownloadAndReportsEachStep() = runTest {
        val f = Fakes()
        val log = run(f, listOf(app("a", github)))
        assertEquals(
            listOf(AppStatus.Checking, AppStatus.Downloading(null), AppStatus.Downloading(0.5f), AppStatus.Installing),
            log.map { it.second }.dropLast(1),
        )
        assertTrue(log.final("a") is AppStatus.Installed)
        assertEquals(listOf("pkg.a"), f.installedFiles)
    }

    @Test
    fun skipsWithoutDownloadingWhenTheInstalledVersionMatchesTheRelease() = runTest {
        val f = Fakes()
        f.installed["pkg.a"] = InstalledVersion(150, "2.0.0")
        val status = run(f, listOf(app("a", github))).final("a")
        assertTrue(status is AppStatus.Skipped)
        assertTrue((status as AppStatus.Skipped).reason.contains("version 2.0.0"))
        assertTrue(f.downloads.isEmpty())
    }

    @Test
    fun skipsAfterDownloadingWhenTheApkIsNotNewer() = runTest {
        val f = Fakes()
        f.resolution = { Resolution.Found("https://x/$it.apk", versionName = "nightly") }
        f.installed["pkg.a"] = InstalledVersion(200, "2.0.0-dev")
        val status = run(f, listOf(app("a", github))).final("a")
        assertTrue(status is AppStatus.Skipped)
        assertEquals(1, f.downloads.size)
        assertTrue(f.installedFiles.isEmpty())
    }

    /** A release whose name can't be compared with the installed version. */
    private fun named(tag: String, stamp: String?): (String) -> Resolution =
        { Resolution.Found("https://x/$it.apk", versionName = tag, stamp = stamp) }

    @Test
    fun aDownloadAlreadyReadIsNotFetchedAgainToBeSkipped() = runTest {
        val f = Fakes()
        f.resolution = named("nightly", "7 2026-12-01")
        f.installed["pkg.a"] = InstalledVersion(200, "2.0.0")
        // The first run has to download it to learn what it is.
        assertTrue(run(f, listOf(app("a", github))).final("a") is AppStatus.Skipped)
        assertEquals(1, f.downloads.size)
        // The second knows.
        val again = run(f, listOf(app("a", github)))
        assertEquals(AppStatus.Skipped("Already installed (version 2.0.0), the same or newer"), again.final("a"))
        assertEquals(1, f.downloads.size)
        assertEquals(listOf<AppStatus>(AppStatus.Checking), again.map { it.second }.dropLast(1))
    }

    @Test
    fun anInstalledDownloadIsNotFetchedAgainOnTheNextRun() = runTest {
        val f = Fakes()
        f.resolution = named("nightly", "7 2026-12-01")
        assertTrue(run(f, listOf(app("a", github))).final("a") is AppStatus.Installed)
        assertTrue(run(f, listOf(app("a", github))).final("a") is AppStatus.Skipped)
        assertEquals(1, f.downloads.size)
    }

    @Test
    fun aLaterUploadUnderTheSameNameIsDownloaded() = runTest {
        val f = Fakes()
        f.resolution = named("nightly", "7 2026-12-01")
        f.installed["pkg.a"] = InstalledVersion(200, "2.0.0")
        run(f, listOf(app("a", github)))
        f.resolution = named("nightly", "8 2026-12-02")
        run(f, listOf(app("a", github)))
        assertEquals(2, f.downloads.size)
    }

    @Test
    fun aDownloadTheSourceCannotTellApartIsAlwaysRead() = runTest {
        val f = Fakes()
        f.resolution = named("nightly", null)
        f.installed["pkg.a"] = InstalledVersion(200, "2.0.0")
        run(f, listOf(app("a", github)))
        run(f, listOf(app("a", github)))
        assertEquals(2, f.downloads.size)
    }

    @Test
    fun anAppRemovedSinceIsInstalledAgain() = runTest {
        val f = Fakes()
        f.resolution = named("nightly", "7 2026-12-01")
        run(f, listOf(app("a", github)))
        f.installed.remove("pkg.a")
        assertTrue(run(f, listOf(app("a", github))).final("a") is AppStatus.Installed)
        assertEquals(2, f.downloads.size)
    }

    @Test
    fun updatesAnOlderInstalledCopy() = runTest {
        val f = Fakes()
        f.installed["pkg.a"] = InstalledVersion(100, "1.0.0")
        assertTrue(run(f, listOf(app("a", github))).final("a") is AppStatus.Installed)
    }

    @Test
    fun comparesFdroidsVersionCodeBeforeDownloading() = runTest {
        val f = Fakes()
        f.resolution = { Resolution.Found("https://f/$it.apk", versionCode = 300) }
        f.installed["pkg.a"] = InstalledVersion(300, "3")
        assertTrue(run(f, listOf(app("a", Source.Fdroid))).final("a") is AppStatus.Skipped)
        assertTrue(f.downloads.isEmpty())
    }

    @Test
    fun couldNotCheckIsASkipNotAFailure() = runTest {
        val f = Fakes()
        f.resolution = { Resolution.Unavailable("Couldn't reach the download site") }
        assertEquals(AppStatus.Skipped("Couldn't reach the download site"), run(f, listOf(app("a", github))).final("a"))
        f.resolution = { Resolution.Found("https://x/$it.apk") }
        f.download = { Download.Unreachable("Couldn't connect") }
        assertEquals(AppStatus.Skipped("Couldn't connect"), run(f, listOf(app("a", github))).final("a"))
    }

    @Test
    fun aBrokenDownloadIsAFailure() = runTest {
        val f = Fakes()
        f.download = { Download.Broken("The download server answered 404") }
        assertEquals(AppStatus.Failed("The download server answered 404"), run(f, listOf(app("a", github))).final("a"))
        f.download = { Download.Done(File.createTempFile("bootible", ".apk"), null) }
        assertTrue(run(f, listOf(app("a", github))).final("a") is AppStatus.Failed)
        f.download = { Download.Done(File.createTempFile("bootible", ".apk"), ArchiveInfo("other.app", 1, "1")) }
        assertTrue(run(f, listOf(app("a", github))).final("a") is AppStatus.Failed)
    }

    @Test
    fun theInstallersAnswerDecidesTheOutcome() = runTest {
        val f = Fakes()
        f.installResult = InstallResult.Skip("Not installed: the install was cancelled")
        assertEquals(AppStatus.Skipped("Not installed: the install was cancelled"), run(f, listOf(app("a", github))).final("a"))
        f.installResult = InstallResult.Fail("Not enough space on this device")
        assertEquals(AppStatus.Failed("Not enough space on this device"), run(f, listOf(app("b", github))).final("b"))
    }

    @Test
    fun deletesTheDownloadAfterwards() = runTest {
        val f = Fakes()
        val file = File.createTempFile("bootible", ".apk")
        f.download = { Download.Done(file, ArchiveInfo(it, 200, "2")) }
        run(f, listOf(app("a", github)))
        assertFalse(file.exists())
    }

    @Test
    fun playStoreAppsAreNotPartOfARun() = runTest {
        val log = run(Fakes(), listOf(app("store", Source.Play), app("a", github)))
        assertEquals(listOf("a"), log.map { it.first }.distinct())
    }

    @Test
    fun aCopyThePlayStoreInstalledIsLeftToIt() = runTest {
        val f = Fakes()
        f.installed["pkg.a"] = InstalledVersion(100, "1.0.0", fromPlay = true)
        assertEquals(
            AppStatus.Skipped("Already installed (version 1.0.0); the Play Store keeps it up to date"),
            run(f, listOf(app("a", github))).final("a"),
        )
        assertTrue(f.downloads.isEmpty())
    }

    @Test
    fun aPlayStoreCopyUnderAnotherPackageCountsAsInstalled() = runTest {
        val f = Fakes()
        val telegram = app("t", Source.Url("https://t/apk"), "pkg.t.web", playPackage = "pkg.t")
        assertTrue(run(f, listOf(telegram)).final("t") is AppStatus.Installed)
        f.installed.clear()
        f.installed["pkg.t"] = InstalledVersion(5, "5.0")
        f.downloads.clear()
        assertTrue(run(f, listOf(telegram)).final("t") is AppStatus.Skipped)
        assertTrue(f.downloads.isEmpty())
    }

    @Test
    fun aSoldAppIsSkippedWithWhereToGetIt() = runTest {
        val status = run(Fakes(), listOf(app("jump", Source.Byo("https://shop")))).final("jump")
        assertEquals(AppStatus.Skipped("Sold by its maker: get it from https://shop"), status)
    }

    @Test
    fun aSoldAppInstallsFromTheFileThePersonChose() = runTest {
        val f = Fakes()
        val log = run(f, listOf(app("jump", Source.Byo("https://shop"))), brought = mapOf("jump" to "content://files/jump.apk"))
        // Nothing is downloaded, so nothing says so; the file is read from where it is.
        assertEquals(listOf(AppStatus.Checking, AppStatus.Installing), log.map { it.second }.dropLast(1))
        assertTrue(log.final("jump") is AppStatus.Installed)
        assertEquals(listOf("content://files/jump.apk"), f.downloads)
        assertEquals(listOf("pkg.jump"), f.installedFiles)
    }

    @Test
    fun aChosenFileThatIsWrongIsASkipBecauseTheDeviceIsNotAtFault() = runTest {
        val jump = app("jump", Source.Byo("https://shop"))
        val brought = mapOf("jump" to "content://files/x.apk")

        val other = Fakes().apply { download = { Download.Done(File.createTempFile("bootible", ".apk"), ArchiveInfo("org.other", 1, "1")) } }
        assertEquals(
            AppStatus.Skipped("The file you chose is a different app (org.other), not pkg.jump"),
            run(other, listOf(jump), brought = brought).final("jump"),
        )
        assertTrue(other.installedFiles.isEmpty())

        val picture = Fakes().apply { download = { Download.Done(File.createTempFile("bootible", ".png"), null) } }
        assertEquals(
            AppStatus.Skipped("The file you chose isn't an Android app"),
            run(picture, listOf(jump), brought = brought).final("jump"),
        )

        val gone = Fakes().apply { download = { Download.Unreachable("Couldn't open the file you chose") } }
        assertEquals(
            AppStatus.Skipped("Couldn't open the file you chose"),
            run(gone, listOf(jump), brought = brought).final("jump"),
        )
    }

    @Test
    fun aSoldAppInstallsFromTheApkTheAccountKeeps() = runTest {
        val f = Fakes()
        val address = accountApkAddress("jump")
        val log = run(f, listOf(app("jump", Source.Byo("https://shop"))), brought = mapOf("jump" to address))
        // It comes over the network, so its progress shows as a download's does.
        assertEquals(
            listOf(AppStatus.Checking, AppStatus.Downloading(0.5f), AppStatus.Installing),
            log.map { it.second }.dropLast(1),
        )
        assertTrue(log.final("jump") is AppStatus.Installed)
        assertEquals(listOf(address), f.downloads)
    }

    @Test
    fun aKeptApkAlreadyReadIsNotFetchedAgain() = runTest {
        val f = Fakes()
        val jump = app("jump", Source.Byo("https://shop"))
        val address = accountApkAddress("jump")
        f.stamps[address] = "4096 0a1b2c3d4e5f6071"
        assertTrue(run(f, listOf(jump), brought = mapOf("jump" to address)).final("jump") is AppStatus.Installed)
        val again = run(f, listOf(jump), brought = mapOf("jump" to address))
        assertEquals(AppStatus.Skipped("Already installed (version 2.0.0), the same or newer"), again.final("jump"))
        assertEquals(listOf<AppStatus>(AppStatus.Checking), again.map { it.second }.dropLast(1))
        assertEquals(1, f.downloads.size)
    }

    @Test
    fun aKeptApkSentAgainIsFetched() = runTest {
        val f = Fakes()
        val jump = app("jump", Source.Byo("https://shop"))
        val address = accountApkAddress("jump")
        f.stamps[address] = "4096 0a1b2c3d4e5f6071"
        run(f, listOf(jump), brought = mapOf("jump" to address))
        f.stamps[address] = "5120 ffeeddccbbaa9988"
        run(f, listOf(jump), brought = mapOf("jump" to address))
        assertEquals(2, f.downloads.size)
    }

    @Test
    fun aFileOnTheDeviceIsReadEveryTime() = runTest {
        val f = Fakes()
        val jump = app("jump", Source.Byo("https://shop"))
        val brought = mapOf("jump" to "content://files/jump.apk")
        run(f, listOf(jump), brought = brought)
        run(f, listOf(jump), brought = brought)
        assertEquals(2, f.downloads.size)
    }

    @Test
    fun aKeptApkThatIsWrongOrOutOfReachIsASkip() = runTest {
        val jump = app("jump", Source.Byo("https://shop"))
        val brought = mapOf("jump" to accountApkAddress("jump"))

        val other = Fakes().apply { download = { Download.Done(File.createTempFile("bootible", ".apk"), ArchiveInfo("org.other", 1, "1")) } }
        assertEquals(
            AppStatus.Skipped("The APK in your account is a different app (org.other), not pkg.jump"),
            run(other, listOf(jump), brought = brought).final("jump"),
        )
        assertTrue(other.installedFiles.isEmpty())

        val away = Fakes().apply { download = { Download.Unreachable(ACCOUNT_APK_UNREACHABLE) } }
        assertEquals(AppStatus.Skipped(ACCOUNT_APK_UNREACHABLE), run(away, listOf(jump), brought = brought).final("jump"))
    }

    @Test
    fun aChosenFileNoNewerThanTheInstalledAppIsSkipped() = runTest {
        val f = Fakes()
        f.installed["pkg.jump"] = InstalledVersion(200, "2.0.0")
        val status = run(f, listOf(app("jump", Source.Byo("https://shop"))), brought = mapOf("jump" to "content://files/jump.apk")).final("jump")
        assertEquals(AppStatus.Skipped("Already installed (version 2.0.0), the same or newer"), status)
        assertTrue(f.installedFiles.isEmpty())
    }

    @Test
    fun aFileChosenForAnotherAppIsNotUsed() = runTest {
        val f = Fakes()
        val status = run(f, listOf(app("jump", Source.Byo("https://shop"))), brought = mapOf("esde" to "content://files/esde.apk")).final("jump")
        assertEquals(AppStatus.Skipped("Sold by its maker: get it from https://shop"), status)
        assertTrue(f.downloads.isEmpty())
    }

    @Test
    fun judgesAChosenFileByWhatItSaysItIs() {
        val file = File.createTempFile("bootible", ".apk")
        val address = "content://files/EmuDeck.apk"
        val judge = { name: String?, read: Download -> judgeChosenApk("EmuDeck", "com.emudeck.emudeck", address, name, read) }
        assertEquals(
            ApkChoice.Ready(address, "EmuDeck.apk, version 2.1"),
            judge("EmuDeck.apk", Download.Done(file, ArchiveInfo("com.emudeck.emudeck", 21, "2.1"))),
        )
        assertEquals(
            ApkChoice.Ready(address, "an APK"),
            judge(null, Download.Done(file, ArchiveInfo("com.emudeck.emudeck", 21, null))),
        )
        assertEquals(
            ApkChoice.Wrong("Jump.apk is a different app (com.ryanretro.jump). Choose EmuDeck's APK."),
            judge("Jump.apk", Download.Done(file, ArchiveInfo("com.ryanretro.jump", 4, "0.4"))),
        )
        assertEquals(
            ApkChoice.Wrong("That file isn't an Android app. Choose EmuDeck's APK."),
            judge(null, Download.Done(file, null)),
        )
        assertEquals(
            ApkChoice.Wrong("Couldn't open the file you chose"),
            judge("EmuDeck.apk", Download.Unreachable("Couldn't open the file you chose")),
        )
        file.delete()
    }

    @Test
    fun usesThePackageForThisProcessor() = runTest {
        val f = Fakes()
        val ra = app("ra", Source.Vendor("https://buildbot.libretro.com/stable/"), "com.retroarch.aarch64", mapOf("armeabi-v7a" to "com.retroarch.ra32"))
        run(f, listOf(ra), abis = listOf("armeabi-v7a"))
        assertEquals(listOf("com.retroarch.ra32"), f.installedFiles)
    }

    @Test
    fun oneAppGoingWrongDoesNotStopTheRest() = runTest {
        val f = Fakes()
        f.resolution = { pkg -> if (pkg == "pkg.a") error("boom") else Resolution.Found("https://x/$pkg.apk") }
        val log = run(f, listOf(app("a", github), app("b", github)))
        assertTrue(log.final("a") is AppStatus.Skipped)
        assertTrue(log.final("b") is AppStatus.Installed)
    }

    @Test
    fun stoppingSkipsTheRest() = runTest {
        var stop = false
        val f = Fakes()
        f.download = { pkg ->
            stop = true
            Download.Done(File.createTempFile("bootible", ".apk"), ArchiveInfo(pkg, 200, "2"))
        }
        val log = run(f, listOf(app("a", github), app("b", github)), stopped = { stop })
        assertTrue(log.final("a") is AppStatus.Installed)
        assertEquals(AppStatus.Skipped("Stopped before this app"), log.final("b"))
    }

    @Test
    fun theRunLineCountsThePlayStoreAppsItLeavesToThePerson() {
        assertEquals("6 installed · 4 skipped · 0 failed · 20 to go · 11 from the Play Store", runLine(6, 4, 0, 20, 11))
        assertEquals("1 installed · 1 skipped · 0 failed · 0 to go", runLine(1, 1, 0, 0, 0))
    }

    @Test
    fun appsObtainiumFollowsAreLeftForItToInstall() {
        val follow = ObtainiumFollowed("https://github.com/o/r", "o")
        val obtainium = app("obtainium", github).copy(obtainium = follow)
        val followed = app("followed", github).copy(obtainium = follow)
        val direct = app("direct", Source.Fdroid)
        val apps = listOf(obtainium, followed, direct)
        val abis = listOf("arm64-v8a")
        // Obtainium installs what it follows: bootible installs Obtainium and the rest.
        assertEquals(listOf("obtainium", "direct"), planJobs(apps, abis, "obtainium").map { it.app.id })
        assertTrue(leftToObtainium(followed, "obtainium"))
        assertFalse(leftToObtainium(obtainium, "obtainium"))
        assertFalse(leftToObtainium(direct, "obtainium"))
        // With Obtainium not doing the installs, bootible installs everything.
        assertEquals(listOf("obtainium", "followed", "direct"), planJobs(apps, abis).map { it.app.id })
        assertFalse(leftToObtainium(followed, null))
    }

    @Test
    fun theRunLineCountsTheAppsLeftForObtainium() {
        assertEquals(
            "1 installed · 0 skipped · 0 failed · 0 to go · 12 for Obtainium · 3 from the Play Store",
            runLine(1, 0, 0, 0, 3, 12),
        )
        assertEquals("1 installed · 0 skipped · 0 failed · 0 to go · 1 for Obtainium", runLine(1, 0, 0, 0, 0, 1))
    }

    @Test
    fun versionRules() {
        assertEquals(listOf(1L, 7L, 5L), versionNumbers("v1.7.5-beta"))
        assertEquals(null, versionNumbers("nightly"))
        val have = InstalledVersion(10, "1.7.5")
        assertTrue(installedCoversRelease(have, Resolution.Found("u", versionName = "v1.7.5")))
        assertTrue(installedCoversRelease(have, Resolution.Found("u", versionName = "1.7.4")))
        assertFalse(installedCoversRelease(have, Resolution.Found("u", versionName = "1.8.0")))
        // Different shapes ("2024.10" against "1.7.5") are settled by the APK itself.
        assertFalse(installedCoversRelease(have, Resolution.Found("u", versionName = "15")))
        assertFalse(installedCoversRelease(have, Resolution.Found("u")))
        assertTrue(installedCoversRelease(have, Resolution.Found("u", versionCode = 10)))
        assertFalse(installedCoversRelease(have, Resolution.Found("u", versionCode = 11)))
    }
}
