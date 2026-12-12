package dev.bootible.android.core

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DeviceMatchTest {
    private val catalog = parseCatalog(File("src/main/assets/catalog.json").readText())

    private fun facts(model: String, vendor: String? = null, resolution: String? = "1080x1920") =
        DeviceFacts(model, "AYN", resolution, listOf("arm64-v8a"), vendor)

    @Test
    fun knowsTheThorByModelAndAynsSettingsApp() {
        assertEquals("ayn-thor", identifyDevice(catalog, facts("AYN Thor", vendor = "ayn"))?.id)
        assertEquals("ayn-thor", identifyDevice(catalog, facts("thor", vendor = "ayn"))?.id)
    }

    @Test
    fun aPhoneCalledThorWithoutAynsAppIsNotAThor() {
        assertNull(identifyDevice(catalog, facts("Thor", vendor = null)))
    }

    @Test
    fun anUnknownDeviceMatchesNothing() {
        assertNull(identifyDevice(catalog, facts("Pixel 7", vendor = null)))
        assertNull(identifyDevice(catalog, facts("", vendor = "ayn")))
    }

    @Test
    fun findsTheVendorByItsSettingsApp() {
        assertEquals("ayn", vendorOf(catalog.vendors) { it == "com.odin.settings" })
        assertNull(vendorOf(catalog.vendors) { false })
    }

    private val twins = listOf(
        DeviceSpec("small", "Small", AdbDetect(listOf("Twin"), resolutions = listOf("1280x720"))),
        DeviceSpec("big", "Big", AdbDetect(listOf("Twin"), resolutions = listOf("1920x1080"))),
    )

    @Test
    fun separatesTwoDevicesWithTheSameModelByScreenSize() {
        assertEquals("big", matchModel(twins, "Twin", "1080x1920"))
        assertEquals("small", matchModel(twins, "twin", "720x1280"))
        assertNull(matchModel(twins, "Twin", null))
        assertNull(matchModel(twins, "Twin", "800x600"))
    }

    @Test
    fun matchesInStages() {
        val c = listOf(DeviceSpec("ally", "ROG Ally", AdbDetect(listOf("RC71L"))), DeviceSpec("duo", "RP Duo", AdbDetect(listOf("RP-Duo"))))
        assertEquals("duo", matchModel(c, "rpduo"))
        assertEquals("ally", matchModel(c, "ROG Ally RC71L_RC71L"))
        assertNull(matchModel(c, "RC7"))
    }

    @Test
    fun normalisesSizesEitherWayRound() {
        assertEquals("1080x1920", normaliseResolution("1920x1080"))
        assertEquals("1080x1920", normaliseResolution("1080 X 1920"))
        assertNull(normaliseResolution("big"))
    }
}
