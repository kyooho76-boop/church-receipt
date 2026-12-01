import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

export function loadPlaywright(projectRoot) {
  const require = createRequire(import.meta.url);
  const candidate = path.join(projectRoot, "node_modules", "playwright");

  if (fs.existsSync(path.join(candidate, "package.json"))) {
    return require(candidate);
  }

  throw new Error(
    [
      "로컬 Playwright를 찾지 못했습니다.",
      `- 확인한 경로: ${candidate}`,
      "",
      "해결 방법:",
      "1. 이 프로젝트 루트에서 `npm install` 실행",
      "2. 필요하면 `npx playwright install` 실행"
    ].join("\n")
  );
}
