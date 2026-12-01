import path from "node:path";

const IMAGE_EXTENSIONS = [".jpeg", ".jpg", ".png", ".gif", ".webp"];
const collator = new Intl.Collator("ko-KR", { numeric: true, sensitivity: "base" });

function normalizeText(value) {
  return typeof value === "string" ? value.normalize("NFC") : value;
}

function parseAmountText(amountText) {
  const normalized = String(amountText ?? "").replaceAll(",", "").trim();
  if (!/^\d+$/.test(normalized)) {
    return null;
  }

  return Number(normalized);
}

// 금액 낱말: 38,000 / 38000 / 38.000 / 38,000원 / ₩38,000
const MONEY_TOKEN = /^₩?(\d{1,3}(?:[.,]\d{3})+|\d+)원?$/u;
// 날짜 낱말: 4.12 / 4.12(주일)
const DATE_TOKEN = /^(\d{1,2})\.(\d{1,2})(?:\(([^)]+)\))?$/u;
// 맨 뒤의 "2" 같은 중복 표시는 금액으로 보지 않습니다.
const MIN_AMOUNT = 100;

export function isImageFilename(filename) {
  return IMAGE_EXTENSIONS.some((extension) => filename.toLowerCase().endsWith(extension));
}

export function stripImageExtensions(filename) {
  let stripped = filename;
  while (IMAGE_EXTENSIONS.some((extension) => stripped.toLowerCase().endsWith(extension))) {
    stripped = stripped.slice(0, stripped.lastIndexOf("."));
  }
  return stripped;
}

export function inferMimeType(filename) {
  const extension = path.extname(filename).toLowerCase();
  if (extension === ".png") {
    return "image/png";
  }
  if (extension === ".gif") {
    return "image/gif";
  }
  if (extension === ".webp") {
    return "image/webp";
  }
  return "image/jpeg";
}

export function extractAmountFromFilename(filename) {
  return parseReceiptFilename(filename).amount;
}

// 적요에는 사진 이름에 적힌 내용을 그대로 씁니다. 괄호 안의 사용 인원·"외 N명"도 지우지 않습니다.
function cleanRestNote(rest) {
  return normalizeText(rest).replace(/jpeg$/iu, "").replace(/\s+/gu, " ").trim();
}

const WEEKDAY_LABELS = ["주일", "월", "화", "수", "목", "금", "토"];

function inferWeekday(month, day, context) {
  if (!Number.isInteger(context?.year)) {
    return null;
  }

  // 1월 폴더에 12월 영수증이 섞여 있으면 전년도로 봅니다.
  const year = Number.isInteger(context.month) && month - context.month > 6 ? context.year - 1 : context.year;
  const date = new Date(year, month - 1, day);
  if (date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null;
  }

  return WEEKDAY_LABELS[date.getDay()];
}

// 진장님들이 흔히 쓰는 변형("4월 12일", "04.12", "4.12 (일)", "4.12(주일)38,000", "38000원", "38.000")을
// 표준 형식 "4.12(주일) 38000 적요" 로 맞춥니다.
function normalizeLooseBasename(basename) {
  return basename
    .replace(/（/gu, "(")
    .replace(/）/gu, ")")
    .replace(/^(\d{1,2})\s*월\s*(\d{1,2})\s*일\s*/u, "$1.$2 ")
    .replace(/^0*(\d{1,2})\.0*(\d{1,2})/u, "$1.$2")
    .replace(/^(\d{1,2}\.\d{1,2})\s+\(/u, "$1(")
    .replace(/^(\d{1,2}\.\d{1,2}\([^)]+\))\s*/u, "$1 ")
    .replace(/^(\d{1,2}\.\d{1,2}(?:\([^)]+\))?)\s+₩\s*/u, "$1 ")
    // 원화는 소수점이 없으므로 "38.000" 처럼 세 자리씩 끊은 마침표는 쉼표로 봅니다.
    .replace(/^(\d{1,2}\.\d{1,2}(?:\([^)]+\))?\s+)(\d{1,3}(?:\.\d{3})+)(?=원|\s)/u, (match, prefix, amount) => `${prefix}${amount.replaceAll(".", ",")}`)
    .replace(/^(\d{1,2}\.\d{1,2}(?:\([^)]+\))?\s+[\d,]+)원(?=\s)/u, "$1")
    .trim();
}

function compareSortKeys(left, right) {
  if (left.kind !== right.kind) {
    return left.kind - right.kind;
  }

  if (left.month !== right.month) {
    return left.month - right.month;
  }

  if (left.day !== right.day) {
    return left.day - right.day;
  }

  return collator.compare(left.filename, right.filename);
}

