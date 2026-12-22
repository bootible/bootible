package dev.bootible.android.platform

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import dev.bootible.android.core.AccountApi
import dev.bootible.android.core.AccountToken
import dev.bootible.android.core.Fetched
import dev.bootible.android.core.KeptFile
import dev.bootible.android.core.LinkAnswer
import dev.bootible.android.core.LinkStart
import dev.bootible.android.core.ProfileSave
import dev.bootible.android.core.ProfileSummary
import dev.bootible.android.core.Saved
import dev.bootible.android.core.SavedProfile
import dev.bootible.android.core.SignInRow
import dev.bootible.android.core.StartAnswer
import dev.bootible.android.core.Taken
import dev.bootible.android.core.TokenStore
import dev.bootible.android.core.parseAccountToken
import dev.bootible.android.core.parseKeptFiles
import dev.bootible.android.core.parseLinkAnswer
import dev.bootible.android.core.parseLinkStart
import dev.bootible.android.core.parseProfileList
import dev.bootible.android.core.parseSavedProfile
import dev.bootible.android.core.parseSignIns
import dev.bootible.android.core.saveBody
import dev.bootible.android.core.savedAnswer
import dev.bootible.android.core.startBody
import dev.bootible.android.core.toJson
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** A status and the body that came with it; the body only when the status is a success. */
private class Reply(val status: Int, val text: String?)

/**
 * The account server over HTTPS. The app sends no Origin header and no cookie:
 * what it holds is the request's secret, then its own token.
 */
class HttpAccountApi(private val base: String) : AccountApi {
    private fun open(path: String, method: String, headers: Map<String, String>): HttpURLConnection =
        (URL("$base$path").openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 15_000
            readTimeout = 30_000
            setRequestProperty("User-Agent", "bootible")
            for ((name, value) in headers) setRequestProperty(name, value)
        }

    private fun call(
        path: String,
        method: String = "GET",
        headers: Map<String, String> = emptyMap(),
        body: String? = null,
    ): Reply {
        val c = open(path, method, headers)
        try {
            if (body != null) {
                c.doOutput = true
                c.setRequestProperty("Content-Type", "application/json")
                c.outputStream.use { it.write(body.toByteArray()) }
            }
            val status = c.responseCode
            if (status !in 200..299) return Reply(status, null)
            return Reply(status, c.inputStream.bufferedReader().use { it.readText() })
        } finally {
            c.disconnect()
        }
    }

    override suspend fun startLink(device: String): StartAnswer = withContext(Dispatchers.IO) {
        try {
            val reply = call("/api/link", method = "POST", body = startBody(device))
            val link = reply.text?.let(::parseLinkStart)
            if (link != null) StartAnswer.Started(link) else StartAnswer.Refused(reply.status)
        } catch (e: IOException) {
            StartAnswer.Unreachable
        }
    }

    override suspend fun collect(link: LinkStart): LinkAnswer? = withContext(Dispatchers.IO) {
        try {
            call("/api/link/${link.id}", headers = mapOf("X-Link-Secret" to link.secret)).text?.let(::parseLinkAnswer)
        } catch (e: IOException) {
            null
        }
    }

    override suspend fun signOut(token: String): Boolean = withContext(Dispatchers.IO) {
        try {
            val status = call(
                "/api/device/sign-out",
                method = "POST",
                headers = mapOf("Authorization" to "Device $token"),
            ).status
            // 401: the server already stopped taking it, which is what signing out asks for.
            status in 200..299 || status == 401
        } catch (e: IOException) {
            false
        }
    }

    /** A read with the device's token: parsed, refused as signed out, or failed. */
    private suspend fun <T : Any> read(token: String, path: String, parse: (String) -> T?): Fetched<T> =
        withContext(Dispatchers.IO) {
            try {
                val reply = call(path, headers = mapOf("Authorization" to "Device $token"))
                when {
                    reply.status == 401 -> Fetched.SignedOut
                    else -> reply.text?.let(parse)?.let { Fetched.Ok(it) } ?: Fetched.Failed
                }
            } catch (e: IOException) {
                Fetched.Failed
            }
        }

