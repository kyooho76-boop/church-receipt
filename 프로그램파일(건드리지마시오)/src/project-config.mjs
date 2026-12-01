import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function getProjectRoot(metaUrl) {
  const currentFile = fileURLToPath(metaUrl);
  return path.resolve(path.dirname(currentFile), "..");
}

export function loadJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

export function writeJson(filePath, value) {
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

const LEGACY_PROGRAM_FOLDER_NAMES = ["program-files", "[프로그램실행용파일]"];

// 배포본에서는 프로그램 폴더 바깥쪽(같은 높이)의 영수증 폴더를 씁니다.
// 프로그램 폴더 이름은 사용자가 바꿀 수 있으므로 이름으로 판단하지 않습니다.
export function resolveVisibleReceiptsDir(projectRoot) {
  const packageRoot = path.dirname(projectRoot);
  const koreanReceiptsDir = path.join(packageRoot, "영수증");
  if (fs.existsSync(koreanReceiptsDir)) {
    return koreanReceiptsDir;
  }

  const legacyReceiptsDir = path.join(packageRoot, "receipts");
  const projectFolderName = path.basename(projectRoot).normalize("NFC");
  if (LEGACY_PROGRAM_FOLDER_NAMES.includes(projectFolderName) && fs.existsSync(legacyReceiptsDir)) {
    return legacyReceiptsDir;
  }

  return path.join(projectRoot, "receipts");
}

export function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

export function resolveProjectPath(projectRoot, maybeRelativePath) {
  if (path.isAbsolute(maybeRelativePath)) {
    return maybeRelativePath;
  }
  return path.join(projectRoot, maybeRelativePath);
}

export function loadDefaults(projectRoot) {
  return loadJson(path.join(projectRoot, "config", "defaults.json"));
}

export function buildTargetUrl(target, year) {
  const url = new URL(target.baseUrl);
  url.searchParams.set("teamcode", String(target.teamCode));
  url.searchParams.set("year", String(year));
  url.searchParams.set("gubun", String(target.gubun));
  url.searchParams.set("page", String(target.page));
  return url.toString();
}
