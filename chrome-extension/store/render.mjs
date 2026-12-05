// store/render.mjs — makes the store images:
//   store/out/        Chrome Web Store
//     01-report.png … 05-accessibility.png   screenshots, 1280×800
//     tile-small.png                         small promo tile, 440×280
//     tile-marquee.png                       marquee promo tile, 1400×560
//   store/out/edge/   Edge Add-ons: the same, saying "Edge", plus
//     logo-300.png                           the 300×300 extension logo
// The screenshots and tiles are 24-bit PNG without an alpha channel, as the
// Chrome Web Store asks; the logo keeps its transparent background.
//
// The screenshots show the extension's real pages from dist/ (build first:
// `npm run build`), run in headless Chrome with store/shim.js standing in for
// the chrome.* APIs and the ServiceDesk4u API, filled with sample data for a
// made-up app (store/app.html). Nothing is sent anywhere. For the Edge set the
// pages get an Edge user agent, so the extension's own messages say "Edge".
//
//   node store/render.mjs            render everything
//   node store/render.mjs edge       only the Edge set (or: chrome)
//   node store/render.mjs --serve    just serve, to look at http://127.0.0.1:4599/store/frame.html?scene=report
//                                    (add &browser=edge for the Edge headline)
import { createServer } from "node:http";
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, mkdtempSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { tmpdir } from "node:os";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, "store", "out");
const RAW = join(OUT, "raw");
const PORT = 4599;
const BASE = `http://127.0.0.1:${PORT}`;
// What ends up in each set's folder: [page, width, height, file, wait in ms].
// The Chrome Web Store takes five screenshots, Edge Add-ons up to ten.
const FINAL = [
  ["/store/frame.html?scene=report", 1280, 800, "01-report.png"],
  ["/store/frame.html?scene=panel", 1280, 800, "02-side-panel.png"],
  ["/store/frame.html?scene=flow", 1280, 800, "03-flow.png"],
  ["/store/frame.html?scene=session", 1280, 800, "04-session.png"],
  ["/store/frame.html?scene=a11y", 1280, 800, "05-accessibility.png"],
  ["/store/frame.html?scene=ai", 1280, 800, "06-run-with-ai.png", 16000], // the scripted AI run takes ~10 s
  ["/store/tile.html?size=small", 440, 280, "tile-small.png"],
  ["/store/tile.html?size=marquee", 1400, 560, "tile-marquee.png"],
];
const LOGO = ["/store/logo.html", 300, 300, "logo-300.png"]; // transparent, so not flattened
// One set per store. The user agent decides what the pages call the browser.
const WINDOWS_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const SETS = {
  chrome: { dir: OUT, userAgent: WINDOWS_UA, brand: "Google Chrome", logo: false },
  edge: { dir: join(OUT, "edge"), userAgent: `${WINDOWS_UA} Edg/131.0.0.0`, brand: "Microsoft Edge", logo: true },
};
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".json": "application/json", ".svg": "image/svg+xml" };

// ── A small static server: dist/ (with the shim) and store/ ─────────────────
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, BASE).pathname);
  const [, top, ...rest] = path.split("/");
  const dir = top === "dist" ? join(ROOT, "dist") : top === "store" ? join(ROOT, "store") : null;
  const file = dir ? resolve(dir, rest.join("/")) : null;
  if (!file || !file.startsWith(dir + sep) || !existsSync(file) || statSync(file).isDirectory()) {
    res.writeHead(404).end("not found");
    return;
  }
  let body = readFileSync(file);
  if (top === "dist" && file.endsWith(".html")) body = Buffer.from(body.toString("utf8").replace("<head>", '<head>\n<script src="/store/shim.js"></script>'));
  res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": "no-store" }).end(body);
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

if (process.argv.includes("--serve")) {
  console.log(`serving on ${BASE} (Ctrl+C to stop)`);
} else {
  try {
    await render();
  } finally {
    server.close();
  }
}

