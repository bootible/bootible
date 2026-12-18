---
description: Hands-on test of the bootible Linux app on a Linux Mint PC with one USB stick and no handheld, written for someone new to bootible
tags: [testing, linux, mint, appimage, usb, manual-test]
audience: { human: 95, agent: 5 }
purpose: { low-agency-process: 90, reference: 10 }
---

# Testing bootible on Linux Mint

bootible sets up gaming handhelds such as the Steam Deck and the ROG Ally. You choose what you want in the app, and it makes a USB stick that sets the device up.

The Linux app has passed its automated tests, but nobody has used it on a real Linux PC with a real USB stick. That's what you're testing. You don't need a handheld or a bootible account.

## Read this first

- **The stick gets erased several times.** Use one with nothing on it that you want, and unplug every other USB drive first.
- **Never start or restart a computer with the stick from test 5 plugged in.** It is a Windows installer that erases the computer it starts on, without asking. Test 6 writes over it, so do 5 and 6 in one sitting. If you have to stop in between, unplug the stick and label it.
- bootible doesn't change your PC, apart from the files it downloads and Moonlight if you do test 7.
- Use made-up names and passwords in the app. They are written onto the stick.

## What you need

- Linux Mint 21 or 22, 64-bit, with your normal password to hand.
- A USB stick of 16 GB or more.
- 25 GB of free disk space, and an internet connection that can take about 12 GB of downloads.

## If you already tested 2.0.0-alpha.4

Wait until bootible has updated itself to 2.0.0-alpha.5 (the version is at the bottom of the window). Then do only tests 5 and 6, and the first step of test 8. This is what changed:

- The **Unable to mount** message came from Cinnamon, not bootible: both opened the Windows ISO at the same time. bootible now lets Cinnamon open it.
- The write had not stopped at 43%. Splitting the Windows image showed no progress and ignored **Cancel** until it was done. Long steps now count up in GB, and **Cancel** stops them.
- bootible says why it needs your password before the password window opens, and waits for **Continue**.
- **Region** and **Keyboard layout** are separate, and the region sets the time zone.
- Every download is listed on **What are you setting up?**, where you can delete it.

## 1. Before you start

Open Terminal, paste this and keep what it prints for your report. It only reads.

```bash
grep -h PRETTY_NAME /etc/os-release; uname -r; echo "$XDG_CURRENT_DESKTOP $XDG_SESSION_TYPE"; sysctl kernel.apparmor_restrict_unprivileged_userns; df -h /var/tmp "$HOME"
```

## 2. The app opens, and updates itself

Start with the older version, so you can see it update to the new one.

