const http = require("http");
const fs = require("fs");
const path = require("path");

function arg(name, fallback) {
  const idx = process.argv.indexOf(name);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1];
  return fallback;
}

const host = arg("--host", "127.0.0.1");
const port = Number(arg("--port", process.env.MASTER_ADMIN_FRONTEND_PORT || "5014"));
const dir = arg("--dir", "dist");

const root = path.resolve(process.cwd(), dir);
const indexPath = path.join(root, "index.html");

if (!fs.existsSync(indexPath)) {
  console.error(`Build output missing: ${indexPath}. Run "npm.cmd run build" first.`);
  process.exit(1);
}

const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".map": "application/json; charset=utf-8",
};

function resolveSafe(urlPath) {
  const withoutQuery = urlPath.split("?")[0].split("#")[0];
  const decoded = decodeURIComponent(withoutQuery);
  const cleaned = path.normalize(decoded).replace(/^(\.\.[/\\])+/, "");
  return path.join(root, cleaned);
}

function writeFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  res.statusCode = 200;
  res.setHeader("Content-Type", mime[ext] || "application/octet-stream");
  if (ext === ".html") {
    res.setHeader("Cache-Control", "no-store");
  }
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer((req, res) => {
  const target = req.url === "/" ? "/index.html" : req.url;
  const filePath = resolveSafe(target);

  if (filePath.startsWith(root) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    return writeFile(res, filePath);
  }

  // SPA fallback for deep links.
  return writeFile(res, indexPath);
});

server.listen(port, host, () => {
  console.log(`Master Admin SPA server running at http://${host}:${port}`);
});
