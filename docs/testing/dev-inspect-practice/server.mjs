// docs/testing/dev-inspect-practice/server.mjs
// Serves the practice page for the Dev Inspect testing guide on
// http://localhost:5500, and answers its few API calls. Nothing is stored.
//   node docs/testing/dev-inspect-practice/server.mjs   (or: npm start in this folder)
// No dependencies: Node's own http module.
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
const PORT = Number(process.env.PORT) || 5500;
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".map": "application/json", ".ts": "text/plain" };

const json = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};

createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
  const path = url.pathname;
  console.log(`${new Date().toLocaleTimeString()} ${req.method} ${path}`);

  // ── The API the page calls ─────────────────────────────────────────────────
  if (path === "/api/ping") return json(res, 200, { ok: true });
  if (path === "/api/customers" && req.method === "GET")
    return json(res, 200, [
      { id: 12, email: "ada@example.com" },
      { id: 13, email: "tunde@example.com" },
    ]);
  if (path === "/api/customers/12" && req.method === "PUT") {
    req.resume();
    return json(res, 500, { error: "Could not save the customer: the email column is read-only.", code: "DB_READONLY", requestId: "req_7f3a91" });
  }
  if (path.startsWith("/api/")) return json(res, 404, { error: "No such endpoint" });

  // ── Files ──────────────────────────────────────────────────────────────────
  const file = normalize(join(ROOT, path === "/" ? "index.html" : decodeURIComponent(path)));
  if (!file.startsWith(ROOT.endsWith(sep) ? ROOT : ROOT + sep) || !existsSync(file) || statSync(file).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    return res.end("Not found");
  }
  res.writeHead(200, {
    "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
    // The web app (another port) may read the script and its map for "Find original lines".
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "no-store",
  });
  createReadStream(file).pipe(res);
  // On a host (Render sets PORT) listen on every interface; on your own computer, only on localhost.
}).listen(PORT, process.env.PORT ? "0.0.0.0" : "127.0.0.1", () => console.log(`Practice page listening on port ${PORT}`));
