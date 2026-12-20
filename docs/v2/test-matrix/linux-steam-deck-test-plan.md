---
description: Hands-on test of the bootible Linux app running on a Steam Deck, writing real USB sticks from Desktop Mode, without wiping the Deck
tags: [testing, linux, steamos, steam-deck, appimage, usb, manual-test]
audience: { human: 90, agent: 10 }
purpose: { low-agency-process: 90, reference: 10 }
---

# Testing the bootible app on a Steam Deck

This runs bootible's Linux app on the Deck and writes USB sticks from it. Nothing here wipes the Deck or changes its setup. With [the Linux Mint plan](linux-mint-test-plan.md), it is what is left to prove the Linux app on real machines.

## Read this first

- **The stick gets erased.** Plug in only the one you mean to use, and check the name bootible shows for it.
- **A stick that already holds bootible's Windows installer erases whatever starts from it.** If you use one, don't restart the Deck with it plugged in until test 3 has written over it.
- **Don't choose a reinstall option** if you ever start the Deck from the SteamOS stick. This plan never asks you to.

## What you need

- The Deck on its charger, in Desktop Mode, on Wi-Fi, with about 15 GB free.
- A USB-C hub or dock, and the stick.
- A mouse and keyboard are fine for tests 1 to 5. Test 6 is the one with the controller.

## 1. Before you start

1. Open Konsole and paste this. It only reads.

   ```bash
   grep VERSION_ID /etc/os-release; passwd -S; df -h /var/tmp /home
   ```

2. Look at the line starting `deck`. **P** means the Deck has a password. **NP** means it has none: run `passwd` and set one. Writing a stick asks for it, and a new Deck has none.
3. Tell Claude the Deck is on. Claude can then read the logs over SSH while you test.

## 2. The app opens, and updates itself

1. In the Deck's browser, download `bootible-x86_64.AppImage` from [release 2.0.0-alpha.2](https://github.com/bootible/bootible/releases/tag/v2.0.0-alpha.2).
2. In Dolphin, right-click it, choose **Properties**, then **Permissions**, and tick the box that lets it run as a program. Double-click it.
   - **Pass:** the bootible window opens and fits the screen, with nothing cut off at the bottom.
3. Choose **Continue without an account**, and leave it open until a bar offers **Restart to update**. Press it.
   - **Pass:** bootible closes and opens again by itself, and the bar is gone.
   - **If no bar appears:** note it, download the AppImage from [release 2.0.0-alpha.10](https://github.com/bootible/bootible/releases/tag/v2.0.0-alpha.10) and carry on with that. Use that version or newer for the tests below.

## 3. A setup stick

1. Choose **Linux handheld**, **Steam Deck / Deck OLED**, then **Set up this device**. Go through to **Build media** and stay on **Build USB**.
2. With the stick unplugged, press **Refresh**.
   - **Pass:** **No removable USB drives found**. The Deck's own drive must never be listed. A microSD card shouldn't be either.
3. Plug the stick in and press **Refresh**. Choose it, tick the box and press **Write USB**.
   - **Pass:** bootible says why it needs the password. Press **Continue**: SteamOS asks for it once, then it ends with **USB ready**.
   - Note whether the password window opens in front of bootible or hides behind it.
4. Press **Eject**, unplug the stick and plug it back in.
   - **Pass:** a drive named **BOOTIBLE** opens, with a `bootible` folder holding `provision.sh`, `README.txt` and `config.json`. Don't run `provision.sh`.

## 4. A SteamOS stick

1. Open the **Full reimage** tab, choose the stick, tick the box and press **Write USB**. Press **Continue** when it says **Ready to write**, enter the password, and press **Cancel** while it says **Writing SteamOS to the USB drive**.
   - **Pass:** it stops, and says the USB drive was erased and is not finished.
2. Write it again and let it finish.
   - **Pass:** it doesn't download SteamOS again, writes it and ends with **USB ready**.
3. Optional: shut the Deck down, hold **Volume Down**, press **Power** and choose the USB stick.
   - **Pass:** it starts into SteamOS recovery. **Choose nothing there.** Shut down, unplug the stick and start the Deck as normal.

On Linux, bootible checks the setup files it wrote but not the SteamOS image itself, so starting from the stick is the only proof the image is good.

## 5. Optional: a Windows installer stick

Skip this if the Windows stick passed on Linux Mint. The part that differs on the Deck is where the large files are unpacked, so it's worth doing if you have about 25 GB free.

1. Choose **Windows handheld**, **ROG / Xbox Ally / Ally X**, **Raw Windows**, and a made-up username on **Access**. Write the stick from **Build media**.
   - **Pass:** it downloads Windows, prepares it, asks for the password and ends with **USB ready**.
2. **Unplug it straight away**, and do test 3 again afterwards so it's no longer an installer.

## 6. With the controller

1. In Desktop Mode, put the mouse and keyboard aside and move around bootible with the Deck's own controls.
   - Note whether the D-pad moves between buttons or moves the mouse pointer. Steam takes over the controls in Desktop Mode, so this is the likeliest thing to fail.
2. In Steam, choose **Add a Non-Steam Game**, add the AppImage, go to Gaming Mode and open it there.
3. Go from **What are you setting up?** to **Build media** using only the controller.
   - **Pass:** the window fills the screen, every button can be reached, **A** presses, **B** goes back, and **Menu** jumps to the main button.
   - Select a text box, such as the device name. **Pass:** bootible's keyboard opens and types into it.
4. Don't write a stick in Gaming Mode unless you're curious: note whether a password window can appear there at all.

The full list of controller checks is in [the handheld test plan](handheld-test-plan.md).

## Report back

Tell Claude each test's number with pass or fail, what the screen said for anything that failed, and what the stick and hub are. If an error has **Show details**, open it first and photograph it.
