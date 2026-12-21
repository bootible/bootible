package dev.bootible.android.core

import java.io.File
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The hand-over to Obtainium is the one the PC app makes: the links in
 *  src/test/fixtures/obtainium.json are written by @bootible/core. */
class ObtainiumTest {
    @Serializable
    private data class Case(val apps: List<String>, val abis: List<String>, val link: String)

    private val catalog = parseCatalog(File("src/main/assets/catalog.json").readText())
    private val cases = Json.decodeFromString(
        ListSerializer(Case.serializer()),
        File("src/test/fixtures/obtainium.json").readText(),
    )

    private fun apps(ids: List<String>) = ids.map { id ->
        assertNotNull("$id is in the fixture and not in the catalog", catalog.app(id))
        catalog.app(id)!!
    }

    @Test
    fun buildsTheSameLinkAsThePcApp() {
        assertTrue("the fixture has cases", cases.size >= 4)
        for (case in cases) {
            assertEquals(
                "${case.apps.size} apps on ${case.abis}",
                case.link,
                obtainiumLink(obtainiumApps(apps(case.apps), case.abis)),
            )
        }
    }

    @Test
    fun listsOnlyWhatObtainiumCanFollowUnderTheDevicesOwnPackage() {
        val list = obtainiumApps(apps(listOf("obtainium", "chrome", "fdroid", "retroarch")), listOf("armeabi-v7a"))
        assertEquals(listOf("dev.imranr.obtainium"), list.map { it.id })
        assertTrue(list.single().additionalSettings!!.contains("app-armeabi-v7a-release"))
        assertNull(list.single().overrideSource)
    }

    @Test
    fun obtainiumIsInTheCatalogUnderItsOwnPackage() {
        val app = catalog.app(catalog.obtainium.app)
        assertEquals(catalog.obtainium.packageName, app!!.android.packageName)
        assertTrue(catalog.obtainium.label.isNotBlank())
    }
}
