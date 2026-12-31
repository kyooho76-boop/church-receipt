import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const HEIF_BRANDS = new Set(["avif", "avis", "heic", "heif", "heix", "hevc", "hevx", "mif1", "msf1"]);

function readHeader(filePath, size = 64) {
  const fd = fs.openSync(filePath, "r");
  try {
    const buffer = Buffer.alloc(size);
    const bytesRead = fs.readSync(fd, buffer, 0, size, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    fs.closeSync(fd);
  }
}

export function detectActualImageFormat(filePath) {
  const header = readHeader(filePath);

  if (header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) {
    return "jpeg";
  }

  if (header.length >= PNG_SIGNATURE.length && header.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    return "png";
  }

  if (header.length >= 6) {
    const gifSignature = header.subarray(0, 6).toString("ascii");
    if (gifSignature === "GIF87a" || gifSignature === "GIF89a") {
      return "gif";
    }
  }

  if (
    header.length >= 12 &&
    header.subarray(0, 4).toString("ascii") === "RIFF" &&
    header.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }

  if (header.length >= 12 && header.subarray(4, 8).toString("ascii") === "ftyp") {
    const majorBrand = header.subarray(8, 12).toString("ascii");
    if (HEIF_BRANDS.has(majorBrand)) {
      return "heif";
    }
  }

  return null;
}

function buildPreparedFilename(filename) {
  const extension = path.extname(filename);
  const basename = path.basename(filename, extension);
  return `${basename}.jpg`;
}

function inferMimeType(filename) {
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

// Windows 기본 내장 기능(PowerShell + WPF)으로 변환한다. 투명 배경은 흰색으로 채운다.
const WINDOWS_CONVERT_SCRIPT = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName PresentationCore, WindowsBase
$in = [IO.File]::OpenRead($env:RECEIPT_CONVERT_SOURCE)
try {
  $decoder = [Windows.Media.Imaging.BitmapDecoder]::Create($in, 'PreservePixelFormat', 'OnLoad')
  $frame = $decoder.Frames[0]
} finally { $in.Dispose() }
$rect = New-Object Windows.Rect 0, 0, $frame.PixelWidth, $frame.PixelHeight
$visual = New-Object Windows.Media.DrawingVisual
$dc = $visual.RenderOpen()
$dc.DrawRectangle([Windows.Media.Brushes]::White, $null, $rect)
$dc.DrawImage($frame, $rect)
$dc.Close()
$bitmap = New-Object Windows.Media.Imaging.RenderTargetBitmap $frame.PixelWidth, $frame.PixelHeight, 96, 96, ([Windows.Media.PixelFormats]::Pbgra32)
$bitmap.Render($visual)
$encoder = New-Object Windows.Media.Imaging.JpegBitmapEncoder
$encoder.QualityLevel = 92
$encoder.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($bitmap))
$out = [IO.File]::Create($env:RECEIPT_CONVERT_TARGET)
try { $encoder.Save($out) } finally { $out.Dispose() }
`;

function convertWithWindows(sourcePath, targetPath) {
  // 도중에 실패한 파일이 캐시로 남지 않도록 임시 파일에 쓴 뒤 이름을 바꾼다.
  const temporaryPath = `${targetPath}.tmp`;
  try {
    execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-STA",
        "-EncodedCommand",
        Buffer.from(WINDOWS_CONVERT_SCRIPT, "utf16le").toString("base64")
      ],
      {
        stdio: "pipe",
        windowsHide: true,
        env: {
          ...process.env,
          RECEIPT_CONVERT_SOURCE: sourcePath,
          RECEIPT_CONVERT_TARGET: temporaryPath
        }
      }
    );
    fs.renameSync(temporaryPath, targetPath);
  } catch (error) {
    fs.rmSync(temporaryPath, { force: true });
    throw new Error(
      `이미지를 JPG로 자동 변환하지 못했습니다: ${path.basename(sourcePath)}. 이 파일을 직접 JPG로 바꾼 뒤 다시 실행해 주세요.`,
      { cause: error }
    );
  }
}

function convertToJpeg(sourcePath, targetPath) {
  if (process.platform === "win32") {
    convertWithWindows(sourcePath, targetPath);
    return;
  }

  if (process.platform !== "darwin") {
    throw new Error(
      "실제 파일 형식이 JPEG가 아닌 이미지는 Windows와 macOS에서만 자동 변환할 수 있습니다. 먼저 JPG/JPEG 파일로 바꿔 주세요."
    );
  }

  execFileSync("sips", ["-s", "format", "jpeg", sourcePath, "--out", targetPath], {
    stdio: "pipe"
  });
}

export function prepareUploadFile({ absolutePath, filename, cacheDir }) {
  const actualFormat = detectActualImageFormat(absolutePath);

  if (!actualFormat || actualFormat === "jpeg") {
    return {
      actualFormat,
      converted: false,
      filename,
      mimeType: inferMimeType(filename),
      path: absolutePath
    };
  }

  const preparedFilename = buildPreparedFilename(filename);
  const cacheKey = crypto.createHash("sha1").update(absolutePath).digest("hex").slice(0, 12);
  const preparedDir = path.join(cacheDir, cacheKey);
  const preparedPath = path.join(preparedDir, preparedFilename);

  if (!fs.existsSync(preparedPath)) {
    fs.mkdirSync(preparedDir, { recursive: true });
    convertToJpeg(absolutePath, preparedPath);
  }

  return {
    actualFormat,
    converted: true,
    filename: preparedFilename,
    mimeType: "image/jpeg",
    path: preparedPath
  };
}
