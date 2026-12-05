---
description: How custom firmware gets onto a 3DS or PSP, which steps a PC can do, and what New Zealand, US and other law and enforcement history say about a free tool that sets it up. Research input, not legal advice.
tags: [cfw, 3ds, psp, legality, tpm, dmca, research, retro]
audience: { human: 70, agent: 30 }
purpose: { research: 85, reference: 15 }
---

# Custom firmware for 3DS and PSP: process and legality

**This is research input, not legal advice.** It collects the law, enforcement history and technical process so Gavin can decide whether bootible should help set up custom firmware (CFW) on a 3DS or PSP. Researched December 2026; every version and URL is "verify at build time".

Evidence: 📄 repo or primary record, 📚 official docs or statute, 🧠 synthesis, 💭 secondary or unverified.

## What bootible already says

- bootible is a "pipe" between a handheld and the user's own storage; it never ships, indexes or sources ROMs, ISOs, CIAs or BIOS. Gavin: "I dont need Nintendo suing me". 📄 `docs/v2/findings.md:148`
- The `guided` provisioning model opens the maintained guide (3ds.hacks.guide, pspunk.com) and the user runs the exploit on the console. 📄 `docs/v2/flows/provision-guided.md:30`

## The process today

### 3DS / 2DS

- The community guide is [3ds.hacks.guide](https://3ds.hacks.guide/) (Nintendo Homebrew; [repo](https://github.com/hacks-guide/Guide_3DS) MIT, active). It ends with boot9strap + Luma3DS, which removes region lock and runs unsigned software. 📚
- The main entry point is **MSET9** ([hacks-guide/MSET9](https://github.com/hacks-guide/MSET9)): system versions 11.4–11.17, any region. It needs no keys and no cartridge. It works by crafted folder and file names on the SD card that trigger an unchecked return value in the console's own extdata enumeration. Fallbacks: ntrboot (DS flashcart) or a soldered hardmod. 📄📚
- **The PC half is already scripted.** The guide's MSET9 CLI page has the user install Python 3, download the release and run its menu: create the hacked ID1 folder, check, inject, remove trigger, remove MSET9. It also offers Android/ChromeOS (Play Store) and iOS variants. 📚 [MSET9 CLI](https://3ds.hacks.guide/installing-boot9strap-(mset9-cli).html)
- **The console half is interleaved with the PC half and can't be automated.** On the console: Mii Maker, reset the software database, open Extra Data and leave it open. Then pull the SD card with the console on, inject on the PC, reinsert, press a key combo, watch seven green steps, save the Luma settings. Then back to the PC to clean up, then a mandatory "finalising" section. 📚 same page
- The MSET9 release bundles Luma3DS, SafeB9SInstaller, 3ds-hbmenu, boot9strap and usr2arm9ldr. Licences: [Luma3DS](https://github.com/LumaTeam/Luma3DS) GPL-3.0, [boot9strap](https://github.com/SciresM/boot9strap) GPL-3.0, [GodMode9](https://github.com/d0k3/GodMode9) GPL-3.0, MSET9 none declared. All four were active in late 2026. 📄 GitHub API
- Nintendo Network is shut down; the guide says modding doesn't affect what's left. Pretendo (replacement servers) is work in progress. 📚 [3ds.hacks.guide](https://3ds.hacks.guide/)

### PSP

- **ARK-4** ([PSP-Archive/ARK-4](https://github.com/PSP-Archive/ARK-4)) supports every PSP model except Strider2, and the Vita via Adrenaline. Its maintainers archived it on 2 Aug 2026 as a bridge to **ARK-5** ([PSP-Arkfive/ARK-5](https://github.com/PSP-Arkfive/ARK-5), GPL-3.0), whose release status was unclear. 📄 ([Wololo, Mar 2026](https://wololo.net/2026/03/19/psp-ps-vita-adrenaline-8-and-ark-5-on-the-horizon/) 💭)
- Prerequisite: official firmware 6.60 or 6.61, which the user installs from Sony's update. 📚 [pspunk](https://www.pspunk.com/psp-ark/)
- PC half: copy `ARK_01234` to `/PSP/SAVEDATA/` and `ARK_Loader` (and optionally `ARK_cIPL`) to `/PSP/GAME/` on the Memory Stick. Console half: launch ARK Loader from the menu. The install is lost at power-off unless the cIPL flasher makes it permanent. 📚 ARK-4 README
- The Pandora / DC-ARK recovery route uses Sony's own 6.61 update file, which is Sony's copyright and must come from the user. 📚

### Others, for context

- Vita: [vita.hacks.guide](https://vita.hacks.guide/) (Ensō on 3.65 or below). 📚
- Wii: [ModMii](https://modmii.github.io/) is a long-running Windows tool that downloads everything and prepares the SD card for a Wii softmod. It is the closest precedent for a PC-side CFW prep tool. 📚

🧠 A PC tool's share is the downloading, unpacking and copying to the card. Every step that runs the exploit stays on the console, and for MSET9 the two are interleaved: the card has to come out mid-way and go back in.

## The law

### New Zealand (where bootible's developer lives)

Read directly from the Copyright Act 1994 as amended in 2008 and 2018. 📚 [legislation.govt.nz](https://www.legislation.govt.nz/act/public/1994/0143/latest/DLM1705854.html)

- **A TPM is only a TPM if it stops infringement.** s 226: a technological protection measure is a measure that "in the normal course of its operation prevents or inhibits the infringement of copyright". It does not include a measure "to the extent that… it only controls any access to a work for non-infringing purposes", for example region locking of a non-infringing copy.
- **A circumvention device has a dual-use test.** s 226: it must be "primarily designed, produced, or adapted" for circumvention **and** have "only limited commercially significant application" otherwise.
- **The bans turn on infringement, not on circumvention.** s 226A:
  - Making or distributing a circumvention device is banned only if the person "knows or has reason to believe that it will, or is likely to, be used to infringe copyright".
  - Providing a circumvention service is banned only if the provider intends it to enable circumvention **and** knows or has reason to believe it will likely be used to infringe.
  - Publishing circumvention information is banned only if the publisher "intends that the information will be used to infringe".
- **Circumventing for yourself is not prohibited.** s 226A contains no ban on the act itself.
- **The offence needs business and knowledge.** s 226C makes the same three acts offences only "in the course of business", and only where the person knows (not "has reason to believe") that infringement is likely. Penalty: up to $150,000, 5 years in prison, or both. Otherwise the remedies are civil, the same as for copyright infringement (s 226B).
- **Permitted acts are protected.** s 226D: the issuer's rights don't prevent a "permitted act", meaning anything that doesn't infringe copyright.
- No NZ court case on console CFW was found.

🧠 The NZ test hinges on two questions: whether Nintendo's and Sony's protections count as TPMs, which they do to the extent they stop infringement; and on knowledge or intent about infringement. A tool that refuses to touch game content and says so is on the facts that test asks about. Whether that is enough is a question for a lawyer.

### United States (where GitHub is, and many users)

- 17 U.S.C. §1201(a)(1) bans the act of circumventing an access control. §1201(a)(2) and (b) ban **trafficking** in a tool that is primarily designed for circumvention, has limited other commercial purpose, or is marketed for circumvention. Unlike NZ, there is no infringement condition. 📚 [law.cornell.edu](https://www.law.cornell.edu/uscode/text/17/1201) (from the statute's structure; not re-read this pass)
- The Library of Congress's three-yearly exemptions (latest 2024, [89 FR 85437](https://www.govinfo.gov/content/pkg/FR-2024-10-28/pdf/2024-24563.pdf)) reportedly still exclude console jailbreaking. They cover only the act, never trafficking. 💭 [SFC](https://sfconservancy.org/news/2024/oct/31/success-in-2024-dmca-exemptions/)
- The 2027 cycle is under way ([copyright.gov](https://www.copyright.gov/1201/2027/index.html)); no console-jailbreak petition was found.
- No ruling was found on a tool that downloads third-party CFW and copies it to a card. Nintendo's March 2024 takedown notices claimed that even **linking** to circumvention tools is trafficking. That is Nintendo's position, not a court's. 💭 [TorrentFreak](https://torrentfreak.com/nintendo-hits-circumvention-tool-linkers-with-dmca-trafficking-violation-240314/)

### Elsewhere

- **EU:** *Nintendo v PC Box* (C-355/12, 2014). Protection must be proportionate, and how a device is actually used (piracy vs lawful) matters. Decided about selling devices. 📚
- **UK:** *Nintendo v Playables* [2010] EWHC 1932 (Ch). Sellers of R4 cards lost, and the homebrew argument didn't save them. 📚 [National Archives](https://caselaw.nationalarchives.gov.uk/ewhc/ch/2010/1932)
- **Japan:** arrests under the Unfair Competition Prevention Act (2012 onward; 2021; April 2024). Every reported case involved a **paid** service or modded console. 💭
- **Australia:** *Stevens v Sony* [2005] HCA 58 found a mod chip wasn't a circumvention device, but the law was amended afterwards. The current wording wasn't checked. 📚

## Enforcement history

| Target | What happened | Touches |
|---|---|---|
| Team Xecuter (Gary Bowser) | 40 months in prison, Feb 2022. [DOJ](https://www.justice.gov/usao-wdwa/pr/public-voice-and-principal-salesperson-notorious-videogame-piracy-group-sentenced-3) 📄 | Sold devices, incl. for 3DS |
| Yuzu (Tropic Haze) | §1201 suit Feb 2024, settled for $2.4M; Citra also went offline 💭 | Switch emulator; key handling |
| Lockpick, SigPatches + forks | GitHub takedowns 2022–2024 💭 [TorrentFreak](https://torrentfreak.com/poking-nintendo-why-lockpick-dmca-blitz-should-surprise-no-one-230508/) | Key dumping, signature patches |
| freeShop | Taken down Dec 2016 💭 | eShop piracy client |
| Modded-hardware sellers | $2M judgment (2025); Dutch MIG Switch injunction 💭 | Paid hardware |
| **3DS CFW** (Luma3DS, boot9strap, GodMode9, MSET9, hacks.guide) | **No takedown found.** GitHub's DMCA notice archive has no notice naming them, and all four repos were active in Nov 2026 📄 | |
| **PSP CFW** (ARK-4) | No Sony action found. ARK-4 was archived by its own maintainers 📄 | |
| Sony, other consoles | PS3 CFW takedowns (2011), Devhook (2006) 💭 | |

🧠 The pattern: enforcement has hit **selling** (devices, paid services), **piracy-facing** tools (eShop clones), and tools that handle **keys or signatures**. Free, open-source 3DS and PSP CFW that needs no keys has stayed up for years. That is a fact about enforcement choices, not a legal safe harbour.

## Risk factors raised by courts and commentators

- **Marketing.** §1201 asks whether a tool is "marketed for" circumvention; NZ asks about intent to infringe. Piracy language is the common thread in cases defendants lost.
- **Money.** Every prosecution found involved sales. Free tools still drew civil takedowns (Lockpick).
- **Hosting vs linking vs automating.** No ruling on automation; Nintendo asserts that linking is trafficking.
- **Keys and signatures.** The tools Nintendo targeted on GitHub touched keys or signature checks. MSET9, boot9strap and ARK-4 need no keys.
- **End of life.** The 3DS eShop closed in 2023 and the PSP long before. No authority says this changes the law; it may change enforcement priorities (💭).

## Not determined

- Whether a court anywhere would treat an orchestrating installer (download upstream CFW, copy to card) as the circumvention device itself.
- The current wording of the 2024 US exemption for consoles, and Australia's post-Stevens definitions.
- How EmuDeck, RetroDECK, Batocera and hacks.guide word their own disclaimers.
- hacks.guide's or Nintendo Homebrew's stance on third-party tools that wrap their guide.
- GitHub code search may not index every notice in github/dmca; "no notice found" is not proof of none.
