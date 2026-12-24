package dev.bootible.android.core

import java.io.File
import java.util.Base64
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Cocoon's backgrounds set on the device: what is written is what the PC app
 *  writes, and whatever stops it is a skip that says why. */
class CocoonTest {
    // A real encrypted chunk, locked by @bootible/core (see AccountFilesTest).
    private val chunk = Json.parseToJsonElement(File("src/test/fixtures/link-files.json").readText())
        .jsonObject.getValue("chunk").jsonObject
    private val key = chunk.getValue("key").jsonPrimitive.content
    private val sealed = Base64.getDecoder().decode(chunk.getValue("sealed").jsonPrimitive.content)
    private val plain = Base64.getDecoder().decode(chunk.getValue("plain").jsonPrimitive.content)

    private val top = "cocoon-0123456789abcdef0123456789abcdef"
    private val bottom = "cocoon-fedcba9876543210fedcba9876543210"

    private class Folder(
        var allowed: Boolean? = true,
        var themes: Boolean = true,
        var marker: String? = null,
        var takes: Boolean = true,
    ) : CocoonFolder {
        var pictures: Map<String, ByteArray>? = null
        var themeJson: String? = null

        override fun allowed() = allowed

        override fun themesExist() = themes

        override fun marker() = marker

        override fun write(pictures: Map<String, ByteArray>, themeJson: String, marker: String): Boolean {
            if (!takes) return false
            this.pictures = pictures
            this.themeJson = themeJson
            this.marker = marker
            return true
        }
    }

    /** An account that keeps `kept` and answers each chunk with `chunkAnswer`. */
    private inner class Server(
        var kept: Fetched<List<KeptFile>> = Fetched.Ok(listOf(KeptFile(top, plain.size.toLong()), KeptFile(bottom, plain.size.toLong()))),
        var chunkAnswer: Fetched<ByteArray> = Fetched.Ok(sealed),
    ) : AccountApi {
        val chunksAsked = mutableListOf<String>()

        override suspend fun files(token: String) = kept

        override suspend fun fileChunk(token: String, id: String, index: Int): Fetched<ByteArray> {
            chunksAsked += "$id/$index"
            return chunkAnswer
        }

        override suspend fun startLink(device: String): StartAnswer = StartAnswer.Unreachable

        override suspend fun collect(link: LinkStart): LinkAnswer? = null

        override suspend fun signOut(token: String) = true

        override suspend fun profiles(token: String): Fetched<List<ProfileSummary>> = Fetched.Failed

        override suspend fun profile(token: String, id: String): Fetched<SavedProfile> = Fetched.Failed

        override suspend fun saveProfile(token: String, save: ProfileSave): Saved = Saved.Failed

        override suspend fun signIns(token: String): Fetched<List<SignInRow>> = Fetched.Failed

        override suspend fun takeFiles(link: LinkStart): Taken? = null

        override fun phoneAddress(link: LinkStart) = ""
    }

    private fun account(vararg files: Pair<String, FileKey>) = AccountToken("tok", null, mapOf(*files))

    private val both = account(top to FileKey("red sun.png", key), bottom to FileKey("floor.JPG", key))

    @Test
    fun writesTheThemeThePcAppWrites() = runTest {
        val folder = Folder()
        val server = Server()
        assertEquals(Backgrounds.Done(BACKGROUNDS_SET), setCocoonBackgrounds(top, bottom, both, server, folder))
        assertEquals(setOf("main.png", "external.jpg"), folder.pictures?.keys)
        assertArrayEquals(plain, folder.pictures?.get("main.png"))
        assertArrayEquals(plain, folder.pictures?.get("external.jpg"))
        assertEquals(
            """{"name":"bootible","author":"bootible","version":"1.0",""" +
                """"description":"Your top and bottom screen backgrounds.","theme_mode":"dark",""" +
                """"wallpaper_main":"main.png","wallpaper_external":"external.jpg","asset_refs":[]}""",
            folder.themeJson,
        )
        // The PC app's mark: the first 12 hex characters of each picture's SHA-256.
        assertEquals("top=0123456789ab bottom=fedcba987654", folder.marker)
        assertEquals(listOf("$top/0", "$bottom/0"), server.chunksAsked)
    }

    @Test
    fun aScreenWithNoPictureIsLeftOutOfTheTheme() = runTest {
        val folder = Folder()
        val only = account(bottom to FileKey("floor.bmp", key))
        assertEquals(Backgrounds.Done(BACKGROUNDS_SET), setCocoonBackgrounds("", bottom, only, Server(), folder))
        assertEquals(setOf("external.bmp"), folder.pictures?.keys)
        assertEquals("top=- bottom=fedcba987654", folder.marker)
        val theme = Json.parseToJsonElement(folder.themeJson!!).jsonObject
        assertEquals("external.bmp", theme.getValue("wallpaper_external").jsonPrimitive.content)
        assertNull(theme["wallpaper_main"])
    }

    @Test
    fun theSamePictureOnBothScreensIsWrittenForEach() = runTest {
        val folder = Folder()
        val one = account(top to FileKey("red sun.png", key))
        assertEquals(Backgrounds.Done(BACKGROUNDS_SET), setCocoonBackgrounds(top, top, one, Server(), folder))
        assertEquals(setOf("main.png", "external.png"), folder.pictures?.keys)
    }

