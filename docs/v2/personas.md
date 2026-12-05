---
description: Who bootible is for — Gavin's stated vision, the ways to set up a device, and the personas that follow from them
tags: [bootible, v2, personas, users, routes, requirements]
audience: { human: 70, agent: 30 }
purpose: { reference: 70, north-star: 30 }
---

# bootible — who it is for

> **Status: agreed by Gavin on 2026-12-05.** The vision and requirements below are Gavin's own words from a voice brain dump on 2026-12-05, tidied but not reinterpreted. The nine personas were worked out with him in conversation the same day.

## The vision, as Gavin said it

bootible is for gamers. Whatever kind of gamer you are, if you own a device and it is for gaming, bootible is there so you can set it up as quickly, as cleanly and as easily as possible.

It should not matter what the device is. It is your device, and bootible helps you get it cleaned up, provisioned and running as smoothly as possible.

### Devices in scope

| Kind | Examples Gavin named |
|---|---|
| Computer | A PC running Windows, Linux or macOS |
| High-powered handheld | Steam Deck, ROG Ally, MSI Claw |
| Horizontal handheld | Retroid Pocket 6, AYN Odin 3 |
| Clamshell | AYN Thor |
| Vertical handheld | Anbernic RG40XXV and similar |

Operating systems named: Windows, SteamOS, Bazzite, and the other Linux systems the small vertical handhelds run. Android is implied by the Retroid, Odin and Thor.

### Why there is more than one way to set up

People differ in three ways, and each way of setting up exists to serve one of those differences:

- what they prefer
- how technical they are
- how worried they are about security, rightly or wrongly

## Ways to set up

**The account is optional everywhere** (agreed with Gavin, 2026-12-05). Without one, a person can still build a setup on the website and download it, or use the app. An account only adds saving and syncing.

### 1. On bootible.dev, with an account

Browse to bootible.dev, create an account, pick a device from the list, build a config and save it. It is saved against the account and stays there. Someone may stop at that point: for example, they have bought a device that will not arrive for weeks or months and want its setup ready.

### 2. bootible on the device itself

Go to bootible.dev on the handheld and download bootible. The site works out the right download for the operating system. Install it, then create an account or sign in. Build a config there, or pull down one already saved, and press one button to set up the device in your hands.

### 3. bootible on a desktop PC (Windows, Linux or macOS)

Do all the choosing on the PC. Then:

- **Cable:** if the device is plugged in over USB and can be set up that way (ADB or similar), bootible does it directly.
- **USB stick:** if not, bootible builds a USB stick.

The USB stick is the only option when the operating system is being reinstalled, for example on a ROG Ally or a Steam Deck. That always needs a desktop PC.

### 4. Over the network

Set up a device over the network, using things like SSH.

## Requirements Gavin added

- **Offline mode.** bootible can be used without the cloud.
- **Shareable presets.** A setup can be shared with other people.
- **Back up before wiping.** Saves and settings are backed up before a device is wiped.
- **Clear out old backups** so they do not take up space.
- **Network provisioning** over things like SSH.

## Personas

*Worked out with Gavin and agreed by him on 2026-12-05. "What would make them give up" and "done" are Claude's proposals unless marked as Gavin's.*

**A person is only ever one persona at a time, and they choose the way of setting up that suits them** (Gavin). The personas do not compete for the same screen: the ways to set up exist so each person can pick their own.

### 1. The tinkerer

Owns several devices, is comfortable in a terminal, and wipes and rebuilds them.

- **Device and setup:** more than one handheld, a desktop PC, a home network.
- **Route:** app on a PC with a USB stick for a clean rebuild; over the network for changes afterwards.
- **Gives up when:** they have to make the same choices again for a device they have set up before, or cannot see what is going to run.
- **Done:** the saved setup is back on the device with no decisions made, and saves and settings survived the wipe.

### 2. The setter-upper

Sets up devices for family or friends and hands them over ready. Gavin set up his wife's handheld this way.

- **Device and setup:** someone else's device, their own PC.
- **Route:** app on a PC, by cable or USB stick.
- **Gives up when:** they cannot keep a separate setup per person, or the device still needs work after it is handed over.
- **Done:** the other person turns it on, signs in to their own accounts and plays.

### 3. The ordinary gamer with a PC

Has one handheld and a PC, never opens a terminal, and could set the device up themselves given plain choices. Gavin's wife is the example: he set hers up, but she could have.

- **Device and setup:** one handheld, a desktop or laptop. Chooses at the PC (Gavin).
- **Route:** app on a PC. Wants apps and settings added on top of how the device came, not a wipe (Gavin).
- **Gives up when:** they are asked to erase the device without understanding why, are shown a terminal, or meet a word they do not know with no explanation.
- **Done:** the things they ticked are on the device and they are playing, with nothing lost.

### 4. The handheld-only gamer

Has no PC to hand. Everything happens on the device, with touch and an on-screen keyboard.

