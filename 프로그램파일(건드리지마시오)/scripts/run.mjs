#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import {
  getProjectRoot,
  loadDefaults,
  loadJson,
  writeJson,
  ensureDirectory,
  resolveProjectPath,
  buildTargetUrl
} from "../src/project-config.mjs";
import { launchPersistentAutomationContext, launchTemporaryAutomationBrowser } from "../src/browser-launcher.mjs";
import { LocalFileServer } from "../src/file-server.mjs";
import { loadPlaywright } from "../src/playwright-loader.mjs";
import { promptEnter } from "../src/prompt.mjs";
import { extractAmountFromFilename } from "../src/receipt-utils.mjs";
import { createStateSkeleton, loadState, markStateUpdated } from "../src/state.mjs";
import { prepareUploadFile } from "../src/upload-normalizer.mjs";

const { values } = parseArgs({
  options: {
    manifest: { type: "string" },
    resume: { type: "boolean" },
    state: { type: "string" },
    "seed-state": { type: "string" },
    "start-index": { type: "string" },
    "profile-dir": { type: "string" },
    year: { type: "string" },
    "dry-run": { type: "boolean" },
    "ignore-row-count-mismatch": { type: "boolean" },
    "resume-by-row-count": { type: "boolean" },
    "close-browser": { type: "boolean" }
  }
});

function findLatestGeneratedManifestPath(rootDir) {
  const manifestsDir = path.join(rootDir, "manifests");
  if (!fs.existsSync(manifestsDir)) {
    return null;
  }

  const candidates = fs
    .readdirSync(manifestsDir)
    .filter((filename) => filename.endsWith(".generated.json"))
    .map((filename) => {
      const fullPath = path.join(manifestsDir, filename);
      return {
        fullPath,
        modifiedAt: fs.statSync(fullPath).mtimeMs
      };
    })
    .sort((left, right) => right.modifiedAt - left.modifiedAt);

  return candidates[0]?.fullPath ?? null;
}

const projectRoot = getProjectRoot(import.meta.url);
const defaults = loadDefaults(projectRoot);
const manifestPath = values.manifest
  ? resolveProjectPath(projectRoot, values.manifest)
  : findLatestGeneratedManifestPath(projectRoot);

if (!manifestPath) {
  console.error("기본 매니페스트를 찾지 못했습니다. 먼저 `npm run build:manifest -- --month-dir \"receipts/26년 4월\"` 처럼 매니페스트를 생성하거나 `--manifest` 를 직접 넘겨주세요.");
  process.exit(1);
}

function repairManifestAmounts(sourceManifest, sourceManifestPath) {
  let changed = false;

  const repairedEntries = sourceManifest.entries.map((entry) => {
    const parsedAmount = extractAmountFromFilename(entry.filename);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || entry.amount === parsedAmount) {
      return entry;
    }

    changed = true;
    console.log(`파일명 기준 금액 자동 보정: ${entry.filename} | ${entry.amount} -> ${parsedAmount}`);
    return {
      ...entry,
      amount: parsedAmount
    };
  });

  if (!changed) {
    return sourceManifest;
  }

  const repairedManifest = {
    ...sourceManifest,
    entries: repairedEntries,
    updatedAt: new Date().toISOString()
  };
  writeJson(sourceManifestPath, repairedManifest);
  return repairedManifest;
}

const manifest = repairManifestAmounts(loadJson(manifestPath), manifestPath);
const statePath = resolveProjectPath(projectRoot, values.state ?? path.join("state", `${manifest.name}.live.json`));
const seedStatePath = values["seed-state"]
  ? resolveProjectPath(projectRoot, values["seed-state"])
  : null;
const resumeFromSavedState = Boolean(values.resume);
const profileDir = resolveProjectPath(projectRoot, values["profile-dir"] ?? defaults.profileDir);
const year = Number(values.year ?? manifest.year);
const ignoreRowCountMismatch = Boolean(values["ignore-row-count-mismatch"]);
const manualStartIndex = values["start-index"] ? Number(values["start-index"]) - 1 : null;
const closeBrowserWhenDone = Boolean(values["close-browser"]);

