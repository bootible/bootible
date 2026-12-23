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
    /** The devices that are not Android handhelds, to name a profile made for one. */
    val otherDevices: List<NamedDevice> = emptyList(),
    /** Apps that need Android's child-process limit turned off, which only the PC can do. */
    val childProcessApps: List<String> = emptyList(),
    val vendors: Map<String, VendorInfo> = emptyMap(),
    val vendorPageHosts: List<String> = emptyList(),
    /** Obtainium in this catalog; null in one that does not name it. */
    val obtainium: ObtainiumInfo? = null,
    /** The choices of each device setting, by the names the PC app shows. */
    val settings: DeviceSettings = DeviceSettings(),
) {
    val apps: List<CatalogApp> get() = groups.flatMap { it.apps }

    fun app(id: String): CatalogApp? = apps.firstOrNull { it.id == id }

    /** The apps shown under this one, in catalog order. */
    fun under(id: String): List<CatalogApp> = apps.filter { it.android.under == id }

    /** A choice without the apps whose parent is not chosen with them. */
    fun settle(ids: Set<String>): Set<String> =
        ids.filterTo(mutableSetOf()) { id -> app(id)?.android?.under?.let { it in ids } ?: true }
}

@Serializable
data class CatalogGroup(
    val id: String,
    val label: String,
    val notes: List<String> = emptyList(),
    val apps: List<CatalogApp>,
) {
    /** The group as the list shows it. An app that sits under another is in
     *  neither part: it is drawn under its parent (see [Catalog.under]). */
    fun rows(): GroupRows {
        val top = apps.filter { it.android.under == null }
        return GroupRows(
            rows = top.filter { it.android.source !is Source.Byo },
            brought = top.filter { it.android.source is Source.Byo },
        )
    }
}

/** A group's own rows, then the apps the person brings the APK for. */
data class GroupRows(val rows: List<CatalogApp>, val brought: List<CatalogApp>)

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
    /** How Obtainium follows it, when Obtainium is given it. */
    val obtainium: ObtainiumFollowed? = null,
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
    /** The app this one adds to: shown under it, and only chosen with it. */
    val under: String? = null,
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
data class NamedDevice(val id: String, val name: String)

@Serializable
data class AdbDetect(
    val models: List<String>,
    val vendor: String? = null,
    val resolutions: List<String> = emptyList(),
)

@Serializable
data class VendorInfo(val name: String, val settingsPackage: String)

/** Obtainium in the catalog, and the name of its one setting. */
@Serializable
data class ObtainiumInfo(
    /** Its catalog id. */
    val app: String,
    @SerialName("package") val packageName: String,
    val label: String,
)

/** Where Obtainium follows an app, as obtainiumFollowed in core's obtainium.ts. */
@Serializable
data class ObtainiumFollowed(
    val url: String,
    val author: String,
    /** Obtainium's per-app settings, as JSON text. `{abi}` in it stands for the
     *  device's processor type. */
    val additionalSettings: String? = null,
    val overrideSource: String? = null,
)

/** The export schema this app reads. */
/** One choice of a device setting. */
@Serializable
data class SettingOption(val id: String, val label: String)

/** The choices of each device setting, in the order they are shown. */
@Serializable
data class DeviceSettings(
    val controllerStyle: List<SettingOption> = emptyList(),
    val performance: List<SettingOption> = emptyList(),
    val fan: List<SettingOption> = emptyList(),
    val autoRotate: List<SettingOption> = emptyList(),
    /** What "Set up dual-screen layouts" does, as the PC app says it. */
    val dualScreenHelp: String = "",
)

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
