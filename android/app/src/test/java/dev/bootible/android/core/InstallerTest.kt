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

        fun runner() = InstallRunner(
            installed = { installed[it] },
            resolver = { _, pkg, _ -> resolution(pkg) },
            downloader = { url, pkg, progress ->
                downloads += url
                progress(0.5f)
                download(pkg)
            },
            installer = { _, pkg ->
                installedFiles += pkg
                if (installResult == InstallResult.Success) installed[pkg] = InstalledVersion(200, "2.0.0")
                installResult
            },
        )
    }

    private suspend fun run(f: Fakes, apps: List<CatalogApp>, abis: List<String> = listOf("arm64-v8a"), stopped: () -> Boolean = { false }): List<Pair<String, AppStatus>> {
        val log = mutableListOf<Pair<String, AppStatus>>()
        f.runner().run(planJobs(apps, abis), abis, stopped) { id, s -> log += id to s }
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
