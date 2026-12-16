# Bootible

> Set up a gaming handheld from your computer, without typing on the handheld.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Docs](https://img.shields.io/badge/Docs-docs.bootible.dev-blue)](https://docs.bootible.dev)
[![Discord](https://img.shields.io/badge/Discord-Join-7289da?logo=discord&logoColor=white)](https://discord.gg/bootible)

bootible is a desktop app. You choose what you want on the device, and the app builds what the device needs to set itself up. There is no config repository to create and no file to edit by hand.

## Quick Start

Download bootible from the [releases page](https://github.com/bootible/bootible/releases). The app is an alpha.

| Your computer | File | Then |
|---|---|---|
| Windows 11 | `bootible-setup-<version>.exe` | Run it. It installs for your Windows account only, with no admin prompt, and adds bootible to the Start menu. Remove it from Settings, Apps. |
| Mac with Apple silicon | `bootible-arm64.dmg` | Open it and drag bootible to Applications. |
| Mac with an Intel processor | `bootible-x64.dmg` | Open it and drag bootible to Applications. |
| Linux, 64-bit Intel or AMD | `bootible-x86_64.AppImage` | Allow it to run as a program, then open it. |

bootible then keeps itself up to date: it downloads a new version in the background and offers **Restart to update**.

If you have the older `bootible.exe`, which ran without installing, it does not update itself: download the installer once, then delete the old file.

- **ROG Ally:** writes a USB stick that clean-installs Windows 11 and sets the Ally up unattended. For an Ally that is already set up, it builds a strip kit instead.
- **Steam Deck:** writes a reimage stick (SteamOS recovery plus a setup partition), which then sets up Decky, plugins, flatpaks, Tailscale and SSH.
- **Verify an existing device:** checks a device over SSH against what you built.

### The one-line commands are retired

`bootible.dev/rog`, `/deck` and `/android` used to run a setup script that cloned this repository and, optionally, a private config repository of your own. Those commands now print a short notice and stop. A device set up that way keeps what it has; its `bootible` command no longer does anything new.

## Supported Devices

| Device | Platform | Status |
|--------|----------|--------|
| **ROG Ally** (all variants) | Windows 11 | Alpha |
| **Steam Deck** | SteamOS | Alpha |
| **AYN Thor** | Android 13 | Preview, not yet tried on a real Thor |
| Bazzite | Fedora | Planned |
| More handhelds | Various | Planned |

Want support for another device? [Start a discussion](https://github.com/bootible/bootible/discussions)!

---

## Documentation

Documentation is at **[docs.bootible.dev](https://docs.bootible.dev)**. Most of it still describes what the v1 scripts installed and changed on each device, and is kept as reference while the app's own documentation is written.

- [Getting Started](https://docs.bootible.dev/getting-started/)
- [What gets configured](https://docs.bootible.dev/configure/)
- [Troubleshooting](https://docs.bootible.dev/post-install/troubleshooting/)

---

## Community

- [GitHub Discussions](https://github.com/bootible/bootible/discussions) - Questions, ideas, show & tell
- [GitHub Project](https://github.com/users/gavinmcfall/projects/2) - Roadmap and progress
- [Discord](https://discord.gg/bootible) - Chat with the community
- [Issues](https://github.com/bootible/bootible/issues) - Bug reports and feature requests

---

## Contributing

Contributions welcome! Architecture and conventions live in the [docs/](docs/) folder.

1. Fork the repo
2. Create a feature branch
3. Submit a PR

---

## ☕ Support

If you find this project helpful, consider supporting my work:

[![Ko-fi](https://img.shields.io/badge/Ko--fi-Support%20Me-FF5E5B?style=for-the-badge&logo=ko-fi&logoColor=white)](https://ko-fi.com/gavinmcfall)

---

## License

Bootible is open source software licensed under the [MIT License](LICENSE).

### Code signing policy

`bootible.exe` is signed with a [Certum](https://www.certum.eu) Open Source Code Signing
certificate; Windows shows the publisher as "Open Source Developer Gavin McFall". The Mac app
is signed with an Apple Developer ID and notarised by Apple. Download them only from this
repository's GitHub releases. See the [code signing policy](CODE_SIGNING_POLICY.md)
for who builds and signs releases, and what bootible sends over the network.
