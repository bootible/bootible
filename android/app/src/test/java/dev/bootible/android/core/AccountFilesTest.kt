package dev.bootible.android.core

import java.io.File
import java.security.KeyFactory
import java.security.spec.PKCS8EncodedKeySpec
import java.util.Base64
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** What a phone locks with @bootible/core, this app opens: the example in
 *  src/test/fixtures/link-files.json is locked there
 *  (scripts/make-link-files-fixture.ts) and opened by core's own test too. */
class AccountFilesTest {
    @Serializable
    private data class Chunk(val key: String, val index: Int, val count: Int, val plain: String, val sealed: String)

    @Serializable
    private data class Fixture(
        val requestId: String,
        val publicKey: String,
        val privateKey: String,
        val bundle: JsonElement,
        val files: Map<String, FileKey>,
        val chunk: Chunk,
    )

    private val fixture = Json.decodeFromString(
        Fixture.serializer(),
        File("src/test/fixtures/link-files.json").readText(),
    )
    private val privateKey = KeyFactory.getInstance("EC")
        .generatePrivate(PKCS8EncodedKeySpec(Base64.getDecoder().decode(fixture.privateKey)))
    private val bundle = fixture.bundle.toString()

    @Test
    fun opensWhatThePhoneLockedForThisDevice() {
        assertEquals(2, fixture.files.size)
        assertEquals(fixture.files, openLinkFiles(privateKey, fixture.requestId, bundle))
    }

    @Test
    fun opensNothingWithAnotherKeyOrForAnotherRequest() {
        assertNull(openLinkFiles(newLinkKeyPair().privateKey, fixture.requestId, bundle))
        assertNull(openLinkFiles(privateKey, "f".repeat(32), bundle))
        assertNull(openLinkFiles(privateKey, "not a request", bundle))
        assertNull(openLinkFiles(privateKey, fixture.requestId, "not json"))
        assertNull(openLinkFiles(privateKey, fixture.requestId, """{"v":2,"epk":"x","sealed":"AAAA"}"""))
    }

    @Test
    fun opensAChunkLockedTheWayAKeptFilesChunksAre() {
        val chunk = fixture.chunk
        val key = fileKeyBytes(chunk.key)
        assertNotNull(key)
        val sealed = Base64.getDecoder().decode(chunk.sealed)
        assertArrayEquals(Base64.getDecoder().decode(chunk.plain), openChunk(key!!, chunk.index, chunk.count, sealed))
        // Not that chunk, not that many chunks, or changed on the way: nothing.
        assertNull(openChunk(key, 1, chunk.count, sealed))
        assertNull(openChunk(key, chunk.index, 2, sealed))
        assertNull(openChunk(key, chunk.index, chunk.count, sealed.copyOf().also { it[0] = (it[0] + 1).toByte() }))
        assertNull(openChunk(ByteArray(32), chunk.index, chunk.count, sealed))
    }

    @Test
    fun readsAFileKeyOnlyWhenItIsOne() {
        assertEquals(32, fileKeyBytes("ab".repeat(32))?.size)
        assertEquals(0xab.toByte(), fileKeyBytes("ab".repeat(32))?.get(0))
        assertNull(fileKeyBytes("ab".repeat(31)))
        assertNull(fileKeyBytes("AB".repeat(32)))
        assertNull(fileKeyBytes("zz".repeat(32)))
    }

    @Test
    fun cutsAFileIntoFourMebibyteChunks() {
        assertEquals(1, chunkCount(1))
        assertEquals(1, chunkCount(FILE_CHUNK_BYTES))
        assertEquals(2, chunkCount(FILE_CHUNK_BYTES + 1))
        assertEquals(3, chunkCount(10L * 1024 * 1024))
    }

    @Test
    fun readsTheAccountsKeptFiles() {
        val text = """{"files":[
            {"id":"cocoon-0123","ref":"r1","size":2048,"info_enc":"x","updated_at":7},
            {"id":"apk-esde","ref":"r2","size":150000000,"info_enc":"y","updated_at":9}
        ]}"""
        assertEquals(listOf(KeptFile("cocoon-0123", 2048), KeptFile("apk-esde", 150_000_000)), parseKeptFiles(text))
        assertEquals(emptyList<KeptFile>(), parseKeptFiles("""{"files":[]}"""))
        assertNull(parseKeptFiles("""{"error":"unauthorized"}"""))
        assertNull(parseKeptFiles("<html>"))
    }

    @Test
    fun aPairsPublicHalfIsTheRawPointAsThePhoneReadsIt() {
        val point = Base64.getUrlDecoder().decode(newLinkKeyPair().publicKey)
        assertEquals(65, point.size)
        assertEquals(4.toByte(), point[0])
    }
}
