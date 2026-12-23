package dev.bootible.android.platform

import android.app.ActivityManager
import android.content.Context
import android.os.Build
import android.os.Environment
import android.os.storage.StorageManager
import dev.bootible.android.core.AzaharConfig
import dev.bootible.android.core.AzaharFiles
import java.io.File

/**
 * Azahar's settings files on the device's shared storage. Azahar keeps them in
 * `config/config.ini` inside the folder the person chose on its first run: on
 * internal storage at most two folders down, or one folder down on a card (the
 * same places the PC app looks, AZAHAR_CONFIG_GLOBS in core's android-device.ts).
 */
class DeviceAzaharFiles(private val context: Context) : AzaharFiles {
    override fun allowed(): Boolean? =
        if (Build.VERSION.SDK_INT >= 30) Environment.isExternalStorageManager() else null

    override fun configs(): List<AzaharConfig>? = runCatching {
        val internal = Environment.getExternalStorageDirectory()
        val top = internal.listFiles()?.filter { it.isDirectory } ?: return null
        val folders = top + top.flatMap(::foldersIn) + cards(internal).flatMap(::foldersIn)
        folders.map { File(it, "config/config.ini") }
            .filter { it.isFile }
            .mapNotNull { file -> runCatching { AzaharConfig(file.path, file.readText()) }.getOrNull() }
    }.getOrNull()

    override fun write(path: String, text: String): Boolean =
        runCatching {
            File(path).writeText(text)
            true
        }.getOrDefault(false)

    override fun stop(pkg: String) {
        // Ends it only while it is in the background, which it is with bootible in front.
        runCatching { context.getSystemService(ActivityManager::class.java)?.killBackgroundProcesses(pkg) }
    }

    private fun foldersIn(folder: File): List<File> = folder.listFiles()?.filter { it.isDirectory }.orEmpty()

    /** The storage cards in the device, apart from its own storage. */
    private fun cards(internal: File): List<File> {
        if (Build.VERSION.SDK_INT < 30) return emptyList()
        val volumes = context.getSystemService(StorageManager::class.java)?.storageVolumes.orEmpty()
        return volumes.mapNotNull { it.directory }.filter { it != internal }
    }
}
