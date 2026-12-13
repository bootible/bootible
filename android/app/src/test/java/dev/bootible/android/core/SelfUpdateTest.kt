package dev.bootible.android.core

import java.io.File
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SelfUpdateTest {
    private val pkg = "dev.bootible.android"
    private val ours = Signers(setOf("aa"))

    /** Fakes for every port, recording what was asked of them. */
    private inner class Fakes {
        var installed: InstalledVersion? = InstalledVersion(300, "0.1.300")
        var resolution: Resolution = Resolution.Found("https://x/bootible-android.apk", versionName = "v2.0.0-alpha.2")
        var archive: ArchiveInfo? = ArchiveInfo(pkg, 20_000_102, "2.0.0-alpha.2")
        var download: () -> Download = { Download.Done(File.createTempFile("bootible", ".apk"), archive) }
        var signers: Pair<Signers, Signers>? = ours to ours
        var installResult: InstallResult = InstallResult.Success
        val asked = mutableListOf<CatalogApp>()
        val downloads = mutableListOf<String>()
        val installs = mutableListOf<File>()
        val log = mutableListOf<String>()

        fun updater() = SelfUpdater(
            pkg = pkg,
            installed = { if (it == pkg) installed else null },
            resolver = { app, _, _ ->
                asked += app
                resolution
            },
            downloader = { url, _, _ ->
                downloads += url
                download()
            },
            installer = { file, _ ->
                installs += file
                installResult
            },
            signing = { signers },
            log = { log += it },
        )
    }

    @Test
    fun looksForItsOwnApkOnBootiblesReleasesIncludingPreReleases() = runTest {
        val f = Fakes()
        f.updater().check()
        val source = f.asked.single().android.source as Source.Github
        assertEquals("bootible/bootible", source.repo)
        assertTrue(source.prerelease)
        assertTrue(Regex(source.assetPattern).matches("bootible-android.apk"))
        assertFalse(Regex(source.assetPattern).containsMatchIn("bootible-android.apk.sha256"))
    }

    @Test
    fun offersANewerReleaseOnceDownloadedAndChecked() = runTest {
        val f = Fakes()
        val update = f.updater().check()
        assertTrue(update is SelfUpdate.Ready)
        assertEquals("2.0.0-alpha.2", (update as SelfUpdate.Ready).version)
        assertEquals(listOf("https://x/bootible-android.apk"), f.downloads)
    }

    @Test
    fun handsTheUpdateToAndroid() = runTest {
        val f = Fakes()
        val update = f.updater().check() as SelfUpdate.Ready
        assertEquals(InstallResult.Success, f.updater().install(update))
        assertEquals(listOf(update.file), f.installs)
    }

    @Test
    fun noNetworkOrGithubRefusingIsNoUpdateAndOnlyLogged() = runTest {
        val f = Fakes()
        f.resolution = Resolution.Unavailable("Couldn't reach the download site (timeout)")
        assertEquals(SelfUpdate.None, f.updater().check())
        assertEquals(listOf("no update found: Couldn't reach the download site (timeout)"), f.log)
        assertTrue(f.downloads.isEmpty())
    }

    @Test
    fun anUnexpectedErrorIsNoUpdate() = runTest {
        val f = Fakes()
        f.download = { throw IllegalStateException("odd answer") }
        assertEquals(SelfUpdate.None, f.updater().check())
        assertEquals(listOf("no update found: the look failed (odd answer)"), f.log)
    }

    @Test
    fun aReleaseWithNoApkIsNoUpdate() = runTest {
        val f = Fakes()
        f.resolution = Resolution.Unavailable("No release of bootible/bootible has a build for this device")
        assertEquals(SelfUpdate.None, f.updater().check())
    }

    @Test
    fun doesNotDownloadWhatIsNotNewer() = runTest {
        val f = Fakes()
        f.installed = InstalledVersion(20_000_102, "2.0.0-alpha.2")
        assertEquals(SelfUpdate.None, f.updater().check())
        f.installed = InstalledVersion(20_000_201, "2.0.0-beta.1")
        assertEquals(SelfUpdate.None, f.updater().check())
        assertTrue(f.downloads.isEmpty())
    }

    @Test
    fun aDroppedDownloadIsNoUpdate() = runTest {
        val f = Fakes()
        f.download = { Download.Unreachable("The connection dropped") }
        assertEquals(SelfUpdate.None, f.updater().check())
        f.download = { Download.Broken("The download server answered 502") }
        assertEquals(SelfUpdate.None, f.updater().check())
    }

    @Test
    fun refusesAnApkThatIsNotBootible() = runTest {
        val f = Fakes()
        f.archive = ArchiveInfo("com.example.other", 20_000_102, "2.0.0-alpha.2")
        assertEquals(SelfUpdate.None, f.updater().check())
        f.archive = null
        assertEquals(SelfUpdate.None, f.updater().check())
    }

    @Test
    fun refusesAnApkWhoseVersionCodeIsNotHigher() = runTest {
        val f = Fakes()
        f.archive = ArchiveInfo(pkg, 300, "2.0.0-alpha.2")
        assertEquals(SelfUpdate.None, f.updater().check())
    }

    @Test
    fun saysWhyWhenTheUpdateIsSignedWithAnotherKey() = runTest {
        val f = Fakes()
        f.signers = ours to Signers(setOf("bb"))
        val update = f.updater().check()
        assertTrue(update is SelfUpdate.Blocked)
        assertTrue((update as SelfUpdate.Blocked).reason.contains("signed with a different key"))
        assertTrue(f.installs.isEmpty())
    }

    @Test
    fun leavesTheCheckToAndroidWhenTheSignersCantBeRead() = runTest {
        val f = Fakes()
        f.signers = null
        assertTrue(f.updater().check() is SelfUpdate.Ready)
    }

    @Test
    fun signersMatchFollowsAKeyRotation() {
        assertTrue(signersMatch(Signers(setOf("a")), Signers(setOf("a"))))
        assertTrue(signersMatch(Signers(setOf("a")), Signers(setOf("b"), setOf("a", "b"))))
        assertFalse(signersMatch(Signers(setOf("a")), Signers(setOf("b"))))
        assertFalse(signersMatch(Signers(emptySet()), Signers(setOf("b"))))
        assertFalse(signersMatch(Signers(setOf("a", "c"), emptySet()), Signers(setOf("a"), emptySet())))
    }

    @Test
    fun comparesVersionsLikeSemver() {
        assertEquals(1, compareSemver("2.0.0-alpha.2", "0.1.300"))
        assertEquals(1, compareSemver("2.0.0-alpha.10", "2.0.0-alpha.2"))
        assertEquals(1, compareSemver("2.0.0-beta.1", "2.0.0-alpha.9"))
        assertEquals(1, compareSemver("2.0.0", "2.0.0-rc.1"))
        assertEquals(-1, compareSemver("2.0.0-alpha", "2.0.0-alpha.1"))
        assertEquals(0, compareSemver("v2.1.0", "2.1.0"))
        assertEquals(1, compareSemver("2.1", "2.0.9"))
        assertNull(compareSemver("nightly", "2.0.0"))
        assertNull(compareSemver("2.0.0", null))
    }
}
