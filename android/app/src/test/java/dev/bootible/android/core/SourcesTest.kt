package dev.bootible.android.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The cases from core's android-sources.test.ts, so the two ports agree. */
class SourcesTest {
    @Test
    fun `Decomp Buddy's page gives the Android build it links`() {
        val apk = "https://github.com/TanookiStudios/decomp-buddy/releases/download/v0.30.4/Decomp.Buddy-Android-0.1.0.apk"
        val html = """<a href="https://github.com/TanookiStudios/decomp-buddy/releases/latest/download/Decomp.Buddy-x86_64.flatpak">Deck</a><a href="$apk">Android</a>"""
        assertEquals(listOf(apk), vendorApkCandidates("https://decompbuddy.com/download", html))
        assertEquals(emptyList<String>(), vendorApkCandidates("https://decompbuddy.com/download", "<html>"))
    }

    @Test
    fun `PokeDaisy's page gives the release, not the beta`() {
        val html = """<a href="/dl/v1.7.2-beta.3/PokeDaisy-1.7.2-beta.3.apk">Beta</a><a href="/dl/v1.7.1/PokeDaisy-1.7.1.apk">Android</a>"""
        assertEquals(
            listOf("https://pokedaisy.com/dl/v1.7.1/PokeDaisy-1.7.1.apk"),
            vendorApkCandidates("https://pokedaisy.com/", html),
        )
        assertEquals(emptyList<String>(), vendorApkCandidates("https://pokedaisy.com/", "<html>"))
    }

    @Test
    fun `Firefox's address is built from Mozilla's version list, for the processor`() {
        val page = "https://product-details.mozilla.org/1.0/mobile_versions.json"
        val json = """{"alpha_version":"164.0a1","version":"162.0.1"}"""
        fun apk(abi: String) =
            "https://ftp.mozilla.org/pub/fenix/releases/162.0.1/android/fenix-162.0.1-android-$abi/fenix-162.0.1.multi.android-$abi.apk"
        assertEquals(listOf(apk("arm64-v8a")), vendorApkCandidates(page, json))
        assertEquals(
            listOf(apk("armeabi-v7a"), apk("arm64-v8a")),
            vendorApkCandidates(page, json, abis = listOf("armeabi-v7a", "armeabi")),
        )
        assertEquals(emptyList<String>(), vendorApkCandidates(page, """{"version":"../evil"}"""))
        assertEquals(emptyList<String>(), vendorApkCandidates(page, "<html>"))
    }

    @Test
    fun `Signal's address comes from its feed, only from its own server`() {
        val page = "https://updates.signal.org/android/latest.json"
        val url = "https://updates.signal.org/android/Signal-Android-website-prod-universal-release-8.39.5.apk"
        assertEquals(listOf(url), vendorApkCandidates(page, """{"versionCode":1,"url":"$url"}"""))
        assertEquals(emptyList<String>(), vendorApkCandidates(page, """{"url":"https://evil.test/a.apk"}"""))
        assertEquals(emptyList<String>(), vendorApkCandidates(page, "null"))
    }

    @Test
    fun `VLC's build for the processor comes from its folder listing`() {
        val page = "https://get.videolan.org/vlc-android/last/"
        val html = listOf("arm64-v8a", "armeabi-v7a", "x86", "x86_64").joinToString("\n") { abi ->
            """<a href="VLC-Android-3.7.1-$abi.apk">a</a><a href="VLC-Android-3.7.1-$abi.apk.sha256">b</a>"""
        }
        fun apk(abi: String) = "${page}VLC-Android-3.7.1-$abi.apk"
        assertEquals(listOf(apk("arm64-v8a")), vendorApkCandidates(page, html))
        assertEquals(
            listOf(apk("x86_64"), apk("x86"), apk("arm64-v8a")),
            vendorApkCandidates(page, html, abis = listOf("x86_64", "x86")),
        )
        assertEquals(emptyList<String>(), vendorApkCandidates(page, "<html>"))
    }

    @Test
    fun `a release feed gives its tags newest first, once each`() {
        fun link(tag: String) = """<link href="https://github.com/o/r/releases/tag/$tag"/>"""
        assertEquals(
            listOf("v0.95.0-beta.2", "v1+b"),
            parseGithubFeedTags(link("v0.95.0-beta.2") + link("v0.95.0-beta.2") + link("v1%2Bb")),
        )
        assertEquals(emptyList<String>(), parseGithubFeedTags("<feed/>"))
    }

    private val releases = listOf(
        GithubRelease("v2.0-beta", prerelease = true, assets = listOf(GithubAsset("app-2.0.apk", "https://x/2.0"))),
        GithubRelease("v1.9", assets = listOf(GithubAsset("notes.txt", "https://x/n"))),
        GithubRelease("v1.8", assets = listOf(GithubAsset("app-1.8.apk", "https://x/1.8"))),
    )

    @Test
    fun takesTheNewestStableReleaseWithAMatchingAsset() {
        assertEquals(AssetHit("v1.8", "app-1.8.apk", "https://x/1.8"), pickGithubAsset(releases, """^app-[\d.]+\.apk$"""))
    }

