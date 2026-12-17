package dev.bootible.android.core

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * The Android catalog and device facts exported from @bootible/core
 * (packages/core/src/android-export.ts) into assets/catalog.json. The PC app reads
 * the same data when it sets a device up over the cable, so there is one catalog.
 */
@Serializable
data class Catalog(
    val schema: Int,
    val groups: List<CatalogGroup>,
    val defaultApps: List<String> = emptyList(),
    val devices: List<DeviceSpec> = emptyList(),
    val vendors: Map<String, VendorInfo> = emptyMap(),
    val vendorPageHosts: List<String> = emptyList(),
) {
    val apps: List<CatalogApp> get() = groups.flatMap { it.apps }

    fun app(id: String): CatalogApp? = apps.firstOrNull { it.id == id }
}

@Serializable
data class CatalogGroup(
    val id: String,
    val label: String,
    val notes: List<String> = emptyList(),
    val apps: List<CatalogApp>,
)

@Serializable
data class CatalogApp(
    val id: String,
    val name: String,
    val desc: String? = null,
    val note: String? = null,
    val recommended: Boolean = false,
    /** Uses the second screen (DS, 3DS and Wii U emulators). */
    val dualScreen: Boolean = false,
    val android: AndroidInstall,
)

@Serializable
data class AndroidInstall(
    @SerialName("package") val packageName: String,
    val source: Source,
    /** Per-processor builds that are separate apps: the package by processor type. */
    val abiPackages: Map<String, String> = emptyMap(),
    /** The Play Store's copy, when the maker gives it another package from its own
     *  download: a device that has it already has the app. */
    val playPackage: String? = null,
) {
    /** The package installed on a device with these processor types (preferred
     *  first), as androidPackageFor in core's catalog.ts. */
    fun packageFor(abis: List<String>): String =
        abis.firstNotNullOfOrNull { abiPackages[it] } ?: packageName
}

/** Where an APK comes from: the same kinds as AndroidSource in core's catalog.ts. */
@Serializable
sealed interface Source {
    @Serializable
    @SerialName("github")
    data class Github(
        val repo: String,
        val assetPattern: String,
        val prerelease: Boolean = false,
        /** The repository releases more than one app: this one's tags match it. */
        val tagPattern: String? = null,
    ) : Source

    @Serializable
    @SerialName("fdroid")
    data object Fdroid : Source

    @Serializable
    @SerialName("vendor")
    data class Vendor(val page: String) : Source

    /** The maker's own address that always gives the newest APK. */
    @Serializable
    @SerialName("url")
    data class Url(val url: String) : Source

    @Serializable
    @SerialName("play")
    data object Play : Source

    @Serializable
    @SerialName("byo")
    data class Byo(val page: String) : Source
}

@Serializable
data class DeviceSpec(
    val id: String,
    val name: String,
    val adbDetect: AdbDetect,
)

@Serializable
data class AdbDetect(
    val models: List<String>,
    val vendor: String? = null,
    val resolutions: List<String> = emptyList(),
)

@Serializable
data class VendorInfo(val name: String, val settingsPackage: String)

/** The export schema this app reads. */
const val CATALOG_SCHEMA = 2

private val catalogJson = Json {
    ignoreUnknownKeys = true
    classDiscriminator = "kind"
}

/** Parse the exported catalog; throws when it is not a schema this app reads. */
fun parseCatalog(text: String): Catalog {
    val catalog = catalogJson.decodeFromString(Catalog.serializer(), text)
    require(catalog.schema == CATALOG_SCHEMA) {
        "catalog.json is schema ${catalog.schema}; this app reads schema $CATALOG_SCHEMA"
    }
    return catalog
}
