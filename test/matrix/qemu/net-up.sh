#!/usr/bin/env bash
# The network the e2e QEMU backend (test/e2e/lib/qemu.mts) boots guests on.
#
#   sudo test/matrix/qemu/net-up.sh [user]    make it; [user] runs qemu (default: $SUDO_USER)
#   sudo test/matrix/qemu/net-up.sh --down    take it away
#
# A tap device with the host at 10.77.0.1, dnsmasq handing the guest's MAC the
# fixed address 10.77.0.10 plus DNS, and NAT out of the default route so the
# guest reaches Flathub and GitHub. QEMU's own user network can't stand in: it
# drops the guest's broadcasts, and the discovery case needs the end-of-provision
# beacon to reach this host the way it reaches the app on a home network.
# Needs: iproute2, iptables, dnsmasq (dnsmasq-base on Ubuntu).
set -euo pipefail

TAP=bootible-tap0
NET=10.77.0.0/24
HOST_IP=10.77.0.1
GUEST_IP=10.77.0.10
GUEST_MAC=52:54:00:b0:07:10 # test/e2e/lib/qemu.mts QEMU_NET.mac
PIDFILE=/run/bootible-dnsmasq.pid

[ "$(id -u)" -eq 0 ] || { echo "net-up.sh: run as root (sudo)" >&2; exit 1; }

uplink=$(ip -4 route show default | awk '{print $5; exit}')
[ -n "$uplink" ] || { echo "net-up.sh: no default route to NAT through" >&2; exit 1; }

# Insert a rule once: rule <table> <chain> <args...>
rule() {
  local table=$1 chain=$2; shift 2
  iptables -t "$table" -C "$chain" "$@" 2>/dev/null || iptables -t "$table" -I "$chain" 1 "$@"
}
unrule() {
  local table=$1 chain=$2; shift 2
  while iptables -t "$table" -D "$chain" "$@" 2>/dev/null; do :; done
}

stop_dnsmasq() {
  if [ -f "$PIDFILE" ]; then
    kill "$(cat "$PIDFILE")" 2>/dev/null || true
    rm -f "$PIDFILE"
  fi
}

if [ "${1:-}" = "--down" ]; then
  stop_dnsmasq
  unrule nat POSTROUTING -s "$NET" -o "$uplink" -j MASQUERADE
  unrule filter FORWARD -i "$TAP" -o "$uplink" -j ACCEPT
  unrule filter FORWARD -i "$uplink" -o "$TAP" -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT
  unrule filter INPUT -i "$TAP" -j ACCEPT
  ip link del "$TAP" 2>/dev/null || true
  echo "net-up.sh: $TAP removed"
  exit 0
fi

owner=${1:-${SUDO_USER:-root}}
command -v dnsmasq >/dev/null || { echo "net-up.sh: dnsmasq is not installed" >&2; exit 1; }

ip link show "$TAP" >/dev/null 2>&1 || ip tuntap add dev "$TAP" mode tap user "$owner"
ip addr replace "$HOST_IP/24" dev "$TAP"
ip link set "$TAP" up

sysctl -qw net.ipv4.ip_forward=1
rule nat POSTROUTING -s "$NET" -o "$uplink" -j MASQUERADE
# Docker on the runner sets FORWARD's policy to DROP; these go in ahead of it.
rule filter FORWARD -i "$TAP" -o "$uplink" -j ACCEPT
rule filter FORWARD -i "$uplink" -o "$TAP" -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT
# DHCP, DNS, and the beacon from the guest to this host.
rule filter INPUT -i "$TAP" -j ACCEPT

stop_dnsmasq
dnsmasq \
  --interface="$TAP" --bind-dynamic --except-interface=lo \
  --dhcp-range=10.77.0.50,10.77.0.99,12h \
  --dhcp-host="$GUEST_MAC,$GUEST_IP" \
  --dhcp-option=option:router,"$HOST_IP" \
  --dhcp-option=option:dns-server,"$HOST_IP" \
  --dhcp-leasefile=/run/bootible-dnsmasq.leases \
  --pid-file="$PIDFILE"

echo "net-up.sh: $TAP up for $owner, host $HOST_IP, guest $GUEST_IP via $uplink"
