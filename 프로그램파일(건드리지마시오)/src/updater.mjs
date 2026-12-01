import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";

import { askQuestion } from "./prompt.mjs";

// GitHub 저장소 안에서 프로그램 폴더의 이름입니다. 내 컴퓨터에서는 이름을 바꿔도 이 폴더로 덮어씁니다.
const PROGRAM_DIR_IN_REPO = "프로그램파일(건드리지마시오)";
// 실행하면서 생기는 내 정보는 업데이트가 절대 건드리지 않습니다.
const PROTECTED_DIRS = ["chrome-profile", "node_modules", "manifests", "state", "logs"];

function readLocalVersion(packageRoot) {
  try {
    return JSON.parse(fs.readFileSync(path.join(packageRoot, "version.json"), "utf8"));
  } catch {
    return { version: "0" };
  }
}

function compareVersions(left, right) {
  const a = String(left).split(".").map(Number);
  const b = String(right).split(".").map(Number);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const diff = (a[index] ?? 0) - (b[index] ?? 0);
    if (diff !== 0) {
      return diff;
    }
  }
  return 0;
}

async function fetchBuffer(url, timeoutMs) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
  if (!response.ok) {
    throw new Error(`${response.status} ${url}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

function readTarString(block, start, length) {
  const raw = block.subarray(start, start + length);
  const end = raw.indexOf(0);
  return raw.subarray(0, end === -1 ? raw.length : end).toString("utf8");
}

// GitHub 가 주는 tar.gz 를 외부 프로그램 없이 풉니다(한글 파일 이름 포함).
function parseTarGz(buffer) {
  const tar = zlib.gunzipSync(buffer);
  const entries = [];
  let offset = 0;
  let pendingPath = null;

  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) {
      break;
    }

    const name = readTarString(header, 0, 100);
    const mode = parseInt(readTarString(header, 100, 8) || "0", 8);
    const size = parseInt(readTarString(header, 124, 12) || "0", 8);
    const type = String.fromCharCode(header[156] || 48);
    const prefix = readTarString(header, 345, 155);
    const data = tar.subarray(offset + 512, offset + 512 + size);
    offset += 512 + Math.ceil(size / 512) * 512;

    if (type === "x") {
      const match = data.toString("utf8").match(/^\d+ path=(.*)$/mu);
      pendingPath = match ? match[1] : pendingPath;
      continue;
    }
    if (type === "L") {
      pendingPath = data.toString("utf8").replace(/\0+$/u, "");
      continue;
    }
    if (type === "g") {
      continue;
    }

    const fullPath = pendingPath ?? (prefix ? `${prefix}/${name}` : name);
    pendingPath = null;
    if (type === "0" || type === "\0") {
      entries.push({ path: fullPath.normalize("NFC"), mode, data });
    }
  }

  return entries;
}

function resolveDestination(relativePath, packageRoot, projectRoot) {
  if (relativePath.startsWith(`${PROGRAM_DIR_IN_REPO}/`)) {
    const inner = relativePath.slice(PROGRAM_DIR_IN_REPO.length + 1);
    if (PROTECTED_DIRS.includes(inner.split("/")[0])) {
      return null;
    }
    return path.join(projectRoot, ...inner.split("/"));
  }
  return path.join(packageRoot, ...relativePath.split("/"));
}

// 지금 실행 중인 윈도우 배치 파일은 고쳐 쓰면 실행이 꼬이므로 건너뜁니다.
function isRunningWindowsLauncher(relativePath) {
  if (process.platform !== "win32") {
    return false;
  }
  const base = path.basename(relativePath);
  return base.includes("매달실행") || base === "windows-run.cmd";
}

function replaceFile(destination, data, mode) {
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const temporary = `${destination}.update-tmp`;
  fs.writeFileSync(temporary, data);
  if (mode & 0o111) {
    fs.chmodSync(temporary, 0o755);
  }
  // 이름 바꾸기로 한 번에 교체해서, 실행 중인 맥 스크립트도 끝까지 예전 내용으로 돕니다.
  fs.renameSync(temporary, destination);
}

function readOrNull(filePath) {
  try {
    return fs.readFileSync(filePath);
  } catch {
    return null;
  }
}

export async function checkForUpdate({ projectRoot, repo, branch = "main" }) {
  if (!repo) {
    return false;
  }

  const packageRoot = path.dirname(projectRoot);
  const local = readLocalVersion(packageRoot);
  let remote;
  try {
    remote = JSON.parse((await fetchBuffer(`https://raw.githubusercontent.com/${repo}/${branch}/version.json`, 5000)).toString("utf8"));
  } catch {
    console.log("업데이트 확인을 건너뜁니다. (인터넷 연결을 확인해 주세요)");
    return false;
  }

  if (compareVersions(remote.version, local.version) <= 0) {
    return false;
  }

  console.log("");
  console.log(`새 버전이 있습니다: ${local.version} → ${remote.version}`);
  for (const line of remote.notes ?? []) {
    console.log(`  - ${line}`);
  }
  const answer = (await askQuestion("지금 업데이트할까요? 그냥 Enter 면 업데이트, n 이면 건너뜁니다: ")).trim().toLowerCase();
  if (answer === "n" || answer === "no" || answer === "아니요") {
    console.log("이번에는 업데이트하지 않고 진행합니다.");
    return false;
  }

  let entries;
  try {
    entries = parseTarGz(await fetchBuffer(`https://codeload.github.com/${repo}/tar.gz/refs/heads/${branch}`, 120000));
  } catch (error) {
    console.log(`업데이트 파일을 받지 못해 이번에는 건너뜁니다: ${error instanceof Error ? error.message : error}`);
    return false;
  }

  const lockBefore = readOrNull(path.join(projectRoot, "package-lock.json"));
  const skipped = [];
  let changedCount = 0;
  let versionEntry = null;

  for (const entry of entries) {
    const relativePath = entry.path.split("/").slice(1).join("/");
    // .gitignore 같은 저장소 관리용 파일은 내 폴더에 옮기지 않습니다.
    if (!relativePath || path.posix.basename(relativePath).startsWith(".git")) {
      continue;
    }
    if (relativePath === "version.json") {
      versionEntry = entry;
      continue;
    }

    const destination = resolveDestination(relativePath, packageRoot, projectRoot);
    if (!destination) {
      continue;
    }

    const current = readOrNull(destination);
    if (current && current.equals(entry.data)) {
      continue;
    }
    if (isRunningWindowsLauncher(relativePath)) {
      skipped.push(relativePath);
      continue;
    }

    replaceFile(destination, entry.data, entry.mode);
    changedCount += 1;
  }

  const lockAfter = readOrNull(path.join(projectRoot, "package-lock.json"));
  if (lockBefore && lockAfter && !lockBefore.equals(lockAfter) && process.env.npm_execpath) {
    console.log("필요한 구성 요소를 다시 설치합니다...");
    execFileSync(process.execPath, [process.env.npm_execpath, "install"], { cwd: projectRoot, stdio: "inherit" });
  }

  // 버전 기록은 맨 마지막에 바꿔서, 중간에 실패하면 다음 실행 때 다시 시도합니다.
  if (versionEntry) {
    replaceFile(path.join(packageRoot, "version.json"), versionEntry.data, 0);
  }

  console.log(`업데이트 완료: 파일 ${changedCount}개를 새 버전으로 바꿨습니다. (영수증·로그인 정보·기록은 그대로입니다)`);
  if (skipped.length > 0) {
    console.log("지금 실행 중이라 바꾸지 못한 실행 파일이 있습니다. 필요하면 새 zip을 받아 이 파일만 바꿔 주세요:");
    for (const file of skipped) {
      console.log(`  - ${file}`);
    }
  }
  console.log("");
  return true;
}
