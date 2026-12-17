package dev.bootible.android.core

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** The catalog the app ships (exported from @bootible/core) is one it can read. */
class CatalogTest {
    private val catalog = parseCatalog(File("src/main/assets/catalog.json").readText())

    @Test
    fun readsTheExportedCatalog() {
        assertEquals(CATALOG_SCHEMA, catalog.schema)
        assertTrue("about 50 Android apps", catalog.apps.size >= 40)
        assertEquals(catalog.apps.size, catalog.apps.map { it.id }.toSet().size)
    }

    @Test
    fun readsEverySourceKind() {
        val kinds = catalog.apps.map { it.android.source::class }.toSet()
        assertEquals(
            setOf(
                Source.Github::class,
                Source.Fdroid::class,
                Source.Vendor::class,
                Source.Url::class,
                Source.Play::class,
                Source.Byo::class,
            ),
            kinds,
        )
        val obtainium = catalog.app("obtainium")!!
        assertEquals("dev.imranr.obtainium", obtainium.android.packageName)
        assertEquals("ImranR98/Obtainium", (obtainium.android.source as Source.Github).repo)
        assertEquals("org.telegram.messenger", catalog.app("telegram")!!.android.playPackage)
        val bitwarden = Regex((catalog.app("bitwarden")!!.android.source as Source.Github).tagPattern!!)
        assertTrue(bitwarden.containsMatchIn("v2026.12.0-bwpm"))
        assertTrue(!bitwarden.containsMatchIn("v2026.12.0-bwa"))
    }

    @Test
    fun picksThePackageForTheProcessor() {
        val retroarch = catalog.app("retroarch")!!.android
        assertEquals("com.retroarch.ra32", retroarch.packageFor(listOf("armeabi-v7a", "armeabi")))
        assertEquals("com.retroarch.aarch64", retroarch.packageFor(listOf("arm64-v8a", "armeabi-v7a")))
        assertEquals("com.retroarch.aarch64", retroarch.packageFor(emptyList()))
    }

    @Test
    fun everyAssetPatternIsARegexThisAppCanRun() {
        for (app in catalog.apps) {
            val source = app.android.source as? Source.Github ?: continue
            for (p in assetPatternsFor(source.assetPattern, listOf("arm64-v8a", "armeabi-v7a", "x86_64"))) {
                Regex(p)
            }
        }
    }

    @Test
    fun everyVendorPageIsOneTheAppCanRead() {
        for (app in catalog.apps) {
            val source = app.android.source as? Source.Vendor ?: continue
            assertTrue(source.page, java.net.URI(source.page).host in catalog.vendorPageHosts)
        }
    }

    @Test
    fun defaultsAndDevicesAreThere() {
        assertTrue(catalog.defaultApps.isNotEmpty())
        catalog.defaultApps.forEach { assertNotNull(it, catalog.app(it)) }
        val thor = catalog.devices.single { it.id == "ayn-thor" }
        assertTrue("AYN Thor" in thor.adbDetect.models)
        assertEquals("ayn", thor.adbDetect.vendor)
        assertEquals("com.odin.settings", catalog.vendors["ayn"]?.settingsPackage)
        assertTrue(catalog.apps.any { it.dualScreen })
    }

    @Test
    fun refusesAnotherSchema() {
        assertThrows(IllegalArgumentException::class.java) {
            parseCatalog("""{"schema":${CATALOG_SCHEMA + 1},"groups":[]}""")
        }
    }

    @Test
    fun ignoresFieldsItDoesNotKnow() {
        val c = parseCatalog(
            """{"schema":$CATALOG_SCHEMA,"future":true,"groups":[{"id":"g","label":"G","apps":[
              {"id":"a","name":"A","extra":1,"android":{"package":"p","source":{"kind":"fdroid"}}}]}]}""",
        )
        assertEquals("p", c.app("a")!!.android.packageName)
    }
}
