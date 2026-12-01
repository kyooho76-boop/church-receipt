#!/bin/bash
# Downloads the latest Node.js LTS installer (.pkg) from nodejs.org, verifies its checksum and installs it.
# Used by 3_맥_처음설치.command when Node.js is not installed.
set -euo pipefail

DIST_URL="https://nodejs.org/dist"

# index.tab columns: version, date, files, npm, v8, uv, zlib, openssl, modules, lts, security
VERSION="$(curl -fsSL "$DIST_URL/index.tab" | awk -F'\t' 'NR > 1 && $10 != "-" && !found { print $1; found = 1 }')"
if [ -z "$VERSION" ]; then
  echo "Could not find a Node.js LTS release."
  exit 1
fi

PKG_NAME="node-$VERSION.pkg"
WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT
PKG_PATH="$WORK_DIR/$PKG_NAME"

echo "Downloading Node.js $VERSION..."
curl -fL --progress-bar -o "$PKG_PATH" "$DIST_URL/$VERSION/$PKG_NAME"

EXPECTED="$(curl -fsSL "$DIST_URL/$VERSION/SHASUMS256.txt" | awk -v name="$PKG_NAME" '$2 == name { print $1 }')"
ACTUAL="$(shasum -a 256 "$PKG_PATH" | awk '{ print $1 }')"
if [ -z "$EXPECTED" ] || [ "$EXPECTED" != "$ACTUAL" ]; then
  echo "Downloaded Node.js installer failed the checksum check."
  exit 1
fi

echo "Installing Node.js. Enter your Mac password in the window that appears."
# Shows the standard macOS password dialog instead of a terminal sudo prompt.
osascript \
  -e 'on run argv' \
  -e 'do shell script "/usr/sbin/installer -pkg " & quoted form of (item 1 of argv) & " -target /" with administrator privileges' \
  -e 'end run' \
  "$PKG_PATH"

echo "Node.js installed."
