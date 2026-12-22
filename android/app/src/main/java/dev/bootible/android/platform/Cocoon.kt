package dev.bootible.android.platform

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import dev.bootible.android.core.COCOON_PICTURE_NAMES
import dev.bootible.android.core.CocoonFolder
import java.io.File

/**
 * Cocoon's themes folder on the device's shared storage, where the PC app puts
 * bootible's theme over the cable (COCOON_THEME_DIR in core's android-device.ts).
 * An app may write in another app's folder there only with "All files access",
 * which the person turns on in Settings; Android 10 has no such setting.
 */
class DeviceCocoonFolder(private val context: Context) : CocoonFolder {
    private val themes = File(Environment.getExternalStorageDirectory(), "Cocoon/themes")
    private val theme = File(themes, "bootible-b0071b1e")
    private val mark = File(theme, ".bootible")

    override fun allowed(): Boolean? =
        if (Build.VERSION.SDK_INT >= 30) Environment.isExternalStorageManager() else null

    override fun themesExist(): Boolean = themes.isDirectory

    override fun marker(): String? = runCatching { mark.readText() }.getOrNull()

    override fun write(pictures: Map<String, ByteArray>, themeJson: String, marker: String): Boolean =
        runCatching {
            val walls = File(theme, "wallpapers")
            if (!walls.isDirectory && !walls.mkdirs()) return false
            for (stale in COCOON_PICTURE_NAMES - pictures.keys) File(walls, stale).delete()
            for ((name, bytes) in pictures) File(walls, name).writeBytes(bytes)
            File(theme, "theme.json").writeText(themeJson)
            mark.writeText(marker)
            true
        }.getOrDefault(false)

    /** The Settings screen where the person allows it; null where Android has none. */
    fun settingsIntent(): Intent? =
        if (Build.VERSION.SDK_INT >= 30) {
            Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:${context.packageName}"))
        } else {
            null
        }
}
