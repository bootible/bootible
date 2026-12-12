package dev.bootible.android.platform

import android.content.pm.PackageInstaller
import dev.bootible.android.core.InstallResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** What each PackageInstaller status becomes: only a bad download or a full
 *  device is a failure. */
class InstallStatusTest {
    @Test
    fun successIsSuccess() {
        assertEquals(InstallResult.Success, installResultFor(PackageInstaller.STATUS_SUCCESS, null))
    }

    @Test
    fun saying_noOrAnAppThatDoesNotFitIsASkip() {
        for (status in listOf(
            PackageInstaller.STATUS_FAILURE_ABORTED,
            PackageInstaller.STATUS_FAILURE_BLOCKED,
            PackageInstaller.STATUS_FAILURE_CONFLICT,
            PackageInstaller.STATUS_FAILURE_INCOMPATIBLE,
            8,
        )) {
            assertTrue("status $status", installResultFor(status, "x") is InstallResult.Skip)
        }
    }

    @Test
    fun aBadDownloadOrAFullDeviceIsAFailure() {
        assertEquals(InstallResult.Fail("The download isn't a valid app (bad zip)"), installResultFor(PackageInstaller.STATUS_FAILURE_INVALID, "bad zip"))
        assertTrue(installResultFor(PackageInstaller.STATUS_FAILURE_STORAGE, null) is InstallResult.Fail)
        assertTrue(installResultFor(PackageInstaller.STATUS_FAILURE, null) is InstallResult.Fail)
    }
}
