#!/bin/sh
# Puts this machine on the private network of the masterpod's three servers
# (WireGuard, wg0) and lets those three, and nobody else, reach port 8443.
# Run as root, from the repository's folder. Safe to repeat.
#
#   sh scripts/private-network.sh key
#       installs WireGuard, makes this machine's key if it has none, and
#       prints the public half. The private half never leaves the machine.
#
#   sh scripts/private-network.sh join <this machine's private address> \
#       <prod1's public address> <prod1's public key> \
#       <prod2's public address> <prod2's public key> \
#       <prod3's public address> <prod3's public key>
#       writes /etc/wireguard/wg0.conf, starts the network now and at every
#       start, adds the three firewall rules, and says which of the three
#       servers it reaches.
#
# The three servers' private addresses are 10.11.0.11, 10.11.0.12 and
# 10.11.0.13 (Z-TestNet/production_specs_designs/production_servers/addresses-and-names.md).
set -eu

DIR=/etc/wireguard
PORT=8443

say_stop() {
  echo "STOP: $1. Nothing was changed."
  exit 1
}

is_address() {
  echo "$1" | grep -E -q '^([0-9]{1,3}\.){3}[0-9]{1,3}$'
}

is_key() {
  # A WireGuard key: 43 base64 characters and one "=".
  echo "$1" | grep -E -q '^[A-Za-z0-9+/]{43}=$'
}

[ "$(id -u)" = 0 ] || say_stop "this script must run as root"

case "${1:-}" in
  key)
    export DEBIAN_FRONTEND=noninteractive
    command -v wg > /dev/null 2>&1 || { apt-get update > /root/private-network-apt.txt 2>&1 && apt-get install -y wireguard >> /root/private-network-apt.txt 2>&1; } || say_stop "WireGuard could not be installed (see /root/private-network-apt.txt)"
    install -d -m 700 "$DIR"
    if [ ! -s "$DIR/wg0.privkey" ]; then
      ( umask 077; wg genkey > "$DIR/wg0.privkey" )
    fi
    chmod 600 "$DIR/wg0.privkey"
    wg pubkey < "$DIR/wg0.privkey" > "$DIR/wg0.pub"
    echo "$(hostname -s) public key: $(cat "$DIR/wg0.pub")"
    ;;

  join)
    [ "$#" -eq 8 ] || say_stop "join takes seven values: this machine's private address, then for prod1, prod2 and prod3 the public address and the public key"
    OWN=$2
    echo "$OWN" | grep -E -q '^10\.11\.0\.[0-9]{1,3}$' || say_stop "the private address must be 10.11.0.<number>"
    case "$OWN" in 10.11.0.11|10.11.0.12|10.11.0.13) say_stop "$OWN is one of the three servers' own addresses" ;; esac
    for value in "$3" "$5" "$7"; do is_address "$value" || say_stop "\"$value\" is not a public address"; done
    for value in "$4" "$6" "$8"; do is_key "$value" || say_stop "\"$value\" is not a WireGuard public key (43 characters and =)"; done
    [ "$4" != "$6" ] && [ "$4" != "$8" ] && [ "$6" != "$8" ] || say_stop "two of the three keys are the same"
    [ -s "$DIR/wg0.privkey" ] || say_stop "this machine has no key yet: run this script with the word key first"
    is_key "$(wg pubkey < "$DIR/wg0.privkey")" || say_stop "this machine's own key cannot be read"
    ufw status | grep -q '^Status: active' || say_stop "the firewall is not on"

    ( umask 077
      {
        echo '[Interface]'
        echo "# $(hostname -s)"
        echo "Address = $OWN/24"
        echo 'ListenPort = 51820'
        echo 'MTU = 1420'
        echo "PrivateKey = $(cat "$DIR/wg0.privkey")"
        n=1
        for pair in "$3 $4" "$5 $6" "$7 $8"; do
          echo
          echo "# prod$n"
          echo '[Peer]'
          echo "PublicKey = ${pair#* }"
          echo "AllowedIPs = 10.11.0.1$n/32"
          echo "Endpoint = ${pair% *}:51820"
          echo 'PersistentKeepalive = 25'
          n=$((n + 1))
        done
      } > "$DIR/wg0.conf.new"
    )
    [ ! -e "$DIR/wg0.conf" ] || cp -p "$DIR/wg0.conf" "$DIR/wg0.conf.before"
    install -m 600 -o root -g root "$DIR/wg0.conf.new" "$DIR/wg0.conf"
    rm -f "$DIR/wg0.conf.new"
    systemctl enable wg-quick@wg0 > /dev/null 2>&1
    systemctl restart wg-quick@wg0

    for n in 1 2 3; do
      ufw allow in on wg0 from "10.11.0.1$n" to any port "$PORT" proto tcp comment "wire prod$n video" < /dev/null > /dev/null
    done

    sleep 3
    grep -v '^PrivateKey' "$DIR/wg0.conf"
    echo
    reached=0
    for n in 1 2 3; do
      if ping -c 1 -W 2 "10.11.0.1$n" > /dev/null 2>&1; then
        echo "prod$n: reached"
        reached=$((reached + 1))
      else
        echo "prod$n: NOT reached (has prod$n got this machine as a peer yet?)"
      fi
    done
    echo "reached $reached of 3"
    ;;

  *)
    echo "usage: sh scripts/private-network.sh key"
    echo "       sh scripts/private-network.sh join <private address> <prod1 address> <prod1 key> <prod2 address> <prod2 key> <prod3 address> <prod3 key>"
    exit 2
    ;;
esac
