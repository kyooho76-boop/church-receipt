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
export PATH="$PATH:/usr/local/bin"

if ! command -v npm >/dev/null 2>&1; then
  echo
  echo "Node.js was not found."
  echo "Run 3_맥_처음설치.command first. It installs Node.js automatically."
  read -n 1 -s -r -p "Press any key to close..."
  echo
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo
  echo "The program is not installed yet."
  echo "Run 3_맥_처음설치.command first."
  read -n 1 -s -r -p "Press any key to close..."
  echo
  exit 1
fi

npm run run || {
  echo
  echo "Run failed."
  read -n 1 -s -r -p "Press any key to close..."
  echo
  exit 1
}

echo
echo "Run completed."
read -n 1 -s -r -p "Press any key to close..."
echo