if (!Array.isArray(manifest.entries) || manifest.entries.length === 0) {
  console.error(`매니페스트에 entries 가 없습니다: ${manifestPath}`);
  process.exit(1);
}

const invalidManifestEntries = manifest.entries.filter((entry) => !Number.isFinite(entry.amount) || entry.amount <= 0);
if (invalidManifestEntries.length > 0) {
  console.error("매니페스트에 금액이 비어 있거나 0원인 항목이 있어 실행을 중단합니다.");
  for (const entry of invalidManifestEntries.slice(0, 10)) {
    console.error(`- ${entry.filename} | parsed amount=${entry.amount} | note=${entry.note}`);
  }
  process.exit(1);
}

if (manualStartIndex !== null && (!Number.isInteger(manualStartIndex) || manualStartIndex < 0)) {
  console.error("--start-index 는 1 이상의 정수여야 합니다.");
  process.exit(1);
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function resolveStartIndex(resumeState, seedState) {
  if (manualStartIndex !== null) {
    return manualStartIndex;
  }
  if (resumeState?.nextIndex !== undefined) {
    return resumeState.nextIndex;
  }
  if (seedState?.nextIndex !== undefined) {
    return seedState.nextIndex;
  }
  return 0;
}

function loadOrCreateState(startIndex, resumeState, seedState) {
  if (resumeState) {
    return resumeState;
  }
  if (seedStatePath) {
    if (seedState) {
      const cloned = cloneJson(seedState);
      cloned.createdAt = cloned.createdAt ?? new Date().toISOString();
      cloned.updatedAt = new Date().toISOString();
      return cloned;
    }
  }

  return createStateSkeleton({
    manifestName: manifest.name,
    source: "local-script",
    nextIndex: startIndex,
    notes: [
      "이 상태 파일은 로컬 실행 시 자동으로 생성되었습니다.",
      "처음부터 다시 하려면 --start-index 1 을 사용하세요."
    ]
  });
}

function saveState(state) {
  ensureDirectory(path.dirname(statePath));
  writeJson(statePath, state);
}

function formatEntry(entry, index) {
  return `[${index + 1}/${manifest.entries.length}] ${entry.filename} | ${entry.note} | ${entry.amount}`;
}

function buildAbsoluteEntryPath(entry) {
  return resolveProjectPath(projectRoot, entry.relativePath);
}

function normalizeDigits(value) {
  return String(value ?? "").replace(/[^\d]/g, "");
}

function normalizeNote(value) {
  return typeof value === "string" ? value.normalize("NFC") : value;
}

function attachDialogAutoAccept(page) {
  if (!page || page.__codexDialogHandlerAttached) {
    return;
  }

  page.__codexDialogHandlerAttached = true;
  page.on("dialog", async (dialog) => {
    page.__lastDialogMessage = dialog.message();
    console.log(`대화상자 자동 확인: ${dialog.type()} | ${dialog.message()}`);
    try {
      await dialog.accept();
    } catch {
      // 이미 닫힌 대화상자는 무시합니다.
    }
  });
}

function attachDialogAutoAcceptToContext(context) {
  if (!context || context.__codexDialogHandlerAttached) {
    return;
  }

  context.__codexDialogHandlerAttached = true;

  // 현재 열려 있는 모든 페이지에 부착합니다.
  for (const page of context.pages()) {
    attachDialogAutoAccept(page);
  }

  // 실행 중 새로 열리는 팝업/탭에도 자동으로 부착합니다.
  context.on("page", (page) => {
    attachDialogAutoAccept(page);
  });
}

async function getRowCount(page) {
  return page.locator(defaults.selectors.rowDeleteButtons).count();
}

async function readRowAmount(page, rowIndex) {
  const rowDeleteButton = page.locator(defaults.selectors.rowDeleteButtons).nth(rowIndex);
  const row = rowDeleteButton.locator("xpath=ancestor::tr[1]");
  const amountCell = row.locator(".clsMoney");

  await amountCell.waitFor({ state: "visible", timeout: 5000 });
  const amountText = (await amountCell.innerText()).trim();
  return {
    text: amountText,
    digits: normalizeDigits(amountText)
  };
}

async function readGrandTotalAmount(page) {
  const totalRow = page.locator("tr").filter({ hasText: "총액" }).last();
  const amountCell = totalRow.locator(".clsMoney").last();

  if ((await amountCell.count()) === 0) {
    return {
      text: "0",
      digits: "0",
      value: 0
    };
  }

  const amountText = ((await amountCell.textContent()) ?? "").trim();
  const digits = normalizeDigits(amountText);
  return {
    text: amountText,
    digits,
    value: Number(digits || "0")
  };
}

async function verifyLatestRowAmount(page, entry, rowCountAfter) {
  const expectedDigits = normalizeDigits(entry.amount);
  const latestRowAmount = await readRowAmount(page, rowCountAfter - 1);

  if (!expectedDigits) {
    throw new Error(`제목에서 금액을 읽지 못했습니다: ${entry.filename}`);
  }

  if (latestRowAmount.digits !== expectedDigits) {
    throw new Error(
      `웹에 올라간 금액이 제목 금액과 다릅니다: expected=${expectedDigits}, actual=${latestRowAmount.text}, file=${entry.filename}`
    );
  }

  return latestRowAmount;
}

// 이어하기 전에 웹에 있는 행이 저장된 진행상태와 정확히 맞는지 확인합니다.
// 멈춘 순간의 항목이 실제로는 등록됐을 수 있어, 한 행 더 많은 경우까지 인정합니다.
async function reconcileResume(page, state) {
  const savedIndex = state.nextIndex;
  const rowCount = await getRowCount(page);

  if (rowCount !== savedIndex && rowCount !== savedIndex + 1) {
    throw new Error(
      `이어서 할 수 없습니다. 웹의 행 개수(${rowCount})가 저장된 진행상태(${savedIndex}건)와 다릅니다. 중복 방지를 위해 아무것도 입력하지 않았습니다. 웹 화면을 확인한 뒤, 처음부터 하려면 다시 실행해서 n 을 눌러 주세요.`
    );
  }

  for (let index = 0; index < rowCount; index += 1) {
    const entry = manifest.entries[index];
    const amount = await readRowAmount(page, index);
    if (!entry || amount.digits !== normalizeDigits(entry.amount)) {
      throw new Error(
        `이어서 할 수 없습니다. 웹의 ${index + 1}번째 행 금액(${amount.text})이 영수증(${entry?.filename ?? "없음"})과 다릅니다. 중복 방지를 위해 아무것도 입력하지 않았습니다. 웹 화면을 확인한 뒤, 처음부터 하려면 다시 실행해서 n 을 눌러 주세요.`
      );
    }
  }

  if (rowCount === savedIndex + 1) {
    const entry = manifest.entries[savedIndex];
    console.log(`멈췄던 항목은 이미 등록되어 있어 건너뜁니다: ${entry.filename}`);
    state.completed.push({
      index: rowCount,
      filename: entry.filename,
      note: entry.note,
      amount: entry.amount,
      rowCountAfter: rowCount,
      completedAt: new Date().toISOString()
    });
    state.nextIndex = rowCount;
  }

  console.log(`이미 등록된 ${rowCount}건의 금액을 확인했습니다. ${rowCount + 1}번째부터 이어서 합니다.`);
}

function isTargetPage(page) {
  return page.url().includes("TeamOutSlip_SIGN_B.aspx");
}

async function getBestPage(context, preferredPage) {
  const livePages = context.pages().filter((candidate) => !candidate.isClosed());
  const targetPage = [...livePages].reverse().find((candidate) => isTargetPage(candidate));
  if (targetPage) {
    return targetPage;
  }

  if (preferredPage && !preferredPage.isClosed()) {
    return preferredPage;
  }

  const latestPage = livePages.at(-1);
  if (latestPage) {
    return latestPage;
  }

  return context.newPage();
}

async function gotoWithRecovery(context, preferredPage, url) {
  let page = await getBestPage(context, preferredPage);

  try {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    return page;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const wasClosed = message.includes("Target page, context or browser has been closed");

    if (!wasClosed) {
      throw error;
    }

    page = await context.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded" });
    return page;
  }
}

async function ensureReadyPage(context, initialPage, targetUrl) {
  let page = await gotoWithRecovery(context, initialPage, targetUrl);

  try {
    await page.locator(defaults.selectors.amountInput).waitFor({ timeout: 8000 });
    return page;
  } catch {
    console.log("로그인 또는 수동 페이지 진입이 필요합니다.");
    console.log(`대상 URL: ${targetUrl}`);
  }

  if (defaults.target.loginUrl) {
    page = await gotoWithRecovery(context, page, defaults.target.loginUrl);
    console.log(`로그인 URL을 자동화용 창에 열었습니다: ${defaults.target.loginUrl}`);
  }

  await promptEnter("방금 제가 띄운 자동화용 크롬 창에서 로그인한 뒤, 기장 페이지까지 들어가 주세요. 로그인 후 새 창이 열리면 그 창을 그대로 두시면 됩니다.");
  page = await getBestPage(context, page);

  if (!isTargetPage(page)) {
    page = await gotoWithRecovery(context, page, targetUrl);
    page = await getBestPage(context, page);
  }

  await page.locator(defaults.selectors.amountInput).waitFor({ timeout: 10000 });
  return page;
}

async function readSelectedBudget(page) {
  const budgetSelect = page.locator(defaults.selectors.budgetSelect);
  await budgetSelect.waitFor({ timeout: 10000 });
  const value = await budgetSelect.inputValue();
  const label = value
    ? ((await budgetSelect.locator("option:checked").textContent()) ?? "").trim()
    : "";
  return { value, label };
}

// 예산과목은 사용자가 화면에서 직접 고른 값을 읽어서 매 항목마다 그대로 다시 지정합니다.
async function resolveUserBudget(context, page) {
  for (;;) {
    page = await getBestPage(context, page);
    const budget = await readSelectedBudget(page);
    if (budget.value) {
      console.log(`선택된 예산과목: ${budget.label || budget.value}`);
      return { page, budget };
    }

    await promptEnter("기장 화면에서 예산과목이 아직 선택되지 않았습니다. 예산과목을 먼저 고른 뒤 Enter 를 눌러주세요.");
  }
}

async function setBudgetAndNote(page, entry, budget) {
  const budgetSelect = page.locator(defaults.selectors.budgetSelect);

  // 예산과목을 고르면 디모데가 페이지를 새로 불러옵니다(postback).
  // 이미 골라져 있으면 다시 고르지 않고, 다시 골라야 할 때는 새로고침이 끝날 때까지 기다린 뒤 입력합니다.
  if ((await budgetSelect.inputValue()) !== budget.value) {
    await Promise.all([
      page.waitForNavigation({ waitUntil: "load", timeout: 15000 }).catch(() => {}),
      budgetSelect.selectOption(budget.value)
    ]);
    await page.locator(defaults.selectors.amountInput).waitFor({ timeout: 10000 });
  }

  await page.locator(defaults.selectors.noteInput).fill(normalizeNote(entry.note));
}

async function typeAmount(page, entry) {
  const amountInput = page.locator(defaults.selectors.amountInput);
  const numericAmount = Number(entry.amount);
  const digits = String(entry.amount).replace(/[^\d]/g, "");

  if (!Number.isFinite(numericAmount) || numericAmount <= 0 || !digits) {
    throw new Error(`유효한 금액이 아닙니다: ${entry.amount}`);
  }

  await amountInput.waitFor({ state: "visible", timeout: 5000 });
  await amountInput.scrollIntoViewIfNeeded();

  await page.evaluate(
    ({ selector, digitsValue }) => {
      const input = document.querySelector(selector);
      if (!(input instanceof HTMLInputElement)) {
        throw new Error("금액 input 을 찾지 못했습니다.");
      }

      const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      input.focus();
      input.select();
      valueSetter?.call(input, "");
      input.setAttribute("value", "");

      if (typeof window.$ === "function") {
        window.$(input).val("");
      }

      valueSetter?.call(input, digitsValue);
      input.setAttribute("value", digitsValue);

      if (typeof window.$ === "function") {
        window.$(input).val(digitsValue).trigger("input").trigger("keyup").trigger("change");
      }

      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: digitsValue.at(-1) ?? "0" }));

      if (typeof window.setCommaHis === "function") {
        try {
          window.setCommaHis(input);
        } catch {
          // 포맷 함수가 실패해도 raw 값은 유지합니다.
        }
      }

      input.dispatchEvent(new Event("change", { bubbles: true }));
      input.blur();
    },
    {
      selector: defaults.selectors.amountInput,
      digitsValue: digits
    }
  );

  let currentValue = await amountInput.inputValue();
  if (!currentValue.trim()) {
    await amountInput.fill(digits);
    await page.evaluate(
      ({ selector }) => {
        const input = document.querySelector(selector);
        if (!(input instanceof HTMLInputElement)) {
          return;
        }

        if (typeof window.$ === "function") {
          window.$(input).trigger("input").trigger("keyup").trigger("change");
        }

        if (typeof window.setCommaHis === "function") {
          try {
            window.setCommaHis(input);
          } catch {
            // noop
          }
        }

        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      },
      { selector: defaults.selectors.amountInput }
    );
    currentValue = await amountInput.inputValue();
  }

  if (!currentValue.trim()) {
    throw new Error(`금액 필드에 값이 들어가지 않았습니다: ${entry.amount}`);
  }

  if (currentValue.replace(/[^\d]/g, "") !== digits) {
    throw new Error(`금액 필드 값이 기대와 다릅니다: expected=${digits}, actual=${currentValue}`);
  }
}

