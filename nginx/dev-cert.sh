#!/usr/bin/env bash
# Generates a self-signed certificate for local development of the nginx
# reverse proxy. Browsers will warn the cert is untrusted; that is expected.
#
# Usage:  ./nginx/dev-cert.sh [HOSTNAME]
#         (default HOSTNAME is "localhost")
#
# The certificate is written to nginx/certs/{fullchain.pem,privkey.pem},
# which is the location the nginx container expects.

set -euo pipefail

HOSTNAME="${1:-localhost}"
DIR="$(dirname "$0")/certs"
mkdir -p "$DIR"

if [[ -f "$DIR/fullchain.pem" && -f "$DIR/privkey.pem" ]]; then
  echo "Certs already exist in $DIR. Delete them to regenerate."
  exit 0
fi

openssl req -x509 -nodes -newkey rsa:2048 -days 365 \
  -keyout "$DIR/privkey.pem" -out "$DIR/fullchain.pem" \
  -subj "/CN=$HOSTNAME" \
  -addext "subjectAltName=DNS:$HOSTNAME,DNS:localhost,IP:127.0.0.1"

chmod 600 "$DIR/privkey.pem"
echo "Wrote self-signed cert for $HOSTNAME to $DIR"
echo "For production, replace these with Let's Encrypt or a real CA cert."
