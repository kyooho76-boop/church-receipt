#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { getProjectRoot, ensureDirectory, resolveVisibleReceiptsDir, loadDefaults } from "../src/project-config.mjs";
import { checkForUpdate } from "../src/updater.mjs";
import { askQuestion } from "../src/prompt.mjs";
import { loadState } from "../src/state.mjs";

function ensureBaseDirectories(projectRoot, receiptsDir) {
  ensureDirectory(receiptsDir);

  for (const dirName of ["manifests", "state", "logs", "chrome-profile"]) {
    ensureDirectory(path.join(projectRoot, dirName));
  }
}

function getReceiptMonthFolders(receiptsDir) {
  if (!fs.existsSync(receiptsDir)) {
    return [];
  }

  return fs
    .readdirSync(receiptsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const fullPath = path.join(receiptsDir, entry.name);
      return {
        name: entry.name,
        fullPath,
        modifiedAt: fs.statSync(fullPath).mtimeMs
      };
    })
    .sort((left, right) => right.modifiedAt - left.modifiedAt);
}

function buildCurrentMonthFolderCandidates() {
  const now = new Date();
  const fullYear = now.getFullYear();
  const shortYear = String(fullYear).slice(-2);
  const month = now.getMonth() + 1;

  return [
    `${shortYear}년 ${month}월`,
    `${fullYear}년 ${month}월`
  ];
}

function chooseDefaultFolder(folders) {
  const currentMonthCandidates = buildCurrentMonthFolderCandidates();
  const currentMonthFolder = folders.find((folder) => currentMonthCandidates.includes(folder.name.normalize("NFC")));
  return currentMonthFolder ?? folders[0];
}

async function chooseMonthFolder(receiptsDir) {
  const folders = getReceiptMonthFolders(receiptsDir);

  if (folders.length === 0) {
    console.log("`영수증` 폴더 안에 월 폴더가 없습니다.");
    console.log("예: 영수증/26년 4월");
    process.exit(1);
  }

  console.log("실행 가능한 월 폴더 목록:");
  for (const [index, folder] of folders.entries()) {
    console.log(`${index + 1}. ${folder.name}`);
  }
  console.log("");
  const defaultFolder = chooseDefaultFolder(folders);
  const defaultIndex = folders.findIndex((folder) => folder.fullPath === defaultFolder.fullPath);
  console.log(`기본 선택은 ${defaultIndex + 1}번: ${defaultFolder.name}`);

  const answer = (await askQuestion(`실행할 월 폴더 번호를 입력하세요. 그냥 Enter 면 ${defaultIndex + 1}번으로 진행합니다: `)).trim();

  if (!answer) {
    return defaultFolder;
  }

  const asNumber = Number(answer);
  if (Number.isInteger(asNumber) && asNumber >= 1 && asNumber <= folders.length) {
    return folders[asNumber - 1];
  }

  const byName = folders.find((folder) => folder.name === answer);
  if (byName) {
    return byName;
  }

  console.log(`잘못된 입력이라 ${defaultIndex + 1}번으로 진행합니다.`);
  return defaultFolder;
}

function runNodeScript(scriptPath, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      stdio: "inherit"
    });

    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(new Error(`스크립트 실행 실패: ${path.basename(scriptPath)} (exit=${code ?? "null"})`));
    });
  });
}

// 지난번에 중간에 멈춘 기록이 있고 앞부분 영수증이 그대로면, 이어서 할지 물어봅니다.
async function chooseResumeArgs(projectRoot) {
  const manifestsDir = path.join(projectRoot, "manifests");
  const latest = fs
    .readdirSync(manifestsDir)
    .filter((name) => name.endsWith(".generated.json"))
    .map((name) => path.join(manifestsDir, name))
    .sort((left, right) => fs.statSync(right).mtimeMs - fs.statSync(left).mtimeMs)[0];
  if (!latest) {
    return [];
  }

  const manifest = JSON.parse(fs.readFileSync(latest, "utf8"));
  const state = loadState(path.join(projectRoot, "state", `${manifest.name}.live.json`));
  const doneCount = state?.nextIndex ?? 0;
  if (doneCount <= 0 || doneCount >= manifest.entries.length) {
    return [];
  }

  const sameReceipts =
    state.completed.length === doneCount &&
    state.completed.every((done, index) => {
      const entry = manifest.entries[index];
      return entry.filename.normalize("NFC") === done.filename.normalize("NFC") && entry.amount === done.amount;
    });
  if (!sameReceipts) {
    console.log("지난번에 중간에 멈춘 기록이 있지만, 이미 등록한 영수증의 이름이나 순서가 바뀌어 이어서 할 수 없습니다.");
    return [];
  }

  console.log("");
  console.log(`지난번에 ${doneCount}/${manifest.entries.length}건까지 등록하고 멈췄습니다.`);
  const answer = (await askQuestion("이어서 할까요? 그냥 Enter 면 이어서, n 이면 처음부터 합니다: ")).trim().toLowerCase();
  return ["n", "no", "아니요"].includes(answer) ? [] : ["--resume"];
}

const projectRoot = getProjectRoot(import.meta.url);
const receiptsDir = resolveVisibleReceiptsDir(projectRoot);
const buildManifestScript = path.join(projectRoot, "scripts", "build-manifest.mjs");
const runScript = path.join(projectRoot, "scripts", "run.mjs");

ensureBaseDirectories(projectRoot, receiptsDir);

// 시작할 때 GitHub 에 새 버전이 있는지 확인하고, 업데이트했으면 새 코드로 다시 시작합니다.
if (!process.env.RECEIPT_SKIP_UPDATE) {
  const updateConfig = loadDefaults(projectRoot).update ?? {};
  if (await checkForUpdate({ projectRoot, repo: updateConfig.repo, branch: updateConfig.branch })) {
    const restarted = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
      stdio: "inherit",
      env: { ...process.env, RECEIPT_SKIP_UPDATE: "1" }
    });
    process.exit(restarted.status ?? 0);
  }
}

console.log("교회 영수증 자동입력 안내 실행을 시작합니다.");
console.log("1. 실행할 월 폴더를 고릅니다.");
console.log("2. 매니페스트를 자동 생성합니다.");
console.log("3. 브라우저를 열고 자동입력을 시작합니다.");
console.log("");

const selectedFolder = await chooseMonthFolder(receiptsDir);
const monthDirArg = selectedFolder.fullPath;

console.log(`선택한 월 폴더: ${selectedFolder.name}`);
console.log("");

try {
  await runNodeScript(buildManifestScript, ["--month-dir", monthDirArg]);
} catch {
  // 이유는 build-manifest 가 이미 출력했습니다.
  process.exit(1);
}

const resumeArgs = await chooseResumeArgs(projectRoot);

console.log("");
console.log("이제 자동입력을 시작합니다.");
console.log("로그인 창이 열리면 직접 로그인한 뒤, 새 기장 창을 그대로 두고 터미널에서 Enter 를 눌러주세요.");
console.log("");

await runNodeScript(runScript, resumeArgs);
