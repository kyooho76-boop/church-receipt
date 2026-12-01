import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";

const MIME_BY_EXTENSION = {
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp"
};

function resolveRequestPath(rootDir, requestUrl) {
  const parsed = new URL(requestUrl, "http://127.0.0.1");
  const decodedPath = decodeURIComponent(parsed.pathname).replace(/^\/+/, "");
  const fullPath = path.resolve(rootDir, decodedPath);
  const safeRoot = path.resolve(rootDir);

  if (fullPath !== safeRoot && !fullPath.startsWith(`${safeRoot}${path.sep}`)) {
    throw new Error("잘못된 파일 경로 요청입니다.");
  }

  return fullPath;
}

export class LocalFileServer {
  constructor(rootDir, port) {
    this.rootDir = rootDir;
    this.port = port;
    this.server = null;
  }

  async start() {
    if (this.server) {
      return;
    }

    this.server = http.createServer(async (request, response) => {
      try {
        const filePath = resolveRequestPath(this.rootDir, request.url ?? "/");
        const contents = await fs.readFile(filePath);
        const contentType = MIME_BY_EXTENSION[path.extname(filePath).toLowerCase()] ?? "application/octet-stream";

        response.writeHead(200, {
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "no-store",
          "Content-Type": contentType
        });
        response.end(contents);
      } catch (error) {
        response.writeHead(404, {
          "Access-Control-Allow-Origin": "*",
          "Content-Type": "text/plain; charset=utf-8"
        });
        response.end(error instanceof Error ? error.message : "File not found");
      }
    });

    await new Promise((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(this.port, "127.0.0.1", () => resolve());
    });
  }

  urlFor(filename) {
    return `http://127.0.0.1:${this.port}/${encodeURIComponent(filename)}`;
  }

  async stop() {
    if (!this.server) {
      return;
    }

    const serverToClose = this.server;
    this.server = null;
    await new Promise((resolve, reject) => {
      serverToClose.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }
}
