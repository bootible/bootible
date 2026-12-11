#!/bin/bash
# Runs as root inside Valve's SteamOS repair image, in a VM (see bake.sh).
#
# 1. Reimages /dev/nvme0n1 with Valve's own repair_device.sh, with no prompts.
# 2. Prepares both partsets of the installed OS for testing: sshd on, the test
#    key authorised, and those files kept across OS updates.
# 3. Powers off.
#
# Progress goes to the serial port as "BOOTIBLE-SETUP ..." lines, which bake.sh
# watches. The host serves this script and key.pub at http://10.0.2.2:8000.
set -euo pipefail
exec > >(tee /dev/ttyS0) 2>&1

# bake.sh may type the start command more than once if a terminal was slow to open.
mkdir /run/bootible-setup 2>/dev/null || { echo "BOOTIBLE-SETUP already running"; exit 0; }
trap 'echo "BOOTIBLE-SETUP failed at line $LINENO"; sync; systemctl poweroff' ERR
echo "BOOTIBLE-SETUP start"

# A copy of Valve's script with the steps that only make sense on a real Deck
# turned off: the reboot prompt, the NVMe secure erase, BIOS flashing and the
# controller update. Its own wait-forever on error becomes an exit.
SRC=/home/deck/tools/repair_device.sh
sed -e 's/^\s*prompt_reboot .*/  :/' \
    -e 's/^\s*sanitize_all$/  :/' \
    -e 's/^\(\s*\).*"\$biostool".*/\1:/' \
    -e 's/^\(\s*\)JUPITER_CONTROLLER_UPDATE_IN_OOBE=1 .*/\1:/' \
    -e 's/^\(\s*\)sleep infinity/\1exit 9/' \
    "$SRC" > /home/deck/tools/vm_repair.sh
chmod +x /home/deck/tools/vm_repair.sh
cd /home/deck/tools
NOPROMPT=1 ./vm_repair.sh all
echo "BOOTIBLE-SETUP reimage done"

KEY="$(curl -fsS http://10.0.2.2:8000/key.pub)"
# The first boot can pick either partset, and an update writes the other one,
# so both are set up. /etc/atomic-update.conf.d lists files an update keeps.
for PS in A B; do
  echo "BOOTIBLE-SETUP partset $PS"
  steamos-chroot --disk /dev/nvme0n1 --partset "$PS" -- bash -euc '
    mkdir -p /etc/ssh/authorized_keys /etc/ssh/sshd_config.d /etc/atomic-update.conf.d
    printf "%s\n" "$1" > /etc/ssh/authorized_keys/deck
    chmod 644 /etc/ssh/authorized_keys/deck
    printf "AuthorizedKeysFile .ssh/authorized_keys /etc/ssh/authorized_keys/%%u\nPasswordAuthentication no\n" \
      > /etc/ssh/sshd_config.d/10-bootible-test.conf
    echo "deck:bootible-test" | chpasswd
    systemctl enable sshd
    printf "%s\n" /etc/ssh/authorized_keys/deck /etc/ssh/sshd_config.d/10-bootible-test.conf \
      /etc/systemd/system/multi-user.target.wants/sshd.service > /etc/atomic-update.conf.d/bootible-test.conf
    grep -E "^(VERSION_ID|BUILD_ID)=" /etc/os-release
  ' -- "$KEY"
done
echo "BOOTIBLE-SETUP configured"
sync
systemctl poweroff
