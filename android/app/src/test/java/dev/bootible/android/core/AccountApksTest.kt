package dev.bootible.android.core

import java.io.File
import java.util.Base64
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** An APK the account keeps, fetched for the install run: the file written is
 *  the one the PC sent, and whatever stops it is said without blaming the device. */
class AccountApksTest {
    // A real encrypted chunk, locked by @bootible/core (see AccountFilesTest).
    private val chunk = Json.parseToJsonElement(File("src/test/fixtures/link-files.json").readText())
        .jsonObject.getValue("chunk").jsonObject
    private val key = chunk.getValue("key").jsonPrimitive.content
    private val sealed = Base64.getDecoder().decode(chunk.getValue("sealed").jsonPrimitive.content)
    private val plain = Base64.getDecoder().decode(chunk.getValue("plain").jsonPrimitive.content)

    private val id = accountApkId("esde")
    private val address = accountApkAddress("esde")
    private val pkg = "org.es_de.frontend"
    private val archive = ArchiveInfo(pkg, 42, "3.4.0")

    private inner class Server(
        var kept: Fetched<List<KeptFile>> = Fetched.Ok(listOf(KeptFile(id, plain.size.toLong()))),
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

    private inner class Files : ApkFiles {
        val file: File = File.createTempFile("bootible-kept", ".apk").apply { deleteOnExit() }

        override fun fileFor(pkg: String) = file

        override fun archive(file: File) = archive
    }

    private val webAsked = mutableListOf<String>()
    private val web = Downloader { url, _, _ ->
        webAsked += url
        Download.Broken("the web")
    }

    private fun signedIn(fileKey: String = key) =
        AccountToken("device-token", "me@example.com", mapOf(id to FileKey("ES-DE.apk", fileKey)))

    private fun downloader(server: Server, files: Files, account: AccountToken? = signedIn()) =
        AccountDownloader(web, server, { account }, files)

    @Test
    fun namesAKeptApkAsThePcAppDoes() {
        assertEquals("apk-esde", accountApkId("esde"))
        assertEquals("bootible-account:apk-esde", accountApkAddress("esde"))
    }

    @Test
    fun fetchesTheKeptApkAndSaysWhatItIs() = runTest {
        val server = Server()
        val files = Files()
        val progress = mutableListOf<Float?>()
        val got = downloader(server, files).download(address, pkg) { progress += it }
        assertEquals(Download.Done(files.file, archive), got)
        assertArrayEquals(plain, files.file.readBytes())
        assertEquals(listOf("$id/0"), server.chunksAsked)
        assertEquals(listOf<Float?>(0f), progress)
        assertTrue(webAsked.isEmpty())
    }

    @Test
    fun tellsAKeptApkFromOneSentLaterWithoutFetchingIt() = runTest {
        val server = Server()
        val stamp = downloader(server, Files()).stampOf(address)
        assertEquals(stamp, downloader(server, Files()).stampOf(address))
        assertTrue(stamp!!.startsWith("${plain.size} "))
        // The key is not written into what is remembered.
        assertFalse(stamp.contains(key))
        assertTrue(server.chunksAsked.isEmpty())

        val otherKey = downloader(server, Files(), signedIn("ab".repeat(32))).stampOf(address)
        assertFalse(stamp == otherKey)
        val otherSize = downloader(Server(kept = Fetched.Ok(listOf(KeptFile(id, 9)))), Files()).stampOf(address)
        assertFalse(stamp == otherSize)
    }

    @Test
    fun cannotTellAKeptApkApartWhenItCannotBeAskedAbout() = runTest {
        assertEquals(null, downloader(Server(), Files(), account = null).stampOf(address))
        assertEquals(null, downloader(Server(kept = Fetched.Failed), Files()).stampOf(address))
        assertEquals(null, downloader(Server(kept = Fetched.Ok(emptyList())), Files()).stampOf(address))
        assertEquals(null, downloader(Server(), Files()).stampOf("https://example.invalid/app.apk"))
    }

    @Test
    fun handsEveryOtherAddressToTheWeb() = runTest {
        val server = Server()
        val got = downloader(server, Files()).download("https://example.invalid/app.apk", pkg) { }
        assertEquals(Download.Broken("the web"), got)
        assertEquals(listOf("https://example.invalid/app.apk"), webAsked)
        assertTrue(server.chunksAsked.isEmpty())
    }

    @Test
    fun saysWhyWhenTheDeviceCannotOpenIt() = runTest {
        val files = Files()
        assertEquals(
            Download.Unreachable(ACCOUNT_APK_SIGNED_OUT),
            downloader(Server(), files, account = null).download(address, pkg) { },
        )
        assertEquals(
            Download.Unreachable(ACCOUNT_APK_NO_KEY),
            downloader(Server(), files, AccountToken("device-token")).download(address, pkg) { },
        )
        assertEquals(
            Download.Unreachable(ACCOUNT_APK_NO_KEY),
            downloader(Server(), files, signedIn(fileKey = "not a key")).download(address, pkg) { },
        )
    }

    @Test
    fun saysWhyWhenTheAccountCannotGiveIt() = runTest {
        val files = Files()
        assertEquals(
            Download.Unreachable(ACCOUNT_APK_SIGNED_OUT),
            downloader(Server(kept = Fetched.SignedOut), files).download(address, pkg) { },
        )
        assertEquals(
            Download.Unreachable(ACCOUNT_APK_UNREACHABLE),
            downloader(Server(kept = Fetched.Failed), files).download(address, pkg) { },
        )
        assertEquals(
            Download.Unreachable(ACCOUNT_APK_NOT_KEPT),
            downloader(Server(kept = Fetched.Ok(emptyList())), files).download(address, pkg) { },
        )
    }

    @Test
    fun leavesNoHalfFileWhenAChunkDoesNotArriveOrOpen() = runTest {
        val dropped = Files()
        assertEquals(
            Download.Unreachable(ACCOUNT_APK_UNREACHABLE),
            downloader(Server(chunkAnswer = Fetched.Failed), dropped).download(address, pkg) { },
        )
        assertFalse(dropped.file.exists())

        val signedOut = Files()
        assertEquals(
            Download.Unreachable(ACCOUNT_APK_SIGNED_OUT),
            downloader(Server(chunkAnswer = Fetched.SignedOut), signedOut).download(address, pkg) { },
        )
        assertFalse(signedOut.file.exists())

        val wrongKey = Files()
        assertEquals(
            Download.Unreachable(ACCOUNT_APK_WRONG_KEY),
            downloader(Server(), wrongKey, signedIn(fileKey = "0".repeat(64))).download(address, pkg) { },
        )
        assertFalse(wrongKey.file.exists())
    }

    @Test
    fun noReasonBlamesTheDevice() {
        val reasons = listOf(
            ACCOUNT_APK_SIGNED_OUT,
            ACCOUNT_APK_NO_KEY,
            ACCOUNT_APK_UNREACHABLE,
            ACCOUNT_APK_NOT_KEPT,
            ACCOUNT_APK_WRONG_KEY,
            ACCOUNT_APK_NOT_WRITTEN,
        )
        for (reason in reasons) assertFalse(reason, Regex("fail|error|broken", RegexOption.IGNORE_CASE).containsMatchIn(reason))
    }
}
