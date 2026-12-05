---
title: Wii U and 3DS online play (Pretendo)
description: Play Wii U and 3DS games online again, on the consoles and in Cemu and Azahar
---

# Wii U and 3DS online play (Pretendo)

Nintendo has shut down the online service the Wii U and 3DS used, the Nintendo Network. Online play, friend lists and Miiverse went with it. [Pretendo Network](https://pretendo.network/) brings them back: a free, open-source replacement for those servers, run by fans.

Bootible doesn't set Pretendo up for you. This page explains what it is and what you need, so you know it exists.

!!! warning "You need a real, homebrewed console"
    Every way of using Pretendo starts on a real Wii U or 3DS running homebrew. That includes the emulators below: they get their online identity from your console. If you don't have one of these consoles, Pretendo isn't available to you.

---

## How it works

Games and consoles still try to reach Nintendo's servers. Pretendo has rebuilt those servers, and a small add-on on the console sends its traffic to Pretendo's servers instead.

- **Your account** is a **Pretendo Network ID (PNID)**. It takes the place of a Nintendo Network ID.
- **Games** come back one at a time, as Pretendo rebuilds each game's online service, so not every game works yet.
- **Miiverse** is being rebuilt as **Juxtaposition**.

---

## On the consoles

=== "Wii U"

    The recommended route is **Inkay**, a plugin for the **Aroma** homebrew environment. Install it from the **Aroma Updater** app on the Wii U Menu, then create your PNID.

    Pretendo also offers **SSSL**, which works without homebrew. It goes through System Settings, so it needs a Wii U GamePad.

    Guide: [Pretendo: Wii U](https://pretendo.network/docs/install/wiiu)

=== "3DS / 2DS"

    You need homebrew with **Luma3DS** 13 or later. Install **Nimbus**, from GitHub or Universal-Updater, and turn on Luma's patches. Then open Nimbus and pick **Pretendo**. You can switch back to **Nintendo** the same way.

    Most 3DS games don't need a PNID. Some do.

    Guide: [Pretendo: 3DS/2DS](https://pretendo.network/docs/install/3ds). If your 3DS isn't homebrewed yet, start at [3ds.hacks.guide](https://3ds.hacks.guide/).

---

## In emulators

=== "Cemu (Wii U)"

    Cemu has Pretendo built in, from Cemu 2.0.

    1. Set Pretendo up on your Wii U first (above).
    2. Follow [Cemu's online play guide](https://cemu.cfw.guide/online-play.html) to dump your account files from the Wii U, choosing your PNID when it asks which account.
    3. In Cemu, open **Options > General settings > Account**. Pick your PNID as the **Active account**, and pick **Pretendo** under **Network Service**.

    Miiverse support in Cemu is limited.

    Guide: [Pretendo: Cemu](https://pretendo.network/docs/install/cemu)

=== "Azahar (3DS)"

    Azahar can't go online until it has copied system files from your homebrewed 3DS. It does this over Wi-Fi with **Artic Setup Tool**, and the 3DS isn't changed. After that:

    1. In Azahar, open **Emulation > Configure > System** and turn on **Enable required LLE modules for online features**. Save states don't work while this is on.
    2. Install **Nimbus** into Azahar, open it, and pick **Pretendo**.

    Pretendo supports only official Azahar builds.

    Guide: [Pretendo: Azahar](https://pretendo.network/docs/install/azahar)

---

## More help

- [Pretendo Network](https://pretendo.network/): accounts, guides and news
- [Pretendo's guides](https://pretendo.network/docs): every setup and error page