1. Download `bootible-x86_64.AppImage` from [release 2.0.0-alpha.2](https://github.com/bootible/bootible/releases/tag/v2.0.0-alpha.2).
2. In Files, right-click it and choose **Properties**, then **Permissions**, and tick **Allow executing file as program**.
3. Double-click it.
   - **Pass:** the bootible window opens. Nothing had to be installed first.
   - **If nothing opens:** open Terminal in that folder, run `./bootible-x86_64.AppImage`, and copy what it prints.
4. Choose **Continue without an account**. You should see **What are you setting up?**
5. Leave it open while it downloads the new version, until a bar offers **Restart to update**. Press it.
   - **Pass:** bootible closes and opens again by itself, and the bar is gone.
   - **If no bar appears:** say so in your report, then download the AppImage from [release 2.0.0-alpha.5](https://github.com/bootible/bootible/releases/tag/v2.0.0-alpha.5) and carry on with that. **Use that version or newer for the tests below.**
6. Close bootible and open it again.
   - **Pass:** it goes straight to **What are you setting up?** without asking you to sign in.

## 3. Look around

1. Choose **Linux handheld**, then **Steam Deck / Deck OLED**, then **Set up this device**.
2. Go through the steps, opening a few of the lists, until you reach **Build media**. Choose anything you like.
3. Make the window smaller and larger, and try it with your desktop's dark and light themes.
   - **Pass:** nothing is cut off, overlapping, blurry or unreadable, and **Back** keeps your choices.

## 4. A Steam Deck setup stick

This one is small and downloads nothing.

1. On **Build media**, stay on the **Build USB** tab with the stick unplugged, and press **Refresh**.
   - **Pass:** it says **No removable USB drives found**. Your PC's own drives must never be listed. If one is, stop and tell us.
2. Plug the stick in and press **Refresh**.
   - **Pass:** the stick appears with the right name and size.
3. Choose it, tick **I understand everything on … will be erased** and press **Write USB**. When it says **Ready to write**, press **Continue**, then press **Cancel** in the password window.
   - **Pass:** bootible says nothing was written, and the stick still has its old files.
4. Tick the box and press **Write USB** again. Press **Continue** and enter your password.
   - **Pass:** bootible says what the password is for before the window opens, you're asked for it once, the progress moves, and it ends with **USB ready**.
5. Press **Eject**, unplug the stick, then plug it back in.
   - **Pass:** it says **Ejected. It is safe to unplug the drive.** After plugging it back in, a drive named **BOOTIBLE** opens in Files, with a `bootible` folder holding `provision.sh`, `README.txt` and `config.json`.

## 5. A Windows installer stick

This is the most important test. **Read the warning at the top again before you start.**

1. Go back to **What are you setting up?** (click the bootible name at the top left). Choose **Windows handheld**, then **ROG / Xbox Ally / Ally X**, then **Set up this device**.
2. Choose the base **Raw Windows** and continue to **Access**. Enter a made-up Windows username, such as `sam`, and leave Wi-Fi off. Continue to **Build media**.
3. On **Build USB**, choose a language, a region and a keyboard layout, choose the stick, tick the box and press **Write USB**. While it says it's downloading the Windows 11 ISO, press **Cancel**.
   - **Pass:** it stops, and says nothing on the USB drive was changed.
4. Tick the box and press **Write USB** again. Once the download is done, watch the next steps. A Files window may open to show the Windows ISO; you can close it.
   - **Pass:** no error appears from your desktop. **Splitting the Windows image so it fits on the USB drive** counts up in GB.
5. Press **Cancel** while it is splitting.
   - **Pass:** it stops within a few seconds, and says nothing on the USB drive was changed.
6. Tick the box and press **Write USB** again. Press **Continue**, enter your password, and press **Cancel** while it says **Copying Windows media to the USB drive**.
   - **Pass:** it stops, and says the USB drive was erased and is not finished.
7. Tick the box and press **Write USB** once more, and let it finish. It shouldn't download Windows again.
   - **Pass:** it asks for your password once, writes and checks the stick, and ends with **USB ready**.
   - Note how long the password window waits. If you were away and it closed by itself, say so.
   - If Microsoft refuses the download, copy the message. That can happen, and it's Microsoft's limit, not your PC.
8. Press **Eject**, unplug the stick and plug it back in.
   - **Pass:** the drive holds `setup.exe`, `autounattend.xml`, and a `sources` folder with `install.swm` and at least one more file like `install2.swm`.

**Leave your PC running and go straight to test 6.**

## 6. A SteamOS stick

1. Go back to **What are you setting up?**, choose the Steam Deck again and go to **Build media**. Open the **Full reimage** tab.
2. Choose the stick, tick the box and press **Write USB**. When it says **Ready to write**, press **Continue** and enter your password.
   - **Pass:** it downloads, unzips and writes SteamOS, each counting up in GB, and ends with **USB ready**.
3. Press **Eject**, unplug the stick and plug it back in.
   - **Pass:** one of the drives that appears is called **BOOTIBLE** and has the `bootible` folder on it.

The Windows installer is now gone from the stick.

## 7. Optional: Moonlight

Skip this if you don't want Moonlight, an app for streaming games, on your PC. Installing it goes with writing a Windows stick, so it means writing one more. **The warning at the top applies again.**

1. Set up the **Windows handheld** again. On **Access**, find the streaming section and turn on **Stream from this device**. Under **Also install on this computer**, turn on **Moonlight**. (The computer is offered the other end: Moonlight for a handheld that streams, Sunshine for one that plays streams.)
2. Write the stick as in test 5.
   - **Pass:** Windows isn't downloaded again, bootible says Moonlight was installed, and it's in your menu.
3. Do test 6 again, so the stick is no longer a Windows installer.

## 8. Tidy up

- On **What are you setting up?**, **Downloads on this computer** lists the Windows and SteamOS downloads. Press **Delete** on each to get the space back.
  - **Pass:** each one disappears from the list.
- To use the stick normally again, right-click it in Files and choose **Format**.
- To remove bootible, delete the AppImage file.

## What to send back

Copy this and fill it in. A screenshot or phone photo helps for anything that looks wrong. If an error has **Show details**, open it and copy the text, after checking it has nothing private in it.

```text
Test 1 output:

Stick (make and size):

2  Opens:                  pass / fail
2  Restart to update:      pass / fail / no bar
2  Second open:            pass / fail
3  Look around:            pass / fail
4  No PC drives listed:    pass / fail
4  Password cancelled:     pass / fail
4  Setup stick:            pass / fail
5  Cancel the download:    pass / fail
5  No desktop error:       pass / fail
5  Cancel the splitting:   pass / fail
5  Cancel the write:       pass / fail
5  Windows stick:          pass / fail
6  SteamOS stick:          pass / fail
7  Moonlight:              pass / fail / skipped
8  Downloads deleted:      pass / fail

What went wrong, and what the screen said:

Anything confusing, even if it worked:
```