function toPosixPath(value) {
  return value.split(path.sep).join("/");
}

function getPreparedUpload(entry, uploadCache) {
  const absolutePath = buildAbsoluteEntryPath(entry);
  const cached = uploadCache.get(absolutePath);
  if (cached) {
    return cached;
  }

  const prepared = prepareUploadFile({
    absolutePath,
    filename: entry.filename,
    cacheDir: uploadCache.dir
  });

  if (prepared.converted) {
    console.log(
      `실제 ${prepared.actualFormat?.toUpperCase() ?? "UNKNOWN"} 형식이라 JPEG로 변환 후 업로드합니다: ${entry.filename}`
    );
  }

  uploadCache.set(absolutePath, prepared);
  return prepared;
}

async function uploadWithFallback(page, entry, fileServerRef) {
  const preparedUpload = getPreparedUpload(entry, uploadCache);
  const fileInput = page.locator(defaults.selectors.fileInput);

  try {
    await fileInput.setInputFiles(preparedUpload.path);
    return;
  } catch (error) {
    if (!fileServerRef.current) {
      fileServerRef.current = new LocalFileServer(fileServerRoot, defaults.uploadFallbackPort);
      await fileServerRef.current.start();
    }

    const relativeUploadPath = toPosixPath(path.relative(fileServerRoot, preparedUpload.path));
    const fallbackUrl = fileServerRef.current.urlFor(relativeUploadPath);
    await page.evaluate(
      async ({ fileInputSelector, downloadUrl, filename, mimeType }) => {
        const response = await fetch(downloadUrl);
        if (!response.ok) {
          throw new Error(`파일 fetch 실패: ${response.status}`);
        }

        const blob = await response.blob();
        const file = new File([blob], filename, { type: mimeType });
        const transfer = new DataTransfer();
        transfer.items.add(file);

        const input = document.querySelector(fileInputSelector);
        if (!input) {
          throw new Error("파일 input 을 찾지 못했습니다.");
        }

        input.files = transfer.files;
        return input.files.length;
      },
      {
        fileInputSelector: defaults.selectors.fileInput,
        downloadUrl: fallbackUrl,
        filename: preparedUpload.filename,
        mimeType: preparedUpload.mimeType
      }
    );
  }
}

