# Code signing policy

The bootible installer, `bootible-setup-<version>.exe`, is signed with a Certum
Open Source Code Signing certificate issued to "Open Source Developer Gavin
McFall". Windows shows that name as the publisher. The Mac app is signed with
the Apple Developer ID "Developer ID Application: Gavin McFall (22QHPCRB6C)"
and notarised by Apple. Download them only from this repository's
[GitHub releases](https://github.com/bootible/bootible/releases).

## What gets signed

Three Windows files, built from this repository's source at a release tag:

- `bootible.exe`, the desktop app;
- `bootible-setup-<version>.exe`, the installer, which installs the app for the
  current Windows account only, with no admin prompt;
- the uninstaller the installer puts beside the app.

The certificate's key stays in Certum's SimplySign cloud: it can be used only
while the maintainer is signed in to SimplySign, and every session is approved
on the maintainer's phone. The build signs nothing else, so the third-party
helpers bundled inside the app (electron-builder's `elevate.exe` among them) are
not signed under this certificate. If SimplySign is not connected, or signing
fails, the build warns and leaves the file unsigned
([`packages/app/build/sign.cjs`](packages/app/build/sign.cjs)); the release
script below refuses to upload an installer like that.

The [Release workflow](.github/workflows/release.yml) also builds each tag on
GitHub Actions, unsigned, to show the tag builds from source. Its installer is
never uploaded to a release.

### The Mac app

The Release workflow signs the Mac app (`bootible-arm64` and `bootible-x64`,
each as a dmg and a zip) with the Developer ID certificate and has Apple
notarise it, on a release tag only, never on a pull request. Everything inside
the app is signed with it, including the bundled `wimlib-imagex`. The workflow
then checks each app is signed by team `22QHPCRB6C`, that Gatekeeper accepts
it, and that the notarisation ticket is stapled to it. It then marks a copy
from each dmg and zip as downloaded, as a browser does, and runs Apple's
`syspolicy_check distribution` on it. So on a Mac, offline too, the first open
asks only the question every download gets, which for a notarised app says
Apple checked it for malicious software, and then opens it.

It takes five repository secrets. A tag without them fails rather than
releasing an unsigned Mac app.

| Secret | What it is |
|---|---|
| `BOOTIBLE_MAC_CERT_P12_B64` | The Developer ID Application certificate and its private key, as a .p12, in base64 |
| `BOOTIBLE_MAC_CERT_PASSWORD` | The .p12's password |
| `BOOTIBLE_APPLE_API_KEY_P8` | The App Store Connect API key (.p8), with Developer access, for notarisation |
| `BOOTIBLE_APPLE_API_KEY_ID` | That key's ID |
| `BOOTIBLE_APPLE_API_ISSUER` | The team's App Store Connect issuer ID |

The maintainer keeps the certificate's private key and the .p8 outside GitHub
as well. The certificate expires in January 2028; a new one from the same
Apple team keeps updates working, because the Mac checks the team, not the
certificate.

## Updates

The installed app keeps itself up to date from this repository's GitHub
releases. It looks when it starts and every few hours, downloads a new version
in the background, and offers **Restart to update**; if the person closes it
instead, the update installs then. It never restarts by itself, and never while
it is writing a USB drive or setting up a device.

**On Windows, the app refuses any update that is not signed by this
certificate.** The publisher name is written into the app when it is built
(`win.signtoolOptions.publisherName` in
[`packages/app/electron-builder.yml`](packages/app/electron-builder.yml)), and
before installing an update the app checks the installer's signature with
Windows' own `Get-AuthenticodeSignature`. An unsigned installer, or one signed by
anyone else, is not installed.

On Linux the AppImage updates itself the same way. It is not signed; the app
checks each download against the sha512 in its update file (`latest-linux.yml`), fetched over
HTTPS from the release. On macOS the app updates itself from the zip for its
architecture (listed in `latest-mac.yml`), and the Mac installs it only when it
is signed by the same Apple team as the copy running, so a test build never
updates.

Until launch every release is an alpha or beta, published as a GitHub
pre-release, and the app takes pre-releases. At launch stable releases get
their own channel.

A copy of the older `bootible.exe` that ran without installing does not update
itself. Each one needs the installer once, run by hand.

The Android app updates itself from the same releases. It looks when it opens
(at most every few hours), downloads `bootible-android.apk` from the newest
release when it is a newer version, and offers **Install update**; Android then
asks the person to confirm. Before offering it, the app checks that the
download is bootible and is signed with the same certificate as the copy
installed (Android checks this again when installing). It never offers an
update while apps are installing. Only copies signed with the release key
update themselves.

A released Android app is signed with a private release key. The Release
workflow builds it on a tag from two repository secrets:
`BOOTIBLE_ANDROID_KEYSTORE_B64` (the keystore, in base64) and
`BOOTIBLE_ANDROID_KEY_PASSWORD`. The key's alias is `bootible`. A tag without
those secrets fails rather than releasing a copy signed with anything else. The
maintainer keeps a backup of the keystore and its password outside GitHub: a
lost key means no update can ever install over the copies in use.

Test builds (pull requests, and the workflow run by hand on a branch) are
signed with `android/app/debug.keystore`. That key is in the repository and
proves nothing, so those copies never update themselves. A copy signed with it
has to be uninstalled before a released copy can be installed.

## Releasing

On the maintainer's Windows PC, in PowerShell, from the repository:

1. Set `version` in `packages/app/package.json` (for example `2.0.0-alpha.2`)
   and merge it to `main`.
2. Tag it. The Release workflow builds the unsigned installer, the AppImage,
   the signed and notarised Mac app, and the Android app.

   ```powershell
   git switch main; git pull
   git tag v2.0.0-alpha.2; git push origin v2.0.0-alpha.2
   ```

3. Make the release as a draft, so no device sees it half uploaded.

   ```powershell
   gh release create v2.0.0-alpha.2 --repo bootible/bootible --draft --prerelease --verify-tag --title "bootible 2.0.0-alpha.2" --notes "What changed."
   ```

4. Connect SimplySign Desktop and sign in, then build. Every file should say it
   was signed; "not signed" means SimplySign was not connected.

   ```powershell
   git switch --detach v2.0.0-alpha.2
   npm ci
   npm run dist -w @bootible/app
   ```

5. Put the Linux, Mac and Android builds beside it, from the Release
   workflow's run for the tag.

   ```powershell
   $run = gh run list --repo bootible/bootible --workflow release.yml --branch v2.0.0-alpha.2 --limit 1 --json databaseId --jq '.[0].databaseId'
   gh run download $run --repo bootible/bootible --name bootible-linux --dir packages\app\dist
   gh run download $run --repo bootible/bootible --name bootible-mac --dir packages\app\dist
   gh run download $run --repo bootible/bootible --name bootible-android --dir packages\app\dist
   ```

6. Check, then upload. The script refuses an installer that is not signed by
   this certificate, or any update file (`latest.yml`, `latest-linux.yml`,
   `latest-mac.yml`) that does not match its files or the tag.

   ```powershell
   node packages\app\scripts\release-upload.mjs v2.0.0-alpha.2 --dry-run
   node packages\app\scripts\release-upload.mjs v2.0.0-alpha.2
   ```

7. Publish it. Installed apps find it at their next check.

   ```powershell
   gh release edit v2.0.0-alpha.2 --repo bootible/bootible --draft=false
   git switch main
   ```

## Team roles

| Role | Members |
|------|---------|
| Authors (change the source without further review) | [@gavinmcfall](https://github.com/gavinmcfall) |
| Reviewers (review every change from a non-committer) | [@gavinmcfall](https://github.com/gavinmcfall) |
| Signer (holds the certificate and signs each release) | [@gavinmcfall](https://github.com/gavinmcfall) |

Every team member uses multi-factor authentication on GitHub, and SimplySign
access needs a code from the signer's phone.

## Privacy

bootible sends data only to services you choose to use:

- **Signing in** (optional) goes through the provider you pick (GitHub, Google,
  Discord or Twitch) and `api.bootible.dev`, which keeps your account and the
  device profiles you save. Secrets in a profile, such as a streaming password,
  are encrypted on your PC before upload; `api.bootible.dev` never sees them in
  plain text. You can delete any saved profile from the app.
- **Building a USB stick or setting up a device** downloads what you selected from
  its publisher: Windows from Microsoft, SteamOS from Valve, apps through winget,
  Flathub, Decky's plugin store or the app's GitHub releases.
- **Verify** connects to your own device over SSH. Nothing is sent anywhere else.

bootible has no analytics or telemetry.

## Changes to your device

You choose every change in the app before anything is written, and the device
only changes when you run what bootible built for it. To undo it:

- **ROG Ally, set up in place:** before changing anything bootible makes the
  Windows restore point "Factory ROG (pre-bootible strip)". Restore to it from
  System Restore.
- **ROG Ally, clean install:** the stick reinstalls Windows by design; to go back,
  reinstall Windows with Microsoft's own media or ASUS's recovery.
- **Steam Deck:** before changing anything bootible takes a btrfs snapshot named
  `pre-bootible-<date>` in `/.snapshots`. Flatpak apps and Decky plugins it added
  can also be removed one by one from Discover and Decky.

To remove the app itself, uninstall bootible from Settings, Apps.