- **Device and setup:** one handheld, the internet, nothing else.
- **Route:** app on the device, or the website.
- **Gives up when:** they have to type more than a few characters, or are told to go and find a PC.
- **Done:** one button pressed on the device, and it is set up.

### 5. The PC gamer

The device being set up is the gaming PC itself, running Windows, Linux or macOS.

- **Device and setup:** a desktop or laptop used for gaming.
- **Route:** app on the device.
- **Gives up when:** bootible talks only about handhelds and their PC is not on the list.
- **Done:** the PC is cleaned up and has the apps and settings they chose.

### 6. The pre-orderer

Has bought a device that will not arrive for weeks or months and wants its setup ready.

- **Device and setup:** no device yet. A browser, on whatever they have.
- **Route:** website with an account: build, save, come back later.
- **Gives up when:** the device is not on the list yet, or the saved setup is not there when the device arrives.
- **Done today:** the setup is saved. **Done later:** they sign in on the day it arrives and the setup is waiting.

### 7. The security-cautious gamer

Wants no account and no cloud, and wants to see what will run before it runs.

- **Device and setup:** any. May have a PC.
- **Route:** website download with no account, or the app in offline mode.
- **Gives up when:** an account is required, or they are asked to run something they cannot read first.
- **Done:** the device is set up, nothing of theirs is stored anywhere but their own device, and they saw what ran.

### 8. The preset picker

Does not want to make the choices. Picks a setup someone else published and presses Go.

- **Device and setup:** any, often following a guide or video.
- **Route:** any.
- **Gives up when:** they cannot find a preset for their device, or cannot tell who made it or whether it is current.
- **Done:** their device matches the guide they were following.

### 9. The community profiler

A guide writer or YouTuber with an audience who publishes "my setup for this device" (Gavin).

- **Device and setup:** the devices they review, a PC, an account.
- **Route:** builds in the app or on the website, then publishes.
- **Gives up when:** their name is not on the setup, the link stops working, or they cannot update it when a device or app changes.
- **Done:** one link they can put under a video, which their audience can use and which they can keep current.

### Not a persona

The person who is handed a finished device never uses bootible. They are how the setter-upper's result is judged.

## Personas and routes

| Persona | Website | App on the device | PC app, cable | PC app, USB stick | Network |
|---|---|---|---|---|---|
| 1. Tinkerer | | | yes | **main** | yes |
| 2. Setter-upper | | | yes | **main** | yes |
| 3. Ordinary gamer with a PC | | | **main** | only if reinstalling | |
| 4. Handheld-only gamer | yes | **main** | | | |
| 5. PC gamer | yes | **main** | | | |
| 6. Pre-orderer | **main** | later | later | later | |
| 7. Security-cautious gamer | **main**, no account | yes, offline | yes, offline | yes, offline | |
| 8. Preset picker | yes | yes | yes | yes | |
| 9. Community profiler | yes | | yes | | |

## What the current site and app get wrong

Found by comparing the personas with the `/preview` page copy (`getNewSitePage` in `cloudflare/_worker.js`), `DESIGN.md` and `registry/devices/`. Listed as follow-ups; none is fixed here.

1. **It only talks about handhelds.** The page title, hero and `DESIGN.md` all say "gaming handheld". The PC gamer (5) is not addressed, and neither are the other device kinds in the vision.
2. **The ordinary gamer with an Ally has no route that matches what they want.** They want to choose at the PC and add on top. The registry gives the ROG Ally only "build a USB stick" (a clean install) or "run on the device". The page offers cable for every device, but only the AYN Thor can be set up by cable today.
3. **The handheld-only gamer is promised apps that do not exist for their device.** The page offers bootible on SteamOS and on Android handhelds. The registry gives the Steam Deck only the USB stick route, and says bootible never runs on the Thor itself.
4. **The browser route ends in "run one script" with no word on how.** That is a terminal step for personas 3 and 4, who do not use one, and it is typing on an on-screen keyboard.
5. **The pre-orderer cannot see their route.** Nothing on the page says you can build a setup now and save it for a device that has not arrived.
6. **Nothing says the account is optional on the website.** The only line is "The app works without an account". The security-cautious gamer (7) needs to see it for every route, and to see that they can read what will run.
7. **The download section makes you choose a platform.** The vision is that the site works out the right download. All four buttons also lead to one releases page where only a Windows pre-release exists.
8. **Presets from other people are missing.** "Profiles" is described only as saving your own setup. The preset picker (8) and community profiler (9) have nothing.
9. **Network setup is not offered** as a way to set up.
10. **Backing up before a wipe is not mentioned** on the USB stick route, which is the one that erases the device.
11. **The USB stick is offered as a preference.** The vision is that it is what you use when cable is not possible, and the only way when reinstalling the operating system. The card does not say it erases the device.
12. **Offline mode is not mentioned.**
