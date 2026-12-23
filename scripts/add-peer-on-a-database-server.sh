#!/bin/sh
# Run on prod1, prod2 and prod3, one at a time, as root: makes one new
# machine a peer of this server's private network (WireGuard, wg0). The
# running network is not restarted and no other peer is touched: the new
# peer is added to the running network with "wg addconf", and the same
# lines are then written to the end of /etc/wireguard/wg0.conf, so that
# the peer is still there after a restart.
#
#   sudo sh add-peer-on-a-database-server.sh <name> <its private address> <its public address> <its public key>
#   for example: ... convert1 10.11.0.52 203.0.113.7 <44 characters>
#
# It stops and changes nothing when a value has the wrong form, when the
# name, the private address or the key is in the settings already, or
# when WireGuard refuses the new lines.
set -eu

CONF=/etc/wireguard/wg0.conf

say_stop() {
  echo "STOP: $1. Nothing was changed."
  exit 1
}

[ "$(id -u)" = 0 ] || say_stop "this script must run as root"
[ "$#" -eq 4 ] || say_stop "four values are needed: the name, the private address, the public address, the public key"
NAME=$1
PRIVATE=$2
PUBLIC=$3
KEY=$4
echo "$NAME" | grep -E -q '^[a-z][a-z0-9]{1,19}$' || say_stop "\"$NAME\" is not a machine's name"
echo "$PRIVATE" | grep -E -q '^10\.11\.0\.[0-9]{1,3}$' || say_stop "the private address must be 10.11.0.<number>"
echo "$PUBLIC" | grep -E -q '^([0-9]{1,3}\.){3}[0-9]{1,3}$' || say_stop "\"$PUBLIC\" is not a public address"
echo "$KEY" | grep -E -q '^[A-Za-z0-9+/]{43}=$' || say_stop "\"$KEY\" is not a WireGuard public key (43 characters and =)"
[ -s "$CONF" ] || say_stop "$CONF is not there"
wg show wg0 > /dev/null 2>&1 || say_stop "the network wg0 is not running"
! grep -q -x "# $NAME" "$CONF" || say_stop "$NAME is in the settings already"
! grep -q -F "AllowedIPs = $PRIVATE/32" "$CONF" || say_stop "$PRIVATE belongs to a peer already"
! grep -q -F "PublicKey = $KEY" "$CONF" || say_stop "this key belongs to a peer already"
! wg show wg0 peers | grep -q -x -F "$KEY" || say_stop "the running network has this key already"
! wg show wg0 allowed-ips | grep -q -F "$PRIVATE/32" || say_stop "the running network has $PRIVATE already"

BLOCK=$(mktemp)
trap 'rm -f "$BLOCK"' EXIT
{
  echo "# $NAME"
  echo '[Peer]'
  echo "PublicKey = $KEY"
  echo "AllowedIPs = $PRIVATE/32"
  echo "Endpoint = $PUBLIC:51820"
  echo 'PersistentKeepalive = 25'
} > "$BLOCK"

before=$(wg show wg0 peers | grep -c .)
wg addconf wg0 "$BLOCK" || say_stop "WireGuard refused the new lines"
cp -p "$CONF" "$CONF.before-$NAME"
{ echo; cat "$BLOCK"; } >> "$CONF"
after=$(wg show wg0 peers | grep -c .)

echo "peers before: $before, now: $after"
wg show wg0 allowed-ips | grep -F "$PRIVATE/32"
echo "added: $NAME as $PRIVATE; the settings of before: $CONF.before-$NAME"