export function parseReceiptFilename(filename, context = {}) {
  const basename = normalizeLooseBasename(normalizeText(stripImageExtensions(filename)));

  const dayMatch = basename.match(/^(\d{1,2})\.(\d{1,2})(?:\(([^)]+)\))?\s+([\d,]+)\s+(.+)$/u);
  if (dayMatch) {
    const [, monthText, dayText, writtenWeekday, amountText, restText] = dayMatch;
    const weekdayText = writtenWeekday ?? inferWeekday(Number(monthText), Number(dayText), context);
    const dateText = weekdayText ? `${monthText}.${dayText}(${weekdayText})` : `${monthText}.${dayText}`;
    return {
      filename,
      amount: parseAmountText(amountText),
      note: normalizeText(`${dateText} ${cleanRestNote(restText)}`.trim()),
      mimeType: inferMimeType(filename),
      sortKey: {
        kind: 1,
        month: Number(monthText),
        day: Number(dayText),
        filename
      }
    };
  }

  const monthSummaryMatch = basename.match(/^(\d{1,2})월\s+(.+?)\s+(\d[\d,]*)(\s+\([^)]*\))?$/u);
  if (monthSummaryMatch) {
    const [, monthText, labelText, amountText, peopleText = ""] = monthSummaryMatch;
    return {
      filename,
      amount: parseAmountText(amountText),
      note: normalizeText(`${monthText}월 ${labelText}${peopleText}`.trim()),
      mimeType: inferMimeType(filename),
      sortKey: {
        kind: 2,
        month: Number(monthText),
        day: 99,
        filename
      }
    };
  }

  return parseFlexibleBasename(filename, basename, context);
}

// 표준 형식이 아닌 이름은 낱말 단위로 날짜·금액·적요를 찾습니다.
// 금액으로 보이는 낱말이 정확히 하나, 남은 낱말에 한글 적요가 있어야 알아본 것으로 봅니다.
function parseFlexibleBasename(filename, basename, context) {
  const tokens = basename.replace(/(\d{1,2})\s*월\s*(\d{1,2})\s*일/u, "$1.$2").split(/\s+/u).filter(Boolean);
  let date = null;
  const amountIndexes = [];

  tokens.forEach((token, index) => {
    const dateMatch = token.match(DATE_TOKEN);
    if (!date && dateMatch && Number(dateMatch[1]) >= 1 && Number(dateMatch[1]) <= 12 && Number(dateMatch[2]) >= 1 && Number(dateMatch[2]) <= 31) {
      date = { index, month: Number(dateMatch[1]), day: Number(dateMatch[2]), weekday: dateMatch[3] ?? null };
      return;
    }

    const moneyMatch = token.match(MONEY_TOKEN);
    if (moneyMatch && parseAmountText(moneyMatch[1].replaceAll(".", ",")) >= MIN_AMOUNT) {
      amountIndexes.push(index);
    }
  });

  const amountIndex = amountIndexes.length === 1 ? amountIndexes[0] : null;
  const amount = amountIndex === null ? null : parseAmountText(tokens[amountIndex].match(MONEY_TOKEN)[1].replaceAll(".", ","));
  const restText = tokens.filter((_, index) => index !== amountIndex && index !== date?.index).join(" ");
  const recognized = amount !== null && /[가-힣]/u.test(restText);

  if (date) {
    const weekdayText = date.weekday ?? inferWeekday(date.month, date.day, context);
    const dateText = weekdayText ? `${date.month}.${date.day}(${weekdayText})` : `${date.month}.${date.day}`;
    return {
      filename,
      amount,
      note: normalizeText(`${dateText} ${cleanRestNote(restText)}`.trim()),
      mimeType: inferMimeType(filename),
      recognized,
      sortKey: { kind: 1, month: date.month, day: date.day, filename }
    };
  }

  return {
    filename,
    amount,
    note: normalizeText(restText),
    mimeType: inferMimeType(filename),
    recognized,
    sortKey: { kind: 3, month: 99, day: 99, filename }
  };
}

// 금액이나 적요를 알아볼 수 없는 이름(IMG_1234.jpg 등)은 엉뚱한 값이 들어갈 수 있어 받지 않습니다.
export function isRecognizedReceiptFilename(filename, context = {}) {
  const parsed = parseReceiptFilename(filename, context);
  if (!Number.isFinite(parsed.amount) || parsed.amount <= 0) {
    return false;
  }

  return parsed.recognized ?? true;
}

export function buildDefaultManifestEntries(files, relativeDir, context = {}) {
  return files
    .filter(isImageFilename)
    .map((filename) => {
      const parsed = parseReceiptFilename(filename, context);
      return {
        filename,
        relativePath: path.posix.join(relativeDir.replaceAll(path.sep, "/"), filename),
        amount: parsed.amount,
        note: parsed.note,
        mimeType: parsed.mimeType,
        sortKey: parsed.sortKey
      };
    })
    .sort((left, right) => compareSortKeys(left.sortKey, right.sortKey))
    .map(({ sortKey, ...entry }) => entry);
}

export function inferYearMonthFromDir(monthDirName) {
  const normalizedDirName = normalizeText(monthDirName);
  const yearMatch = normalizedDirName.match(/(\d{2,4})년/u);
  const monthMatch = normalizedDirName.match(/(\d{1,2})월/u);

  if (!yearMatch || !monthMatch) {
    return null;
  }

  const rawYear = Number(yearMatch[1]);
  const year = rawYear < 100 ? 2000 + rawYear : rawYear;
  return {
    year,
    month: Number(monthMatch[1])
  };
}
