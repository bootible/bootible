package dev.bootible.android.core

import java.io.File
import java.io.IOException
import java.security.MessageDigest

/**
 * The APKs a person keeps in their bootible account (EmuDeck, ES-DE: sold by
 * their makers), installed on the handheld.
 *
 * The bootible app on a PC sends the file, encrypted, under the id `apk-<app>`
 * (packages/app/src/main/account-apks.ts). Its key reaches this device from the
 * person's phone when they sign in, with the keys of every other kept file
 * (AccountFiles.kt). So an app whose key is here can be installed with nothing
 * chosen on the device.
 */

/** The start of the address of a file the account keeps; its id follows. */
const val ACCOUNT_FILE = "bootible-account:"

/** An app's APK in the account: the id the PC app keeps it under. */
fun accountApkId(appId: String): String = "apk-$appId"

/** The address the install run fetches an app's kept APK from. */
fun accountApkAddress(appId: String): String = ACCOUNT_FILE + accountApkId(appId)

// Why a kept APK was not fetched. None of these says the device is wrong, so
// each is a skip with what to do next.
const val ACCOUNT_APK_SIGNED_OUT = "Sign in to your bootible account again to get its APK"
const val ACCOUNT_APK_NO_KEY =
    "This device wasn't sent your saved files. Sign in again and send them from your phone."
const val ACCOUNT_APK_UNREACHABLE = "Couldn't reach your bootible account to get its APK. Try again."
const val ACCOUNT_APK_NOT_KEPT =
    "Your account no longer keeps its APK. Add it again in the bootible app on a PC."
const val ACCOUNT_APK_WRONG_KEY =
    "The APK in your account couldn't be opened. Sign in again and send your saved files from your phone."
const val ACCOUNT_APK_NOT_WRITTEN = "Couldn't save its APK on this device"

/** Where a fetched APK is written on the device, and what the file says it is. */
interface ApkFiles {
    fun fileFor(pkg: String): File

    /** Null when the file is not an Android app. */
    fun archive(file: File): ArchiveInfo?
}

/**
 * Fetches an APK the account keeps, and hands every other address to `web`.
 * The file is read a chunk at a time, so a large APK is never whole in memory.
 */
class AccountDownloader(
    private val web: Downloader,
    private val api: AccountApi,
    private val account: () -> AccountToken?,
    private val files: ApkFiles,
) : Downloader {
    /**
     * A kept file's key comes from its contents (packages/core/src/account-files.ts),
     * so a file sent again under the same id has the same key only when it is the
     * same file. The stamp is a digest of the key: the key itself is not kept.
     * Null when this device can't tell: signed out, no key, or no answer.
     */
    override suspend fun stampOf(address: String): String? {
        if (!address.startsWith(ACCOUNT_FILE)) return web.stampOf(address)
        val id = address.removePrefix(ACCOUNT_FILE)
        val token = account() ?: return null
        val key = token.files[id]?.key ?: return null
        val held = (api.files(token.token) as? Fetched.Ok)?.value?.firstOrNull { it.id == id } ?: return null
        val mark = MessageDigest.getInstance("SHA-256").digest("bootible-kept-file|$key".toByteArray())
        return "${held.size} " + mark.take(8).joinToString("") { "%02x".format(it) }
    }

    override suspend fun download(url: String, pkg: String, onProgress: (Float?) -> Unit): Download {
        if (!url.startsWith(ACCOUNT_FILE)) return web.download(url, pkg, onProgress)
        val id = url.removePrefix(ACCOUNT_FILE)
        val token = account() ?: return Download.Unreachable(ACCOUNT_APK_SIGNED_OUT)
        val key = token.files[id]?.let { fileKeyBytes(it.key) } ?: return Download.Unreachable(ACCOUNT_APK_NO_KEY)
        val kept = when (val list = api.files(token.token)) {
            Fetched.SignedOut -> return Download.Unreachable(ACCOUNT_APK_SIGNED_OUT)
            Fetched.Failed -> return Download.Unreachable(ACCOUNT_APK_UNREACHABLE)
            is Fetched.Ok -> list.value
        }
        val held = kept.firstOrNull { it.id == id } ?: return Download.Unreachable(ACCOUNT_APK_NOT_KEPT)
        val count = chunkCount(held.size)
        val file = files.fileFor(pkg)
        val stopped: Download? = try {
            file.outputStream().use { out ->
                for (index in 0 until count) {
                    onProgress(index.toFloat() / count)
                    val sealed = when (val chunk = api.fileChunk(token.token, id, index)) {
                        Fetched.SignedOut -> return@use Download.Unreachable(ACCOUNT_APK_SIGNED_OUT)
                        Fetched.Failed -> return@use Download.Unreachable(ACCOUNT_APK_UNREACHABLE)
                        is Fetched.Ok -> chunk.value
                    }
                    val plain = openChunk(key, index, count, sealed)
                        ?: return@use Download.Unreachable(ACCOUNT_APK_WRONG_KEY)
                    out.write(plain)
                }
                null
            }
        } catch (e: IOException) {
            Download.Unreachable(ACCOUNT_APK_NOT_WRITTEN)
        }
        if (stopped != null) {
            file.delete()
            return stopped
        }
        return Download.Done(file, files.archive(file))
    }
}