    @Test
    fun considersPreReleasesWhenTheProjectShipsThatWay() {
        assertEquals("v2.0-beta", pickGithubAsset(releases, """^app-[\d.]+\.apk$""", true)?.tag)
    }

    @Test
    fun returnsNullWhenNothingMatches() {
        assertNull(pickGithubAsset(releases, """\.zip$"""))
    }

    @Test
    fun skipsDrafts() {
        val withDraft = listOf(GithubRelease("v3", draft = true, assets = listOf(GithubAsset("app-3.apk", "https://x/3")))) + releases
        assertEquals("v1.8", pickGithubAsset(withDraft, """^app-[\d.]+\.apk$""")?.tag)
    }

    private val perAbi = listOf(
        GithubRelease(
            "v1.7.5",
            assets = listOf("arm64-v8a", "armeabi-v7a", "x86_64").map { GithubAsset("app-$it-release.apk", "https://x/$it") },
        ),
    )
    private val pattern = """^app-{abi}-release\.apk$"""

    @Test
    fun takesTheBuildForTheDevicesPreferredProcessor() {
        assertEquals("app-armeabi-v7a-release.apk", pickGithubAsset(perAbi, pattern, false, listOf("armeabi-v7a", "armeabi"))?.name)
        assertEquals("app-x86_64-release.apk", pickGithubAsset(perAbi, pattern, false, listOf("x86_64", "arm64-v8a"))?.name)
    }

    @Test
    fun takesThe64BitArmBuildWhenTheDeviceIsUnknown() {
        assertEquals("app-arm64-v8a-release.apk", pickGithubAsset(perAbi, pattern)?.name)
    }

    @Test
    fun fallsBackTo64BitArmWhenNoneFits() {
        assertEquals("app-arm64-v8a-release.apk", pickGithubAsset(perAbi, pattern, false, listOf("mips"))?.name)
    }

    @Test
    fun prefersAFittingBuildInAnOlderRelease() {
        val mixed = listOf(
            GithubRelease("v2", assets = listOf(GithubAsset("app-arm64-v8a-release.apk", "https://x/v2"))),
            GithubRelease("v1", assets = listOf(GithubAsset("app-armeabi-v7a-release.apk", "https://x/v1"))),
        )
        assertEquals("v1", pickGithubAsset(mixed, pattern, false, listOf("armeabi-v7a"))?.tag)
    }

    @Test
    fun leavesAPatternWithNoAbiAlone() {
        assertEquals(listOf("""^a\.apk$"""), assetPatternsFor("""^a\.apk$""", listOf("armeabi-v7a")))
    }

    @Test
    fun triesEachDeviceTypeThen64BitArmWithoutRepeats() {
        assertEquals(
            listOf("""^a-arm64-v8a\.apk$""", """^a-armeabi-v7a\.apk$"""),
            assetPatternsFor("""^a-{abi}\.apk$""", listOf("arm64-v8a", "armeabi-v7a")),
        )
    }

    @Test
    fun escapesRegexCharactersInAProcessorName() {
        assertEquals(listOf("""^a-x\.y\.apk$""", """^a-arm64-v8a\.apk$"""), assetPatternsFor("""^a-{abi}\.apk$""", listOf("x.y")))
    }

    @Test
    fun readsGithubsReleasesAnswer() {
        val json = """[
          {"tag_name":"v2","draft":false,"prerelease":true,"assets":[{"name":"a.apk","browser_download_url":"https://x/a","size":1}]},
          {"tag_name":"v1","assets":[]},
          {"no_tag":true}
        ]"""
        val parsed = parseGithubReleases(json)
        assertEquals(2, parsed.size)
        assertEquals(GithubRelease("v2", draft = false, prerelease = true, assets = listOf(GithubAsset("a.apk", "https://x/a"))), parsed[0])
        assertEquals(emptyList<GithubRelease>(), parseGithubReleases("""{"message":"API rate limit exceeded"}"""))
    }

    @Test
    fun anAssetCarriesWhatTellsItFromALaterUpload() {
        val json = """[{"tag_name":"nightly","assets":[
          {"id":7,"name":"a.apk","browser_download_url":"https://x/a","updated_at":"2026-12-01T00:00:00Z"}
        ]}]"""
        val asset = parseGithubReleases(json).single().assets.single()
        assertEquals("7 2026-12-01T00:00:00Z", asset.stamp)
        assertEquals("7 2026-12-01T00:00:00Z", pickGithubAsset(parseGithubReleases(json), """\.apk$""")?.stamp)
    }

