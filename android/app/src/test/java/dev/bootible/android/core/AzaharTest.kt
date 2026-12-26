package dev.bootible.android.core

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AzaharTest {
    private val catalog = parseCatalog(File("src/main/assets/catalog.json").readText())

    /** A device's storage as bootible sees it. */
    private class Files(
        var allowed: Boolean? = true,
        var files: MutableMap<String, String>? = mutableMapOf(),
        var writable: Boolean = true,
    ) : AzaharFiles {
        val stopped = mutableListOf<String>()
        val written = mutableListOf<String>()

        override fun allowed() = allowed

        override fun configs() = files?.map { (path, text) -> AzaharConfig(path, text) }

        override fun write(path: String, text: String): Boolean {
            if (!writable) return false
            // Azahar must be ended before its file changes, or it writes the old value back.
            assertEquals(listOf(PKG), stopped)
            files?.put(path, text)
            written += path
            return true
        }

        override fun stop(pkg: String) {
            stopped += pkg
        }
    }

    /** A settings file. `second`: what the second display shows; 4 is Opposite
     *  Screen, Azahar's default. */
    private fun ini(layout: String?, second: String = "4") = buildString {
        append("[Layout]\n")
        if (layout != null) append("layout_option = $layout\n")
        append("secondary_display_layout = $second\nswap_screen = false\n")
    }

    @Test
    fun readsTheLayoutASettingsFileHolds() {
        assertEquals("2", azaharLayoutOf(ini("2")))
        assertEquals("", azaharLayoutOf("layout_option =\nsecondary_display_layout = 0\n"))
        assertEquals("1", azaharLayoutOf("a = b\nlayout_option=1\n"))
        assertNull(azaharLayoutOf(ini(null)))
        // A line that only ends with the name is not the setting.
        assertNull(azaharLayoutOf("custom_layout_option = 4\n"))
    }

    @Test
    fun tellsAzaharsSettingsFromAnotherCitraForks() {
        assertTrue(isAzaharConfig(ini("0")))
        assertFalse(isAzaharConfig("[Layout]\nlayout_option = 0\nswap_screen = false\n"))
        assertFalse(isAzaharConfig("# secondary_display_layout\n"))
    }

    @Test
    fun changesOnlyTheLayoutLine() {
        assertEquals(ini("1"), withAzaharLayout(ini("2"), "1"))
        assertEquals("layout_option = 1\nother = layout_option = 3\n", withAzaharLayout("layout_option=0\nother = layout_option = 3\n", "1"))
        // A file saved with Windows line ends keeps them.
        assertEquals("a = 1\r\nlayout_option = 1\r\nb = 2\r\n", withAzaharLayout("a = 1\r\nlayout_option = 4\r\nb = 2\r\n", "1"))
        // No such line: nothing is added.
        assertEquals(ini(null), withAzaharLayout(ini(null), "1"))
    }

    @Test
    fun readsAndChangesOnlyTheSecondDisplayLine() {
        assertEquals("1", azaharSecondScreenOf(ini("1", second = "1")))
        assertEquals("", azaharSecondScreenOf("secondary_display_layout =\n"))
        assertNull(azaharSecondScreenOf("layout_option = 1\n"))
        assertEquals(ini("2"), withAzaharSecondScreen(ini("2", second = "0"), "4"))
        // A file saved with Windows line ends keeps them.
        assertEquals(
            "a = 1\r\nsecondary_display_layout = 4\r\nb = 2\r\n",
            withAzaharSecondScreen("a = 1\r\nsecondary_display_layout=1\r\nb = 2\r\n", "4"),
        )
    }

    @Test
    fun aSecondDisplayChangedFromTheDefaultIsPutBack() {
        // Single Screen already, but the second display was set to show the top
        // screen too (1), or nothing (0): the touch screen would not be on it.
        for (second in listOf("0", "1", "2", "")) {
            val files = Files(files = mutableMapOf("/sdcard/Azahar/config/config.ini" to ini("1", second)))
            assertEquals("second display $second", AzaharLayout.Done(AZAHAR_SET), setAzaharLayout(files, PKG))
            assertEquals(ini("1"), files.files?.values?.single())
            assertEquals(listOf(PKG), files.stopped)
            // Now it is as bootible sets it, and says so without writing again.
            assertEquals(AzaharLayout.Done(AZAHAR_ALREADY), setAzaharLayout(files, PKG))
            assertEquals(1, files.written.size)
        }
    }

    @Test
    fun setsSingleScreenInEveryAzaharFileThatIsNotThereYet() {
        val files = Files(
            files = mutableMapOf(
                "/sdcard/Azahar/config/config.ini" to ini("2"),
                "/sdcard/Emulation/Azahar/config/config.ini" to ini("1"),
                "/sdcard/Citra/config/config.ini" to "layout_option = 0\n",
            ),
        )
        assertEquals(AzaharLayout.Done(AZAHAR_SET), setAzaharLayout(files, PKG))
        assertEquals(listOf("/sdcard/Azahar/config/config.ini"), files.written)
        assertEquals(ini("1"), files.files?.get("/sdcard/Azahar/config/config.ini"))
        // Another emulator's file is left as it was.
        assertEquals("layout_option = 0\n", files.files?.get("/sdcard/Citra/config/config.ini"))
        assertEquals(listOf(PKG), files.stopped)

        // Again: nothing to do, so nothing is written and Azahar is left running.
        assertEquals(AzaharLayout.Done(AZAHAR_ALREADY), setAzaharLayout(files, PKG))
        assertEquals(1, files.written.size)
        assertEquals(1, files.stopped.size)
    }

    @Test
    fun aLayoutNeverSetIsSet() {
        val files = Files(files = mutableMapOf("/sdcard/Azahar/config/config.ini" to "layout_option =\nsecondary_display_layout = 0\n"))
        assertEquals(AzaharLayout.Done(AZAHAR_SET), setAzaharLayout(files, PKG))
        assertEquals("layout_option = 1\nsecondary_display_layout = 4\n", files.files?.values?.single())
    }

    @Test
    fun saysWhyWhenItCouldNotBeSetAndChangesNothing() {
        val one = mutableMapOf("/sdcard/Azahar/config/config.ini" to ini("0"))
        val cases = listOf(
            Files(allowed = null, files = one.toMutableMap()) to AzaharLayout.Skipped(AZAHAR_OLD_ANDROID),
            Files(allowed = false, files = one.toMutableMap()) to
                AzaharLayout.Skipped(AZAHAR_NOT_ALLOWED, BackgroundsFix.AllowFiles),
            Files(files = null) to AzaharLayout.Skipped(AZAHAR_NOT_READ),
            // Not opened yet, or not installed yet: there is no file of Azahar's.
            Files() to AzaharLayout.Skipped(AZAHAR_NOT_OPENED),
            Files(files = mutableMapOf("/sdcard/Citra/config/config.ini" to "layout_option = 0\n")) to
                AzaharLayout.Skipped(AZAHAR_NOT_OPENED),
            Files(files = mutableMapOf("/sdcard/Azahar/config/config.ini" to ini(null))) to
                AzaharLayout.Skipped(AZAHAR_NOT_OPENED),
        )
        for ((files, expected) in cases) {
            val before = files.files?.toMap()
            assertEquals(expected, setAzaharLayout(files, PKG))
            assertEquals(before, files.files?.toMap())
            assertEquals(emptyList<String>(), files.stopped)
        }

        val locked = Files(files = one.toMutableMap(), writable = false)
        assertEquals(AzaharLayout.Skipped(AZAHAR_NOT_WRITTEN), setAzaharLayout(locked, PKG))
        assertEquals(ini("0"), locked.files?.values?.single())
    }

    @Test
    fun aSkipIsNeverSaidAsAFailureOfTheDevice() {
        // Every reason says what to do next, or that a PC can do it.
        for (reason in listOf(AZAHAR_OLD_ANDROID, AZAHAR_NOT_ALLOWED, AZAHAR_NOT_READ, AZAHAR_NOT_OPENED, AZAHAR_NOT_WRITTEN)) {
            assertTrue(reason, Regex("try again|come back|press Update settings|on a PC can", RegexOption.IGNORE_CASE).containsMatchIn(reason))
        }
    }

    @Test
    fun theCatalogHasAzaharAndSaysWhatTheLayoutsSettingDoes() {
        assertEquals(PKG, catalog.app(AZAHAR_APP)?.android?.packageFor(listOf("arm64-v8a")))
        assertTrue(catalog.app(AZAHAR_APP)?.dualScreen == true)
        val help = catalog.settings.dualScreenHelp
        assertTrue(help, help.startsWith("Sets Azahar to show the game on the top screen and the touch screen on the bottom."))
        // It promises a layout for Azahar only: the rest are said to be left.
        assertTrue(help, help.contains("Azahar RF and WatermelonDS use both screens without being set."))
        assertTrue(help, Regex("bootible doesn't set .*Cemu.* yet\\.").containsMatchIn(help))
    }

    @Test
    fun theDualScreenLayoutsAreNotLeftForAPc() {
        val ui = Json.parseToJsonElement("""{"apps":["azahar"],"dualScreenPresets":true}""") as JsonObject
        val choices = readChoices(ui, catalog)
        assertEquals(listOf(AZAHAR_APP), choices.apps)
        assertTrue(choices.dualScreenPresets)
        assertEquals(emptyList<String>(), needsPc(choices, catalog).filter { it.startsWith("Use both screens") })
    }

    private companion object {
        const val PKG = "org.azahar_emu.azahar"
    }
}
