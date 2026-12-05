# Code signing policy

`bootible.exe` is signed with a Certum Open Source Code Signing certificate
issued to "Open Source Developer Gavin McFall". Windows shows that name as the
publisher. Download it only from this repository's
[GitHub releases](https://github.com/bootible/bootible/releases).

## What gets signed

Only `bootible.exe`, the Windows desktop app, built from this repository's
source at a release tag. The certificate's key stays in Certum's SimplySign
cloud: it can be used only while the maintainer is signed in to SimplySign, and
every session is approved on the maintainer's phone. The build signs nothing
else, so the third-party helpers bundled inside the app are not signed under
this certificate.

The [Release workflow](.github/workflows/release.yml) also builds each tag on
GitHub Actions, unsigned, to show the tag builds from source.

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

The app itself is a portable `.exe` with no installer; to remove it, delete the file.
