package dev.bootible.android.core

/** A screen of the device's own settings that bootible can open, for a setting
 *  Android lets no installed app change: the person changes it there. */
enum class SettingsScreen {
    /** Android's auto-rotate setting. */
    AutoRotate,

    /** Android's Developer options, where the child-process limit is. */
    DeveloperOptions,

    /** AYN's own settings: controller style, performance mode and fan mode. */
    Ayn,
}

fun interface SettingsOpener {
    /** False when this device has no such screen. */
    fun open(screen: SettingsScreen): Boolean
}
