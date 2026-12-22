package dev.bootible.android.core

import java.math.BigInteger
import java.nio.ByteBuffer
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.PrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull

/**
 * Files a person keeps in their bootible account (the pictures for Cocoon's
 * screens), read on the handheld.
 *
 * A kept file is encrypted before it leaves the PC, and the server never has its
 * key (packages/core/src/account-files.ts). The keys reach this device from the
 * person's phone when they sign in: the app shows a one-time public key in its QR
 * code, the phone locks the keys for it, and the app opens them with the private
 * half (packages/core/src/link-secrets.ts). Everything here matches those two
 * files; src/test/fixtures/link-files.json, locked by @bootible/core, is opened
 * by AccountFilesTest.
 */

/** A kept file's name and the key that opens its chunks (64 hex characters). */
@Serializable
data class FileKey(val name: String, val key: String)

/** A file the account keeps, as the server lists it. */
@Serializable
data class KeptFile(val id: String, val size: Long)

private val filesJson = Json { ignoreUnknownKeys = true }

@Serializable
private data class FilesBody(val files: List<KeptFile>)

/** The account's kept files. Null when the text is not a list of them. */
fun parseKeptFiles(text: String): List<KeptFile>? =
    runCatching { filesJson.decodeFromString(FilesBody.serializer(), text) }.getOrNull()?.files

/** Plain bytes in one chunk. Every chunk but the last is exactly this long. */
const val FILE_CHUNK_BYTES = 4L * 1024 * 1024

/** How many chunks a file of this size is cut into. */
fun chunkCount(size: Long): Int = ((size + FILE_CHUNK_BYTES - 1) / FILE_CHUNK_BYTES).toInt()

private val HEX_KEY = Regex("^[0-9a-f]{64}$")

/** A file key's 32 bytes. Null when the text is not one. */
fun fileKeyBytes(hex: String): ByteArray? =
    if (HEX_KEY.matches(hex)) ByteArray(32) { hex.substring(it * 2, it * 2 + 2).toInt(16).toByte() } else null

private const val GCM_TAG_BITS = 128
private const val IV_BYTES = 12

/** Decrypt chunk `index` of `count`; null when it is not that chunk or was changed. */
fun openChunk(key: ByteArray, index: Int, count: Int, sealed: ByteArray): ByteArray? = runCatching {
    // The chunk's place is its nonce, and is bound in so chunks can't be reordered.
    val iv = ByteBuffer.allocate(IV_BYTES).putInt(8, index).array()
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(GCM_TAG_BITS, iv))
    cipher.updateAAD("bootible-file-v1|$index|$count".toByteArray())
    cipher.doFinal(sealed)
}.getOrNull()

/** The device's one-time pair for a sign-in. `publicKey` is the raw point,
 *  base64url without padding: what goes in the QR code. */
class LinkKeyPair(val publicKey: String, val privateKey: PrivateKey)

private const val POINT_BYTES = 65
private const val COORDINATE_BYTES = 32

private fun p256(): ECParameterSpec =
    AlgorithmParameters.getInstance("EC").apply { init(ECGenParameterSpec("secp256r1")) }
        .getParameterSpec(ECParameterSpec::class.java)

/** A coordinate as exactly 32 bytes, whatever sign byte or leading zeros BigInteger gives. */
private fun coordinate(value: BigInteger): ByteArray {
    val bytes = value.toByteArray()
    val out = ByteArray(COORDINATE_BYTES)
    val take = minOf(bytes.size, COORDINATE_BYTES)
    System.arraycopy(bytes, bytes.size - take, out, COORDINATE_BYTES - take, take)
    return out
}

fun newLinkKeyPair(): LinkKeyPair {
    val pair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
    val w = (pair.public as ECPublicKey).w
    val point = byteArrayOf(0x04) + coordinate(w.affineX) + coordinate(w.affineY)
    return LinkKeyPair(Base64.getUrlEncoder().withoutPadding().encodeToString(point), pair.private)
}

private val REQUEST_ID = Regex("^[a-f0-9]{32}$")

/** HKDF-SHA-256, one block: 32 bytes of key. */
private fun hkdf(secret: ByteArray, salt: ByteArray, info: ByteArray): ByteArray {
    val mac = Mac.getInstance("HmacSHA256")
    mac.init(SecretKeySpec(salt, "HmacSHA256"))
    val extracted = mac.doFinal(secret)
    mac.init(SecretKeySpec(extracted, "HmacSHA256"))
    mac.update(info)
    mac.update(1.toByte())
    return mac.doFinal()
}

/** The key the phone and this device both reach: ECDH P-256, then HKDF salted
 *  with the request's id, which ties a bundle to its request. */
private fun sharedKey(mine: PrivateKey, theirs: String, requestId: String): ByteArray? {
    if (!REQUEST_ID.matches(requestId)) return null
    val point = runCatching { Base64.getUrlDecoder().decode(theirs) }.getOrNull() ?: return null
    if (point.size != POINT_BYTES || point[0] != 0x04.toByte()) return null
    return runCatching {
        val x = BigInteger(1, point.copyOfRange(1, 1 + COORDINATE_BYTES))
        val y = BigInteger(1, point.copyOfRange(1 + COORDINATE_BYTES, POINT_BYTES))
        val other = KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(ECPoint(x, y), p256()))
        val secret = KeyAgreement.getInstance("ECDH").apply {
            init(mine)
            doPhase(other, true)
        }.generateSecret()
        val salt = ByteArray(16) { requestId.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
        hkdf(secret, salt, "bootible-link-secrets-v1".toByteArray())
    }.getOrNull()
}

/**
 * Open the bundle the phone left for this sign-in: the names and keys of the
 * files the account keeps, by file id. Null for anything that will not open; an
 * entry that is not a name and a key is left out.
 */
fun openLinkFiles(privateKey: PrivateKey, requestId: String, bundle: String): Map<String, FileKey>? {
    val parsed = runCatching { filesJson.parseToJsonElement(bundle) }.getOrNull() as? JsonObject ?: return null
    if ((parsed["v"] as? JsonPrimitive)?.intOrNull != 1) return null
    val epk = (parsed["epk"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return null
    val sealedText = (parsed["sealed"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return null
    val key = sharedKey(privateKey, epk, requestId) ?: return null
    val sealed = runCatching { Base64.getDecoder().decode(sealedText) }.getOrNull() ?: return null
    if (sealed.size <= IV_BYTES) return null
    val text = runCatching {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(GCM_TAG_BITS, sealed, 0, IV_BYTES))
        String(cipher.doFinal(sealed, IV_BYTES, sealed.size - IV_BYTES))
    }.getOrNull() ?: return null
    val opened = runCatching { filesJson.parseToJsonElement(text) }.getOrNull() as? JsonObject ?: return null
    if ((opened["v"] as? JsonPrimitive)?.intOrNull != 1) return null
    val files = opened["files"] as? JsonObject ?: return null
    val out = LinkedHashMap<String, FileKey>()
    for ((id, held) in files) {
        val entry = held as? JsonObject ?: continue
        val name = (entry["name"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: continue
        val fileKey = (entry["key"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: continue
        if (HEX_KEY.matches(fileKey)) out[id] = FileKey(name, fileKey)
    }
    return out
}
