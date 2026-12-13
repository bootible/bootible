---
title: Getting Started
description: Set up a gaming handheld with the bootible app
---

# Getting Started

bootible is a desktop app. You choose what you want on the device, and the app builds what the device needs to set itself up. There is no config repository to create and no file to edit by hand.

## Get the app

Download `bootible-setup-<version>.exe` from the [releases page](https://github.com/bootible/bootible/releases) and run it. It installs bootible for your Windows account only, with no admin prompt, and adds it to the Start menu. To remove it, use Settings, Apps. The app is an alpha and runs on Windows.

### Updates

bootible looks for a new version when it starts and every few hours after. It downloads one in the background, then shows **Restart to update** at the top of the window. It never restarts by itself, and it does not offer the restart while it is writing a USB stick or setting up a device. If you close bootible instead, the update installs then.

On Windows, bootible installs an update only if it is signed with the same certificate as bootible itself ("Open Source Developer Gavin McFall"). On Linux the AppImage updates itself the same way. On macOS the app does not update itself yet: that needs Apple's signing, which is still to come.

If you have the older `bootible.exe`, which ran without installing, it does not update itself. Download the installer once, then delete the old file.

- **ROG Ally:** the app writes a USB stick that clean-installs Windows 11 and sets the Ally up unattended. For an Ally that is already set up, it builds a strip kit instead.
- **Steam Deck:** the app writes a reimage stick (SteamOS recovery plus a setup partition), which then sets up Decky, plugins, flatpaks, Tailscale and SSH.
- **Verify an existing device:** the app checks a device over SSH against what you built.

## The one-line commands are retired

`bootible.dev/rog`, `/deck` and `/android` used to run a setup script that cloned the bootible repository and, optionally, a private config repository of your own. Those commands now print a short notice and stop.

If you set a device up that way, it keeps what it has. Its `bootible` command no longer does anything new.

## The rest of these docs

The pages under [Configure Your Device](../configure/index.md), [Post Install](../post-install/index.md) and [Reference](../reference/index.md) describe what the old scripts installed and changed on each device. They are kept as reference while the app's own documentation is written.
