// Versions read from their official sources on 2026-12-12: AGP from Google's
// Maven metadata, Kotlin from its GitHub releases (AGP 9 builds Kotlin in, so
// only the Compose and serialization compiler plugins are applied).
plugins {
    id("com.android.application") version "9.5.3" apply false
    id("org.jetbrains.kotlin.plugin.compose") version "2.5.0" apply false
    id("org.jetbrains.kotlin.plugin.serialization") version "2.5.0" apply false
}
