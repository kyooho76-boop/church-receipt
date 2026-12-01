#!/bin/bash
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
# Find the program folder by its contents, so renaming it does not break anything.
PROGRAM_DIR=""
for dir in "$SCRIPT_DIR"/*/; do
  if [ -f "$dir/scripts/guided-run.mjs" ]; then
    PROGRAM_DIR="$dir"
  fi
done
if [ -z "$PROGRAM_DIR" ]; then
  echo "The program folder was not found. Unzip the whole zip file first."
  read -n 1 -s -r -p "Press any key to close..."
  echo
  exit 1
fi
cd "$PROGRAM_DIR" || exit 1
# The Node.js installer puts node and npm in /usr/local/bin.
export PATH="$PATH:/usr/local/bin"

if ! command -v npm >/dev/null 2>&1; then
  echo
  echo "Node.js was not found. Installing Node.js LTS automatically."
  echo "This needs the internet and takes a few minutes."
  echo
  bash "./scripts/install-node-mac.sh"
  hash -r
fi

if ! command -v npm >/dev/null 2>&1; then
  echo
  echo "Node.js could not be installed automatically."
  echo "Check the internet connection and run this file again,"
  echo "or install the LTS version from https://nodejs.org and run this file again."
  read -n 1 -s -r -p "Press any key to close..."
  echo
  exit 1
fi

echo "[1/2] npm install"
npm install || {
  echo
  echo "Install failed during npm install."
  read -n 1 -s -r -p "Press any key to close..."
  echo
  exit 1
}

echo "[2/2] npm run setup"
npm run setup || {
  echo
  echo "Install failed during npm run setup."
  read -n 1 -s -r -p "Press any key to close..."
  echo
  exit 1
}

echo
echo "Install completed."
echo "Next time, double-click \"4_맥_매달실행.command\"."
read -n 1 -s -r -p "Press any key to close..."
echo