    @Test
    fun doesNothingWhenTheSamePicturesAreAlreadyThere() = runTest {
        val folder = Folder(marker = "top=0123456789ab bottom=fedcba987654")
        val server = Server()
        assertEquals(Backgrounds.Done(BACKGROUNDS_ALREADY), setCocoonBackgrounds(top, bottom, both, server, folder))
        assertNull(folder.pictures)
        assertEquals(emptyList<String>(), server.chunksAsked)
    }

    @Test
    fun asksForFileAccessBeforeAnythingElse() = runTest {
        val server = Server()
        assertEquals(
            Backgrounds.Skipped(BACKGROUNDS_NOT_ALLOWED, BackgroundsFix.AllowFiles),
            setCocoonBackgrounds(top, bottom, both, server, Folder(allowed = false)),
        )
        assertEquals(
            Backgrounds.Skipped(BACKGROUNDS_OLD_ANDROID),
            setCocoonBackgrounds(top, bottom, both, server, Folder(allowed = null)),
        )
        assertEquals(emptyList<String>(), server.chunksAsked)
    }

    @Test
    fun skipsUntilCocoonHasMadeItsFolder() = runTest {
        assertEquals(
            Backgrounds.Skipped(BACKGROUNDS_NO_COCOON),
            setCocoonBackgrounds(top, bottom, both, Server(), Folder(themes = false)),
        )
    }

    @Test
    fun offersToOpenCocoonWhenItIsInstalledAndNotSetUp() = runTest {
        assertEquals(
            Backgrounds.Skipped(BACKGROUNDS_SET_UP_COCOON, BackgroundsFix.OpenCocoon),
            setCocoonBackgrounds(top, bottom, both, Server(), Folder(themes = false), cocoonInstalled = true),
        )
    }

    @Test
    fun offersAScanWhenThePhoneNeverSentAPicturesKey() = runTest {
        val scan = Backgrounds.Skipped(BACKGROUNDS_NO_KEY, BackgroundsFix.ScanForFiles)
        assertEquals(scan, setCocoonBackgrounds(top, bottom, AccountToken("tok"), Server(), Folder()))
        val onlyTop = account(top to FileKey("red sun.png", key))
        assertEquals(scan, setCocoonBackgrounds(top, bottom, onlyTop, Server(), Folder()))
    }

    @Test
    fun saysWhenTheAccountNoLongerHoldsAPicture() = runTest {
        val server = Server(kept = Fetched.Ok(listOf(KeptFile(top, plain.size.toLong()))))
        val folder = Folder()
        assertEquals(Backgrounds.Skipped(BACKGROUNDS_NOT_KEPT), setCocoonBackgrounds(top, bottom, both, server, folder))
        assertNull(folder.pictures)
    }

    @Test
    fun couldNotReachBootibleIsASkipWithTheReason() = runTest {
        val unreachable = Backgrounds.Skipped(BACKGROUNDS_UNREACHABLE)
        assertEquals(unreachable, setCocoonBackgrounds(top, bottom, both, Server(kept = Fetched.Failed), Folder()))
        assertEquals(unreachable, setCocoonBackgrounds(top, bottom, both, Server(chunkAnswer = Fetched.Failed), Folder()))
    }

    @Test
    fun aDeviceSignedOutFromTheAccountIsToldSo() = runTest {
        assertEquals(Backgrounds.SignedOut, setCocoonBackgrounds(top, bottom, both, Server(kept = Fetched.SignedOut), Folder()))
        assertEquals(Backgrounds.SignedOut, setCocoonBackgrounds(top, bottom, both, Server(chunkAnswer = Fetched.SignedOut), Folder()))
    }

    @Test
    fun aPictureTheKeyDoesNotOpenOffersAScan() = runTest {
        val wrong = account(top to FileKey("red sun.png", "cd".repeat(32)), bottom to FileKey("floor.jpg", key))
        val folder = Folder()
        assertEquals(
            Backgrounds.Skipped(BACKGROUNDS_WRONG_KEY, BackgroundsFix.ScanForFiles),
            setCocoonBackgrounds(top, bottom, wrong, Server(), folder),
        )
        assertNull(folder.pictures)
    }

    @Test
    fun aFileThatIsNotAPictureIsSkippedByName() = runTest {
        val notes = account(top to FileKey("notes.txt", key))
        assertEquals(
            Backgrounds.Skipped("notes.txt is not a PNG, JPG or BMP picture"),
            setCocoonBackgrounds(top, "", notes, Server(), Folder()),
        )
    }

    @Test
    fun saysWhenCocoonsFolderWouldNotTakeThem() = runTest {
        assertEquals(
            Backgrounds.Skipped(BACKGROUNDS_NOT_WRITTEN),
            setCocoonBackgrounds(top, bottom, both, Server(), Folder(takes = false)),
        )
    }

    @Test
    fun namesAPictureByItsFilesEnding() {
        assertEquals("png", pictureEnding("red sun.png"))
        assertEquals("jpg", pictureEnding("Floor.JPG"))
        assertEquals("jpeg", pictureEnding("a.b.jpeg"))
        assertNull(pictureEnding("png"))
        assertNull(pictureEnding("notes.txt"))
        assertEquals(8, COCOON_PICTURE_NAMES.size)
        // No pictures at all is still a theme Cocoon can read.
        val bare = Json.parseToJsonElement(cocoonThemeJson(null, null)).jsonObject
        assertEquals("1.0", bare.getValue("version").jsonPrimitive.content)
        assertNull(bare["wallpaper_main"])
    }
}