const SLOW_SUBMIT_WAIT_MS = 120000;

async function submitEntry(page) {
  page.__lastDialogMessage = null;
  try {
    await page.locator(defaults.selectors.submitButton).click();
  } catch (error) {
    if (error?.name !== "TimeoutError") {
      throw error;
    }
    // 이미 눌렸을 수 있으므로 절대 다시 누르지 않고, 행이 늘어나는지만 더 기다립니다.
    console.log("사이트 응답이 늦어 등록 결과를 최대 2분 더 기다립니다...");
    return SLOW_SUBMIT_WAIT_MS;
  }
  await page.waitForTimeout(defaults.postSubmitWaitMs);
  return defaults.rowCountTimeoutMs;
}

// 사이트가 멈춰 있으면 행 개수 조회도 끝나지 않으므로 제한 시간을 둡니다.
async function getRowCountOrNull(page, timeoutMs) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  try {
    return await Promise.race([getRowCount(page).catch(() => null), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function waitForRowCountIncrease(page, beforeCount, timeoutMs) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    const currentCount = await getRowCountOrNull(page, 5000);
    if (currentCount === beforeCount + 1) {
      return currentCount;
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }

  // 사이트가 저장을 거절하면 보통 알림창으로 이유를 알려주므로 같이 남깁니다.
  const lastDialog = page.__lastDialogMessage ? ` | 사이트 알림: ${page.__lastDialogMessage}` : "";
  throw new Error(`행 개수가 증가하지 않았습니다. before=${beforeCount}${lastDialog}`);
}

async function captureFailureArtifacts(page, entry, state) {
  const logsDir = resolveProjectPath(projectRoot, "logs");
  ensureDirectory(logsDir);

  const timestamp = new Date().toISOString().replaceAll(":", "-");
  const slug = `${String(state.nextIndex + 1).padStart(2, "0")}`;
  const screenshotPath = path.join(logsDir, `${timestamp}-${slug}.png`);
  const htmlPath = path.join(logsDir, `${timestamp}-${slug}.html`);

  // 전체 화면 캡처가 안 되면 보이는 부분만이라도 남기고, HTML은 따로 저장합니다.
  let savedScreenshot = null;
  let savedHtml = null;
  try {
    await page.screenshot({ path: screenshotPath, fullPage: true, timeout: 10000 });
    savedScreenshot = screenshotPath;
  } catch {
    try {
      await page.screenshot({ path: screenshotPath, timeout: 10000 });
      savedScreenshot = screenshotPath;
    } catch {
      // 캡처할 수 없는 상태면 건너뜁니다.
    }
  }
  try {
    fs.writeFileSync(htmlPath, await page.content(), "utf8");
    savedHtml = htmlPath;
  } catch {
    // 페이지가 닫혔으면 건너뜁니다.
  }

  return { screenshotPath: savedScreenshot, htmlPath: savedHtml };
}

function printDryRun(entries, startIndex) {
  const remaining = entries.slice(startIndex);
  console.log(`매니페스트: ${manifest.name}`);
  console.log(`시작 인덱스: ${startIndex + 1}`);
  console.log(`남은 항목 수: ${remaining.length}`);
  for (const [offset, entry] of remaining.entries()) {
    console.log(formatEntry(entry, startIndex + offset));
  }
}

const resumeState = resumeFromSavedState ? loadState(statePath) : null;
const seedState = seedStatePath ? loadState(seedStatePath) : null;
let startIndex = resolveStartIndex(resumeState, seedState);

if (!resumeFromSavedState && fs.existsSync(statePath)) {
  fs.unlinkSync(statePath);
}

if (values["dry-run"]) {
  printDryRun(manifest.entries, startIndex);
  process.exit(0);
}

const playwright = loadPlaywright(projectRoot);
ensureDirectory(profileDir);
ensureDirectory(path.dirname(statePath));

let runtimeState = loadOrCreateState(startIndex, resumeState, seedState);
if (manualStartIndex !== null) {
  runtimeState.nextIndex = manualStartIndex;
  runtimeState.notes = [...(runtimeState.notes ?? []), `start-index override: ${manualStartIndex + 1}`];
  runtimeState = markStateUpdated(runtimeState);
} else if (!resumeFromSavedState) {
  runtimeState.nextIndex = startIndex;
  runtimeState.notes = [...(runtimeState.notes ?? []), "기본 동작: 이전 진행상태를 무시하고 처음부터 시작"];
  runtimeState = markStateUpdated(runtimeState);
}

const targetUrl = buildTargetUrl(defaults.target, year);
const fileServerRoot = path.resolve(projectRoot, "..");
const fileServerRef = { current: null };
const uploadCache = new Map();
uploadCache.dir = path.join(projectRoot, "state", ".prepared-uploads");

async function launchAutomationContext() {
  try {
    const persistentContext = await launchPersistentAutomationContext(playwright, profileDir);

    return {
      browser: null,
      context: persistentContext
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const isProfileLock = message.includes("ProcessSingleton") || message.includes("profile directory");

    if (!isProfileLock) {
      throw error;
    }

    console.log("기존 자동화 프로필이 사용 중이라 이번 실행용 임시 브라우저로 전환합니다.");

    const browser = await launchTemporaryAutomationBrowser(playwright);
    const freshContext = await browser.newContext({ viewport: null });

    return {
      browser,
      context: freshContext
    };
  }
}

const { browser, context } = await launchAutomationContext();
attachDialogAutoAcceptToContext(context);

let fatalError = null;
let completionMessage = null;
let activePage = null;
const runSummary = {
  startedRowCount: 0,
  finishedRowCount: 0,
  startedGrandTotal: 0,
  finishedGrandTotal: 0,
  uploadedCount: 0,
  verifiedAmountCount: 0,
  expectedAmountTotal: 0,
  webAmountTotal: 0
};

try {
  let page = context.pages()[0] ?? (await context.newPage());
  page = await ensureReadyPage(context, page, targetUrl);
  const userBudget = await resolveUserBudget(context, page);
  page = userBudget.page;
  activePage = page;

  if (values["resume-by-row-count"]) {
    startIndex = await getRowCount(page);
    runtimeState.nextIndex = startIndex;
    runtimeState.notes = [...(runtimeState.notes ?? []), `resume-by-row-count: ${startIndex}`];
    runtimeState = markStateUpdated(runtimeState);
  } else {
    if (resumeState && manualStartIndex === null) {
      await reconcileResume(page, runtimeState);
      runtimeState = markStateUpdated(runtimeState);
    }
    startIndex = runtimeState.nextIndex ?? startIndex;
  }

  const currentRowCount = await getRowCount(page);
  runSummary.startedRowCount = currentRowCount;
  runSummary.startedGrandTotal = (await readGrandTotalAmount(page)).value;
  if (currentRowCount !== startIndex && !ignoreRowCountMismatch) {
    throw new Error(
      [
        "현재 페이지의 행 개수와 시작 인덱스가 맞지 않습니다.",
        `- 현재 행 개수: ${currentRowCount}`,
        `- 시작 인덱스: ${startIndex}`,
        "",
        "처음부터 다시 하려면 --start-index 1",
        "억지로 진행하려면 --ignore-row-count-mismatch"
      ].join("\n")
    );
  }

  saveState(runtimeState);

  for (let index = startIndex; index < manifest.entries.length; index += 1) {
    const entry = manifest.entries[index];
    const beforeCount = await getRowCount(page);

    if (beforeCount !== index && !ignoreRowCountMismatch) {
      throw new Error(
        [
          "중간 실행 중 행 개수와 기대 인덱스가 어긋났습니다.",
          `- beforeCount: ${beforeCount}`,
          `- expectedIndex: ${index + 1}`,
          `- entry: ${entry.filename}`
        ].join("\n")
      );
    }

    console.log(formatEntry(entry, index));

    try {
      await setBudgetAndNote(page, entry, userBudget.budget);
      await uploadWithFallback(page, entry, fileServerRef);
      await typeAmount(page, entry);
      const waitMs = await submitEntry(page);
      const afterCount = await waitForRowCountIncrease(page, beforeCount, waitMs);
      const latestRowAmount = await verifyLatestRowAmount(page, entry, afterCount);

      runtimeState.nextIndex = index + 1;
      runtimeState.completed.push({
        index: index + 1,
        filename: entry.filename,
        note: entry.note,
        amount: entry.amount,
        webAmountText: latestRowAmount.text,
        rowCountAfter: afterCount,
        completedAt: new Date().toISOString()
      });
      runtimeState = markStateUpdated(runtimeState);
      saveState(runtimeState);
      runSummary.uploadedCount += 1;
      runSummary.verifiedAmountCount += 1;
      runSummary.expectedAmountTotal += Number(entry.amount);
      runSummary.webAmountTotal += Number(latestRowAmount.digits);

      if ((index + 1) % 5 === 0 || index === manifest.entries.length - 1) {
        console.log(`완료: ${index + 1}/${manifest.entries.length}`);
      }
    } catch (error) {
      const artifacts = await captureFailureArtifacts(page, entry, runtimeState);
      runtimeState.failed.push({
        index: index + 1,
        filename: entry.filename,
        note: entry.note,
        amount: entry.amount,
        failedAt: new Date().toISOString(),
        message: error instanceof Error ? error.message : String(error),
        ...artifacts
      });
      runtimeState = markStateUpdated(runtimeState);
      saveState(runtimeState);
      throw error;
    }
  }

  runSummary.finishedRowCount = await getRowCount(page);
  runSummary.finishedGrandTotal = (await readGrandTotalAmount(page)).value;

  const totalIncrease = runSummary.finishedGrandTotal - runSummary.startedGrandTotal;
  if (runSummary.webAmountTotal !== runSummary.expectedAmountTotal) {
    throw new Error(
      `업로드한 행 금액 합계가 제목 금액 합계와 다릅니다: expected=${runSummary.expectedAmountTotal}, actual=${runSummary.webAmountTotal}`
    );
  }

  if (totalIncrease !== runSummary.expectedAmountTotal) {
    throw new Error(
      [
        "페이지 총액 증가분이 이번 실행 예상 합계와 다릅니다.",
        `- 시작 총액: ${runSummary.startedGrandTotal}`,
        `- 종료 총액: ${runSummary.finishedGrandTotal}`,
        `- 총액 증가분: ${totalIncrease}`,
        `- 예상 합계: ${runSummary.expectedAmountTotal}`
      ].join("\n")
    );
  }

  console.log(`모든 항목 완료: ${manifest.entries.length}/${manifest.entries.length}`);
  completionMessage =
    [
      `${runSummary.uploadedCount}개 파일 업로드를 마쳤습니다.`,
      `웹 행 금액 대조 완료: ${runSummary.verifiedAmountCount}/${runSummary.uploadedCount}건 일치.`,
      `업로드 금액 합계: ${runSummary.webAmountTotal.toLocaleString()}원`,
      `페이지 총액: ${runSummary.startedGrandTotal.toLocaleString()}원 -> ${runSummary.finishedGrandTotal.toLocaleString()}원`,
      `행 개수: ${runSummary.startedRowCount} -> ${runSummary.finishedRowCount}`,
      "브라우저에서 내용을 확인한 뒤 `임시저장` 또는 `결재올리기`를 직접 눌러주세요."
    ].join("\n");
} catch (error) {
  fatalError = error;
} finally {
  await fileServerRef.current?.stop().catch(() => {});
  fs.rmSync(uploadCache.dir, { recursive: true, force: true });

  if (!closeBrowserWhenDone) {
    if (completionMessage) {
      attachDialogAutoAccept(activePage);
      console.log(completionMessage);
      await promptEnter("저장을 끝냈으면 Enter 를 눌러 브라우저를 닫습니다.");
    } else if (fatalError) {
      console.log("자동 입력이 중간에 멈췄습니다. 현재 브라우저 상태를 확인해 주세요.");
      if (fatalError instanceof Error) {
        console.log(`원인: ${fatalError.message}`);
      }
      await promptEnter("확인을 마쳤으면 Enter 를 눌러 브라우저를 닫습니다.");
    }
  }

  await context.close().catch(() => {});
  await browser?.close().catch(() => {});
}

if (fatalError) {
  throw fatalError;
}
