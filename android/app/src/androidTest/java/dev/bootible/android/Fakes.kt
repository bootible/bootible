package dev.bootible.android

import android.content.Intent
import androidx.test.platform.app.InstrumentationRegistry
import dev.bootible.android.core.ArchiveInfo
import dev.bootible.android.core.DeviceFacts
import dev.bootible.android.core.Download
import dev.bootible.android.core.InstallResult
import dev.bootible.android.core.InstalledVersion
import dev.bootible.android.core.PendingStoreApps
import dev.bootible.android.core.Resolution
import dev.bootible.android.platform.InstallPermission
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.delay
import org.junit.rules.ExternalResource

/** A device with no network and no real installs: every port is a fake. */
class FakeWorld(
    val facts: DeviceFacts = THOR,
    var permissionGranted: Boolean = true,
) {
    val installed = ConcurrentHashMap<String, InstalledVersion>()
    /** Packages whose download can't be found. */
    val unavailable = mutableSetOf<String>()
    val opened = mutableListOf<String>()
    /** The links handed to Obtainium. */
    val handedToObtainium = mutableListOf<String>()
    var hasPlayStore = true
    /** The Play Store list kept from before bootible started. */
    var pending = emptySet<String>()

    fun graph(): Graph {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        return Graph(
            catalog = Bootible.loadCatalog(context),
            installed = { installed[it] },
            resolver = { _, pkg, _ ->
                if (pkg in unavailable) Resolution.Unavailable("Couldn't reach the download site")
                else Resolution.Found("https://example.invalid/$pkg.apk", versionName = "v1.0.0")
            },
            downloader = { _, pkg, progress ->
                progress(0.5f)
                delay(150)
                val file = File(context.cacheDir, "fake-$pkg.apk").apply { writeText("fake") }
                Download.Done(file, ArchiveInfo(pkg, 1, "1.0.0"))
            },
            installer = { _, pkg ->
                delay(150)
                installed[pkg] = InstalledVersion(1, "1.0.0")
                InstallResult.Success
            },
            store = { pkg ->
                if (hasPlayStore) opened += pkg
                hasPlayStore
            },
            obtainium = { _, link -> handedToObtainium.add(link) },
            permission = object : InstallPermission {
                override fun granted() = permissionGranted
                override fun settingsIntent() = Intent()
            },
            pendingStoreApps = object : PendingStoreApps {
                override fun load() = pending
                override fun save(ids: Set<String>) {
                    pending = ids
                }
            },
            deviceFacts = { facts },
        )
    }

    companion object {
        val THOR = DeviceFacts("AYN Thor", "AYN", "1080x1920", listOf("arm64-v8a"), vendor = "ayn")
        val UNKNOWN = DeviceFacts("Pixel 7", "Google", "1080x2400", listOf("arm64-v8a"), vendor = null)
    }
}

/** Puts the fake world in place before the activity starts. */
class FakeWorldRule(val world: FakeWorld = FakeWorld()) : ExternalResource() {
    override fun before() {
        Bootible.testGraph = world.graph()
    }

    override fun after() {
        Bootible.testGraph = null
    }
}