    @Test
    fun readsDownloadLinksFromTheExpandedAssetsPage() {
        val html = """<a href="/o/r/releases/download/v1/app%201.apk">x</a><a href="/o/r/archive/v1.zip">src</a>"""
        assertEquals(
            listOf(GithubAsset("app 1.apk", "https://github.com/o/r/releases/download/v1/app%201.apk")),
            parseGithubAssetLinks(html),
        )
        assertEquals("a+b.apk", parseGithubAssetLinks("""href="/o/r/releases/download/v1/a+b.apk"""").single().name)
    }

    @Test
    fun buildsTheFdroidUrlFromTheSuggestedVersionCode() {
        assertEquals(
            FdroidBuild("https://f-droid.org/repo/org.fdroid.fdroid_2000053.apk", 2000053),
            fdroidBuild("org.fdroid.fdroid", """{"suggestedVersionCode":2000053}"""),
        )
        assertNull(fdroidBuild("x", "{}"))
        assertNull(fdroidBuild("x", "not json"))
    }

    @Test
    fun listsRetroArchsNewestStableVersionsFirst() {
        val html = """<a href="/stable/1.9.9/">1.9.9</a><a href="/stable/1.22.2/">1.22.2</a><a href="/stable/1.22.1/">1.22.1</a>"""
        assertEquals(
            listOf(
                "https://buildbot.libretro.com/stable/1.22.2/android/RetroArch_aarch64.apk",
                "https://buildbot.libretro.com/stable/1.22.1/android/RetroArch_aarch64.apk",
                "https://buildbot.libretro.com/stable/1.9.9/android/RetroArch_aarch64.apk",
            ),
            vendorApkCandidates("https://buildbot.libretro.com/stable/", html),
        )
    }

    @Test
    fun takesRetroArchs32BitBuildForIts32BitPackage() {
        val html = """<a href="/stable/1.22.2/">1.22.2</a>"""
        val page = "https://buildbot.libretro.com/stable/"
        assertEquals(
            listOf("https://buildbot.libretro.com/stable/1.22.2/android/RetroArch_ra32.apk"),
            vendorApkCandidates(page, html, "com.retroarch.ra32"),
        )
        assertEquals(
            listOf("https://buildbot.libretro.com/stable/1.22.2/android/RetroArch_aarch64.apk"),
            vendorApkCandidates(page, html, "com.retroarch.aarch64"),
        )
    }

    @Test
    fun listsPpssppsApksWithoutTheVrBuild() {
        val html = """href="https://www.ppsspp.org/files/1_20_4/ppsspp.apk" href="https://www.ppsspp.org/files/1_20_4/ppsspp_vr.apk" href="https://www.ppsspp.org/files/1_20_3/ppsspp.apk""""
        assertEquals(
            listOf("https://www.ppsspp.org/files/1_20_4/ppsspp.apk", "https://www.ppsspp.org/files/1_20_3/ppsspp.apk"),
            vendorApkCandidates("https://www.ppsspp.org/download/", html),
        )
    }

    @Test
    fun takesEdensStandardBuildFromItsReleaseFeed() {
        val feed = """{"tag_name":"v0.2.1","assets":[
          {"name":"Eden-Android-v0.2.1-legacy.apk","browser_download_url":"https://e/legacy"},
          {"name":"Eden-Android-v0.2.1-standard.apk","browser_download_url":"https://e/standard"}]}"""
        assertEquals(listOf("https://e/standard"), vendorApkCandidates("https://stable.eden-emu.dev/latest/release.json", feed))
        assertEquals(emptyList<String>(), vendorApkCandidates("https://stable.eden-emu.dev/latest/release.json", "<html>"))
    }

    @Test
    fun takesBananaNativesNewestReleaseFromEdensSiteAPreviewIncluded() {
        val page = "https://git.eden-emu.dev/api/v1/repos/Wick3dPhant0m/BananaNative/releases?limit=10"
        val list = """[{"tag_name":"r0.4.0-preview","prerelease":true,"assets":[
          {"name":"banana-native-0.4.0-preview.apk","browser_download_url":"https://b/preview"}]},
          {"tag_name":"v0.3.54","prerelease":false,"assets":[
          {"name":"banana-native-v0.3.54.apk","browser_download_url":"https://b/old"}]}]"""
        assertEquals(listOf("https://b/preview"), vendorApkCandidates(page, list))
        assertEquals(emptyList<String>(), vendorApkCandidates(page, "<html>"))
        assertEquals(emptyList<String>(), vendorApkCandidates(page, "{}"))
    }

    @Test
    fun aServersHeadersTellAFileFromALaterOne() {
        assertEquals("\"abc123\"", headStamp(" \"abc123\" ", "Tue, 01 Dec 2026 00:00:00 GMT", 10))
        assertEquals("Tue, 01 Dec 2026 00:00:00 GMT 10", headStamp(null, "Tue, 01 Dec 2026 00:00:00 GMT", 10))
        assertEquals("Tue, 01 Dec 2026 00:00:00 GMT", headStamp("", "Tue, 01 Dec 2026 00:00:00 GMT", -1))
        // A size alone is the same for many files, so it tells nothing.
        assertEquals(null, headStamp(null, null, 10))
        assertEquals(null, headStamp(null, " ", null))
    }

    @Test
    fun returnsNothingForAnUnknownPage() {
        assertEquals(emptyList<String>(), vendorApkCandidates("https://example.org/", "x"))
    }
}
