package dev.bootible.android.core

/**
 * Which registry device this is, ported from core's device-match.ts and
 * identifyAndroidDevice (android-device.ts). The PC app matches the same
 * `adb_detect` facts over the cable; here they come from Build.MODEL, the screen
 * and the installed vendor settings app. A wrong device is worse than none.
 */

/** What the device says about itself. */
data class DeviceFacts(
    val model: String,
    val manufacturer: String,
    /** The main screen's size, "WIDTHxHEIGHT"; null when unknown. */
    val resolution: String?,
    /** Processor types, preferred first (Build.SUPPORTED_ABIS). */
    val abis: List<String>,
    /** Vendor id (Catalog.vendors) whose settings app is installed. */
    val vendor: String?,
)

/** Lowercase letters and digits only. */
fun normaliseModel(s: String): String = s.lowercase().filter { it in 'a'..'z' || it in '0'..'9' }

private val SIZE = Regex("""(\d+)\s*x\s*(\d+)""", RegexOption.IGNORE_CASE)

/** "1080x1920" and "1920x1080" are the same panel: "SHORTxLONG", or null. */
fun normaliseResolution(s: String?): String? {
    val m = s?.let { SIZE.find(it) } ?: return null
    val (a, b) = listOf(m.groupValues[1].toInt(), m.groupValues[2].toInt()).sorted()
    return "${a}x$b"
}

/** The id of the one candidate this model (and resolution) identifies, or null
 *  when none does or the evidence can't separate two. */
fun matchModel(candidates: List<DeviceSpec>, model: String?, resolution: String? = null): String? {
    val exact = model.orEmpty().trim().lowercase()
    if (exact.isEmpty()) return null
    val norm = normaliseModel(exact)
    val stages: List<(String) -> Boolean> = listOf(
        { alias -> alias.trim().lowercase() == exact },
        { alias -> normaliseModel(alias) == norm },
        { alias ->
            val a = normaliseModel(alias)
            a.length >= 4 && norm.contains(a)
        },
    )
    val res = normaliseResolution(resolution)
    for (test in stages) {
        val hits = candidates.filter { c -> c.adbDetect.models.any(test) }
        if (hits.size == 1) return hits[0].id
        if (hits.size > 1) {
            val byRes = if (res == null) emptyList() else hits.filter { c ->
                c.adbDetect.resolutions.any { normaliseResolution(it) == res }
            }
            return byRes.singleOrNull()?.id
        }
    }
    return null
}

/** The vendor whose settings app is installed, if any. */
fun vendorOf(vendors: Map<String, VendorInfo>, isInstalled: (String) -> Boolean): String? =
    vendors.entries.firstOrNull { isInstalled(it.value.settingsPackage) }?.key

/** The registry device these facts identify, or null. A device whose entry names
 *  a vendor must have that vendor's settings app, so a phone called "Thor" never
 *  matches. */
fun identifyDevice(catalog: Catalog, facts: DeviceFacts): DeviceSpec? {
    val candidates = catalog.devices.filter { it.adbDetect.vendor == null || it.adbDetect.vendor == facts.vendor }
    val id = matchModel(candidates, facts.model, facts.resolution) ?: return null
    return candidates.firstOrNull { it.id == id }
}