async function render() {
  if (!existsSync(join(ROOT, "dist", "report.html"))) throw new Error("Build the extension first: npm run build");
  const chrome = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find(existsSync);
  if (!chrome) throw new Error("Chrome not found");
  const only = process.argv.slice(2).find((a) => a in SETS);
  const sets = Object.entries(SETS).filter(([name]) => !only || name === only);
  rmSync(RAW, { recursive: true, force: true });
  mkdirSync(RAW, { recursive: true });
  for (const [, set] of sets) mkdirSync(set.dir, { recursive: true });
  const flatten = []; // [raw, final] pairs to redraw without alpha
  const profile = mkdtempSync(join(tmpdir(), "sd4u-store-"));
  // Driven over the DevTools protocol, in real time: the pages wait on
  // IndexedDB, which headless Chrome's --virtual-time-budget doesn't wait for.
  const browser = spawn(chrome, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--mute-audio", "--no-first-run", "--no-default-browser-check", `--user-data-dir=${profile}`, "--remote-debugging-port=9333", "about:blank"], { stdio: "ignore" });
  try {
    const cdp = await connect();
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    await cdp.send("Page.enable");
    await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
    const open = async (url, w, h) => {
      await cdp.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      const loaded = cdp.once("Page.loadEventFired");
      await cdp.send("Page.navigate", { url: `${BASE}${url}` });
      await loaded;
    };
    const evaluate = async (expression) => (await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result.value;
    const shot = async (url, w, h, name, settle = 3500, transparent = false) => {
      await cdp.send("Emulation.setDefaultBackgroundColorOverride", transparent ? { color: { r: 0, g: 0, b: 0, a: 0 } } : {});
      await open(url, w, h);
      await sleep(settle); // data from IndexedDB, the scene's clicks, the mocked AI reply
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: w, height: h, scale: 1 } });
      writeFileSync(join(RAW, name), Buffer.from(data, "base64"));
      console.log(`  ${name}`);
    };
    const pretend = (set) =>
      cdp.send("Emulation.setUserAgentOverride", {
        userAgent: set.userAgent,
        platform: "Win32",
        userAgentMetadata: {
          brands: [{ brand: set.brand, version: "131" }, { brand: "Chromium", version: "131" }, { brand: "Not_A Brand", version: "24" }],
          fullVersionList: [{ brand: set.brand, version: "131.0.0.0" }, { brand: "Chromium", version: "131.0.0.0" }, { brand: "Not_A Brand", version: "24.0.0.0" }],
          platform: "Windows",
          platformVersion: "15.0.0",
          architecture: "x86",
          model: "",
          mobile: false,
        },
      });
    await pretend(SETS.chrome);

    console.log("The sample app, and an accessibility check of it:");
    await shot("/store/app.html", 1280, 800, "app.png", 500);
    await shot("/store/app.html?state=error", 1280, 800, "app-error.png", 500);
    await open("/store/app.html?measure=1", 1280, 800);
    let json = "";
    for (let i = 0; i < 100 && !json; i++) {
      json = await evaluate("document.getElementById('axe-results').textContent");
      if (!json) await sleep(200);
    }
    if (!json) throw new Error("axe didn't report back");
    const axe = JSON.parse(json);
    writeFileSync(join(RAW, "axe.json"), JSON.stringify(axe));
    console.log(`  axe.json (${axe.violations.length} rules failed: ${axe.violations.map((v) => v.id).join(", ")})`);

    for (const [name, set] of sets) {
      console.log(`${name}: screenshots and tiles${set.logo ? ", and the logo" : ""}:`);
      await pretend(set);
      for (const [url, w, h, file, wait] of FINAL) {
        await shot(url, w, h, `${name}-${file}`, wait);
        flatten.push([join(RAW, `${name}-${file}`), join(set.dir, file)]);
      }
      if (set.logo) {
        const [url, w, h, file] = LOGO;
        await shot(url, w, h, `${name}-${file}`, 500, true);
        copyFileSync(join(RAW, `${name}-${file}`), join(set.dir, file));
      }
    }
    cdp.close();
  } finally {
    browser.kill();
    await new Promise((r) => setTimeout(r, 800));
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }

  // 24-bit, no alpha: redraw each onto an RGB bitmap.
  if (process.platform === "win32") {
    const ps = `Add-Type -AssemblyName System.Drawing
foreach ($pair in @(${flatten.map(([from, to]) => `@('${from}','${to}')`).join(",")})) {
  $src = [System.Drawing.Image]::FromFile($pair[0])
  $bmp = New-Object System.Drawing.Bitmap $src.Width, $src.Height, ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp); $g.DrawImage($src, 0, 0, $src.Width, $src.Height); $g.Dispose(); $src.Dispose()
  $bmp.Save($pair[1], [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
}`;
    execFileSync("powershell", ["-NoProfile", "-Command", ps], { stdio: "inherit" });
  } else {
    for (const [from, to] of flatten) execFileSync("convert", [from, "-alpha", "off", "-define", "png:color-type=2", to]);
  }
  console.log(`Done: ${sets.map(([, set]) => set.dir).join(", ")}`);
}

// The DevTools protocol over the browser's first page target.
async function connect() {
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    try {
      const list = await (await fetch("http://127.0.0.1:9333/json/list")).json();
      target = list.find((t) => t.type === "page");
    } catch {
      /* not up yet */
    }
    if (!target) await new Promise((r) => setTimeout(r, 200));
  }
  if (!target) throw new Error("Headless Chrome didn't start");
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => ((ws.onopen = res), (ws.onerror = rej)));
  let id = 0;
  const pending = new Map();
  const waiters = [];
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? rej(new Error(msg.error.message)) : res(msg.result);
    } else if (msg.method) {
      for (const w of waiters.filter((w) => w.method === msg.method)) {
        waiters.splice(waiters.indexOf(w), 1);
        w.res(msg.params);
      }
    }
  };
  return {
    send: (method, params = {}) => new Promise((res, rej) => {
      pending.set(++id, { res, rej });
      ws.send(JSON.stringify({ id, method, params }));
    }),
    once: (method) => new Promise((res) => waiters.push({ method, res })),
    close: () => ws.close(),
  };
}
