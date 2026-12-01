#!/usr/bin/env node

import { parseArgs } from "node:util";

import { getProjectRoot, ensureDirectory, loadDefaults, resolveProjectPath, buildTargetUrl } from "../src/project-config.mjs";
import { launchPersistentAutomationContext } from "../src/browser-launcher.mjs";
import { loadPlaywright } from "../src/playwright-loader.mjs";
import { askQuestion } from "../src/prompt.mjs";

const { values } = parseArgs({
  options: {
    year: { type: "string" },
    "profile-dir": { type: "string" }
  }
});

const projectRoot = getProjectRoot(import.meta.url);
const defaults = loadDefaults(projectRoot);
const playwright = loadPlaywright(projectRoot);
const year = Number(values.year ?? new Date().getFullYear());
const profileDir = resolveProjectPath(projectRoot, values["profile-dir"] ?? defaults.profileDir);
const targetUrl = buildTargetUrl(defaults.target, year);
const loginUrl = defaults.target.loginUrl ?? targetUrl;

ensureDirectory(profileDir);

const context = await launchPersistentAutomationContext(playwright, profileDir);

try {
  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto(loginUrl, { waitUntil: "domcontentloaded" });

  console.log("브라우저를 열었습니다.");
  console.log("1. 로그인하세요.");
  console.log("2. 로그인 후 기장 페이지가 보이게 해주세요.");
  console.log(`3. 로그인 URL: ${loginUrl}`);
  console.log(`4. 기장 URL: ${targetUrl}`);

  await askQuestion("로그인과 페이지 확인이 끝났으면 Enter 를 눌러 저장합니다: ");

  if (!page.url().includes("TeamOutSlip_SIGN_B.aspx")) {
    await page.goto(targetUrl, { waitUntil: "domcontentloaded" });
  }

  console.log(`세션 저장 완료. 현재 URL: ${page.url()}`);
} finally {
  await context.close();
}
