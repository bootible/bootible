plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

// Each CI run builds a higher version, so a newer APK installs over an older one.
val runNumber = providers.environmentVariable("GITHUB_RUN_NUMBER").orNull?.toIntOrNull()
val buildNumber = runNumber ?: 1

// A release build (the Release workflow, on a v2.* tag) takes its version from
// the tag: versionName is the tag without its "v", which the app compares with
// the newest release to find its own update (core/SelfUpdate.kt).
val releaseTag = providers.environmentVariable("BOOTIBLE_RELEASE_TAG").orNull?.takeIf { it.isNotBlank() }

// The private release key, which only the Release workflow has: it writes the
// keystore from a repository secret and passes its path and password here. A
// tagged release must have it, so no release is ever signed with the debug key.
val releaseKeystore = providers.environmentVariable("BOOTIBLE_ANDROID_KEYSTORE").orNull
    ?.takeIf { it.isNotBlank() }?.let(::file)
val releaseKeyPassword = providers.environmentVariable("BOOTIBLE_ANDROID_KEY_PASSWORD").orNull.orEmpty()
if (releaseTag != null && releaseKeystore == null) {
    error("Release $releaseTag needs the release key: BOOTIBLE_ANDROID_KEYSTORE is not set")
}

// A test feed that a debug build looks at for its own update instead of GitHub:
// the self-update emulator test (ci/self-update-test.py) serves it on the CI
// machine, which the emulator reaches at 10.0.2.2. Debug builds only, and only an
// address on the test machine; a release build never takes it.
val selfUpdateFeed = providers.environmentVariable("BOOTIBLE_CI_SELF_UPDATE_FEED").orNull?.takeIf { it.isNotBlank() }
if (selfUpdateFeed != null) {
    if (releaseTag != null) {
        error("Release $releaseTag can't use a test update feed: unset BOOTIBLE_CI_SELF_UPDATE_FEED")
    }
    require(Regex("""^http://(10\.0\.2\.2|127\.0\.0\.1):\d+$""").matches(selfUpdateFeed)) {
        "BOOTIBLE_CI_SELF_UPDATE_FEED must be http://10.0.2.2:PORT or http://127.0.0.1:PORT, not $selfUpdateFeed"
    }
}

// The account server the app signs in to. A release always talks to production;
// a test build can be pointed at staging with BOOTIBLE_API_BASE.
val apiBase = providers.environmentVariable("BOOTIBLE_API_BASE").orNull?.takeIf { it.isNotBlank() }
if (apiBase != null) {
    if (releaseTag != null) {
        error("Release $releaseTag can't use another account server: unset BOOTIBLE_API_BASE")
    }
    require(Regex("""^https://[a-z0-9.-]+\.bootible\.dev$""").matches(apiBase)) {
        "BOOTIBLE_API_BASE must be https://<name>.bootible.dev, not $apiBase"
    }
}

/**
 * A version code that rises with each release and stays above every CI build's
 * run number: major, minor and patch, then alpha (1), beta (2), rc (3) or the
 * release itself (9), then the pre-release number. v2.0.0-alpha.2 is 20000102.
 */
fun releaseVersionCode(tag: String): Int {
    val m = Regex("""^v?(\d+)\.(\d+)\.(\d+)(?:-(alpha|beta|rc)\.(\d+))?$""").matchEntire(tag)
        ?: error("Release tag $tag is not vMAJOR.MINOR.PATCH or vMAJOR.MINOR.PATCH-(alpha|beta|rc).N")
    val (major, minor, patch, stage, n) = m.destructured
    val stageRank = when (stage) {
        "alpha" -> 1
        "beta" -> 2
        "rc" -> 3
        else -> 9
    }
    val number = n.ifEmpty { "0" }.toInt()
    require(minor.toInt() < 100 && patch.toInt() < 100 && number < 100) { "Release tag $tag has a part over 99" }
    return major.toInt() * 10_000_000 + minor.toInt() * 100_000 + patch.toInt() * 1_000 + stageRank * 100 + number
}

android {
    namespace = "dev.bootible.android"
    // Compose 1.13 needs Android 17's minor SDK 37.1 to compile against.
    compileSdk {
        version = release(37) {
            minorApiLevel = 1
        }
    }

    defaultConfig {
        applicationId = "dev.bootible.android"
        minSdk = 29
        targetSdk = 37
        versionCode = releaseTag?.let(::releaseVersionCode) ?: buildNumber
        versionName = releaseTag?.removePrefix("v") ?: "0.1.$buildNumber"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        buildConfigField("String", "API_BASE", "\"${apiBase ?: "https://api.bootible.dev"}\"")
    }

    signingConfigs {
        // A debug key kept in the repo (not a secret), so every test build
        // installs over the last one on the same handheld. It signs nothing that
        // is released.
        getByName("debug") {
            storeFile = file("debug.keystore")
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
        if (releaseKeystore != null) {
            create("release") {
                storeFile = releaseKeystore
                storePassword = releaseKeyPassword
                keyAlias = "bootible"
                keyPassword = releaseKeyPassword
            }
        }
    }

    // Only copies signed with the release key update themselves (see Bootible.kt):
    // a test build signed with the debug key would be offered a release it can't
    // install over. The exception is a debug build given the test feed, which
    // offers it debug-signed builds.
    buildTypes {
        getByName("debug") {
            signingConfig = signingConfigs.getByName("debug")
            buildConfigField("boolean", "SELF_UPDATE", (releaseKeystore != null || selfUpdateFeed != null).toString())
            buildConfigField("String", "SELF_UPDATE_FEED", "\"${selfUpdateFeed.orEmpty()}\"")
        }
        getByName("release") {
            signingConfig = signingConfigs.getByName(if (releaseKeystore != null) "release" else "debug")
            buildConfigField("boolean", "SELF_UPDATE", (releaseKeystore != null).toString())
            buildConfigField("String", "SELF_UPDATE_FEED", "\"\"")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2026.12.00")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.11.1")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.11.1")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.13.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
    // Draws the sign-in QR code. The encoder only: no camera, no Android parts.
    implementation("com.google.zxing:core:3.5.4")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.11.0")

    androidTestImplementation(composeBom)
    androidTestImplementation("androidx.compose.ui:ui-test-junit4")
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
    androidTestImplementation("androidx.test:runner:1.7.0")
    androidTestImplementation("androidx.test:core:1.7.0")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.7.0")
    androidTestImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.11.0")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}
