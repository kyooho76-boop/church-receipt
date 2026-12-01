#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

import { getProjectRoot, ensureDirectory } from "../src/project-config.mjs";

const projectRoot = getProjectRoot(import.meta.url);
const releaseDir = path.join(projectRoot, "release");
const stagingDir = path.join(releaseDir, "church-receipt-distributable");
const internalDirName = "program-files";
const internalProjectDir = path.join(stagingDir, internalDirName);
const zipPath = path.join(releaseDir, "church-receipt-distributable.zip");

const topLevelInstallName = "1-windows-install-START-HERE.cmd";
const topLevelRunName = "2-windows-run-MONTHLY.cmd";
const topLevelMacInstallName = "3-mac-install-START-HERE.command";
const topLevelMacRunName = "4-mac-run-MONTHLY.command";
const topLevelMacGuideName = "Guide-Mac.pdf";
const topLevelWindowsGuideName = "Guide-Windows.pdf";

const internalRootItems = [
  ".gitignore",
  "README.md",
  "package.json",
  "config",
  "scripts",
  "src",
  "logs",
  "manifests",
  "state",
  "windows-install.cmd",
  "windows-run.cmd",
  "windows-build-manifest.cmd",
  "windows-guided-run.cmd"
];

function resetDir(dirPath) {
  fs.rmSync(dirPath, { recursive: true, force: true });
  fs.mkdirSync(dirPath, { recursive: true });
}

function copyRecursive(sourcePath, destinationPath) {
  const stat = fs.statSync(sourcePath);

  if (stat.isDirectory()) {
    fs.mkdirSync(destinationPath, { recursive: true });
    for (const entry of fs.readdirSync(sourcePath)) {
      copyRecursive(path.join(sourcePath, entry), path.join(destinationPath, entry));
    }
    return;
  }

  fs.mkdirSync(path.dirname(destinationPath), { recursive: true });
  if (path.extname(destinationPath).toLowerCase() === ".cmd") {
    const contents = fs.readFileSync(sourcePath, "utf8").replace(/\r?\n/g, "\r\n");
    fs.writeFileSync(destinationPath, contents, "utf8");
    return;
  }

  fs.copyFileSync(sourcePath, destinationPath);
}

function createZipArchive(stagingRoot, outputZipPath) {
  if (process.platform === "darwin") {
    execFileSync("ditto", ["-c", "-k", "--norsrc", "--keepParent", stagingRoot, outputZipPath]);
    return;
  }

  if (process.platform === "win32") {
    const escapedSource = stagingRoot.replaceAll("'", "''");
    const escapedZip = outputZipPath.replaceAll("'", "''");
    execFileSync("powershell", [
      "-NoProfile",
      "-Command",
      `Compress-Archive -Path '${escapedSource}' -DestinationPath '${escapedZip}' -Force`
    ]);
    return;
  }

  execFileSync("zip", ["-r", outputZipPath, path.basename(stagingRoot)], {
    cwd: path.dirname(stagingRoot)
  });
}

function writeTextFile(filePath, contents) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const extension = path.extname(filePath).toLowerCase();
  const normalizedContents = extension === ".cmd"
    ? contents.replace(/\r?\n/g, "\r\n")
    : contents;
  fs.writeFileSync(filePath, normalizedContents, "utf8");

  if (extension === ".command") {
    fs.chmodSync(filePath, 0o755);
  }
}

function createTopLevelWindowsInstallWrapper() {
  return `@echo off
cd /d "%~dp0"
echo [1/2] Starting installer...
set WRAPPED_LAUNCH=1
call ".\\${internalDirName}\\windows-install.cmd"
set WRAPPED_LAUNCH=
if errorlevel 1 goto :fail
echo.
echo Install completed.
echo Next time, double-click "${topLevelRunName}".
pause
exit /b 0

:fail
echo.
echo Install failed.
pause
exit /b 1
`;
}

function createTopLevelWindowsRunWrapper() {
  return `@echo off
cd /d "%~dp0"
set WRAPPED_LAUNCH=1
call ".\\${internalDirName}\\windows-run.cmd"
set WRAPPED_LAUNCH=
if errorlevel 1 goto :fail
echo.
echo Run completed.
pause
exit /b 0

:fail
echo.
echo Run failed.
pause
exit /b 1
`;
}

function createTopLevelMacInstallWrapper() {
  return `#!/bin/bash
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR/program-files" || exit 1

if ! command -v npm >/dev/null 2>&1; then
  echo
  echo "Node.js or npm was not found."
  echo "Install the LTS version from https://nodejs.org and run this file again."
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
echo "Next time, double-click \\"${topLevelMacRunName}\\"."
read -n 1 -s -r -p "Press any key to close..."
echo
`;
}

function createTopLevelMacRunWrapper() {
  return `#!/bin/bash
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR/program-files" || exit 1

if ! command -v npm >/dev/null 2>&1; then
  echo
  echo "Node.js or npm was not found."
  echo "Install the LTS version from https://nodejs.org and run this file again."
  read -n 1 -s -r -p "Press any key to close..."
  echo
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo
  echo "The program is not installed yet."
  echo "Run ${topLevelMacInstallName} first."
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
`;
}

function createReceiptsGuideText() {
  return [
    "이 폴더 안에 월별 영수증 폴더를 만들어 넣으세요.",
    "",
    "예시:",
    "26년 3월",
    "26년 4월",
    "",
    "예:",
    "receipts/26년 4월/영수증파일들..."
  ].join("\n");
}

ensureDirectory(releaseDir);
resetDir(stagingDir);
fs.mkdirSync(internalProjectDir, { recursive: true });

for (const item of internalRootItems) {
  const sourcePath = path.join(projectRoot, item);
  if (!fs.existsSync(sourcePath)) {
    continue;
  }
  copyRecursive(sourcePath, path.join(internalProjectDir, item));
}

fs.mkdirSync(path.join(stagingDir, "receipts"), { recursive: true });
writeTextFile(path.join(stagingDir, "receipts", "PUT_RECEIPTS_HERE.txt"), createReceiptsGuideText());

copyRecursive(
  path.join(projectRoot, "Guide-Mac.pdf"),
  path.join(stagingDir, topLevelMacGuideName)
);
copyRecursive(
  path.join(projectRoot, "Guide-Windows.pdf"),
  path.join(stagingDir, topLevelWindowsGuideName)
);

writeTextFile(path.join(stagingDir, topLevelInstallName), createTopLevelWindowsInstallWrapper());
writeTextFile(path.join(stagingDir, topLevelRunName), createTopLevelWindowsRunWrapper());
writeTextFile(path.join(stagingDir, topLevelMacInstallName), createTopLevelMacInstallWrapper());
writeTextFile(path.join(stagingDir, topLevelMacRunName), createTopLevelMacRunWrapper());

fs.rmSync(zipPath, { force: true });
createZipArchive(stagingDir, zipPath);

console.log(`공유용 zip 생성 완료: ${zipPath}`);
console.log("압축을 풀면 상단에 설치 파일, 실행 파일, 안내서, receipts 폴더만 보이도록 정리했습니다.");
