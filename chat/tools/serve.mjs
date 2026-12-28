/*
 * Zero-dependency local static server for previewing Reaper Chat.
 * Usage (from the chat folder):  npm run serve
 * Optional environment: PORT (default 8080), HOST (default 127.0.0.1).
 */
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT) || 8080;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".rules": "text/plain; charset=utf-8",
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...headers,
  });
  res.end(body);
}

const server = createServer(async (req, res) => {
  try {
    if (!["GET", "HEAD"].includes(req.method || "")) {
      send(res, 405, "Method Not Allowed", { Allow: "GET, HEAD" });
      return;
    }

    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    let relative = decodeURIComponent(url.pathname);
    if (relative.endsWith("/")) relative += "index.html";
    const filePath = path.resolve(ROOT, `.${relative}`);

    if (filePath !== ROOT && !filePath.startsWith(`${ROOT}${path.sep}`)) {
      send(res, 403, "Forbidden");
      return;
    }

    let info;
    try {
      info = await stat(filePath);
    } catch (_error) {
      send(res, 404, "Not found");
      return;
    }
    if (info.isDirectory()) {
      res.writeHead(308, { Location: `${url.pathname.replace(/\/?$/, "/")}${url.search}` });
      res.end();
      return;
    }

    const body = await readFile(filePath);
    const type = MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream";
    send(res, 200, req.method === "HEAD" ? undefined : body, {
      "Content-Type": type,
      "Content-Length": String(body.length),
    });
  } catch (error) {
    send(res, 500, "Internal server error");
    console.error(error);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Reaper Chat local server: http://${HOST}:${PORT}/`);
  if (HOST === "127.0.0.1") {
    console.log(`Local preview:            http://${HOST}:${PORT}/?preview=1`);
  }
});