    override suspend fun profiles(token: String): Fetched<List<ProfileSummary>> =
        read(token, "/api/profiles", ::parseProfileList)

    override suspend fun profile(token: String, id: String): Fetched<SavedProfile> =
        read(token, "/api/profiles/${URLEncoder.encode(id, "UTF-8")}", ::parseSavedProfile)

    override suspend fun saveProfile(token: String, save: ProfileSave): Saved = withContext(Dispatchers.IO) {
        try {
            val reply = call(
                "/api/profiles/${URLEncoder.encode(save.id, "UTF-8")}",
                method = "PUT",
                headers = mapOf("Authorization" to "Device $token"),
                body = saveBody(save),
            )
            savedAnswer(reply.status, reply.text, changing = save.expectVersion != null)
        } catch (e: IOException) {
            Saved.Failed
        }
    }

    override suspend fun signIns(token: String): Fetched<List<SignInRow>> =
        read(token, "/api/device/sign-ins", ::parseSignIns)

    override suspend fun takeFiles(link: LinkStart): Taken? = withContext(Dispatchers.IO) {
        try {
            val reply = call("/api/link/${link.id}/secrets", headers = mapOf("X-Link-Secret" to link.secret))
            val bundle = reply.text
            when {
                reply.status == 204 -> Taken.Waiting
                reply.status == 404 -> Taken.Gone
                reply.status == 200 && bundle != null -> Taken.Bundle(bundle)
                else -> null
            }
        } catch (e: IOException) {
            null
        }
    }

    override suspend fun files(token: String): Fetched<List<KeptFile>> =
        read(token, "/api/files", ::parseKeptFiles)

    override suspend fun fileChunk(token: String, id: String, index: Int): Fetched<ByteArray> =
        withContext(Dispatchers.IO) {
            try {
                val c = open(
                    "/api/files/${URLEncoder.encode(id, "UTF-8")}/chunks/$index",
                    "GET",
                    mapOf("Authorization" to "Device $token"),
                )
                try {
                    when (c.responseCode) {
                        401 -> Fetched.SignedOut
                        in 200..299 -> Fetched.Ok(c.inputStream.use { it.readBytes() })
                        else -> Fetched.Failed
                    }
                } finally {
                    c.disconnect()
                }
            } catch (e: IOException) {
                Fetched.Failed
            }
        }

    override fun phoneAddress(link: LinkStart): String = "$base/link/${link.id}"
}

/**
 * The token, kept in the app's own storage and locked with a key that never
 * leaves the Android Keystore. A copy of the app's files without the device is
 * no use; a token that can't be unlocked reads as signed out.
 */
class KeystoreTokenStore(context: Context) : TokenStore {
    private val prefs = context.getSharedPreferences("account", Context.MODE_PRIVATE)

    private fun key(): SecretKey {
        val store = KeyStore.getInstance(KEYSTORE).apply { load(null) }
        (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE).apply { init(spec) }.generateKey()
    }

    override fun load(): AccountToken? {
        val iv = prefs.getString(IV, null) ?: return null
        val sealed = prefs.getString(SEALED, null) ?: return null
        return runCatching {
            val cipher = Cipher.getInstance(TRANSFORM)
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(TAG_BITS, Base64.decode(iv, Base64.NO_WRAP)))
            parseAccountToken(String(cipher.doFinal(Base64.decode(sealed, Base64.NO_WRAP))))
        }.getOrNull()
    }

    override fun save(token: AccountToken) {
        val cipher = Cipher.getInstance(TRANSFORM)
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val sealed = cipher.doFinal(token.toJson().toByteArray())
        prefs.edit()
            .putString(IV, Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
            .putString(SEALED, Base64.encodeToString(sealed, Base64.NO_WRAP))
            .apply()
    }

    override fun clear() {
        prefs.edit().clear().apply()
    }

    private companion object {
        const val KEYSTORE = "AndroidKeyStore"
        const val ALIAS = "bootible-account"
        const val TRANSFORM = "AES/GCM/NoPadding"
        const val TAG_BITS = 128
        const val IV = "iv"
        const val SEALED = "sealed"
    }
}
