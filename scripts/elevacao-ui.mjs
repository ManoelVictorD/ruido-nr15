// elevacao-ui.mjs — elevação onda 7 (16/12/2026, piso A84/A85/A86):
// axe-core (WCAG 2.1 AA, falha em critical/serious), visual-regression
// contra baseline PNG versionada (desktop 1280x800, animações desligadas,
// canvas mascarado por ser WebGL não determinístico) e performance budget
// (bytes transferidos + tempo de load) sobre a UI real servida localmente.
// Uso: node scripts/elevacao-ui.mjs --dir dist --base /repo/
//      node scripts/elevacao-ui.mjs --url http://127.0.0.1:3000/
//      [--update-baseline]  (só com revisão visual registrada na matriz)
// Determinismo runner×local (scrollbar/hinting do Chrome do runner,
// classe provada no CI do preco-certo 16/12: diff 3,439%): hide-scrollbars,
// font-render-hinting=none, disable-lcd-text, escala 1, fonts.ready;
// fonte de sistema difere local (Noto) × runner (CI 16/12: diff 5,936%
// mesmo endurecido), captura padroniza DejaVu Sans (padrão onda 9).
// Budgets/baseline: scripts/elevacao-ui.json (medido na elevação + margem;
// régua só sobe com revisão registrada — ratchet A81).
import { execSync } from "node:child_process";
import { createServer } from "node:http";
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const cfg = JSON.parse(readFileSync(join(raiz, "scripts", "elevacao-ui.json"), "utf8"));
const requireTools = createRequire(join(raiz, cfg.toolsDir || ".", "package.json"));
const { chromium } = requireTools("playwright-core");
const { PNG } = requireTools("pngjs");
const base = opt("--base", cfg.base || "/");
const baselinePath = join(raiz, cfg.baseline || "tests/visual-regression/baseline.png");

let servidor = null;
let url = opt("--url", null);
if (!url) {
  const dir = join(raiz, opt("--dir", cfg.dir || "dist"));
  const entry = cfg.entry || "index.html";
  if (!existsSync(join(dir, entry))) {
    console.error(`ERRO: ${dir}/${entry} não existe (rode o build antes).`);
    process.exit(2);
  }
  const tipos = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".csv": "text/csv", ".woff2": "font/woff2", ".woff": "font/woff", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json", ".wasm": "application/wasm" };
  servidor = createServer((req, res) => {
    let caminho = decodeURIComponent((req.url || "/").split("?")[0]);
    if (base !== "/" && caminho.startsWith(base)) caminho = "/" + caminho.slice(base.length);
    if (caminho === "/") caminho = "/" + entry;
    const arquivo = normalize(join(dir, caminho));
    // Sem TOCTOU (CodeQL js/file-system-race): abre uma vez e le do
    // descritor; nada de existsSync/statSync antes do readFileSync.
    let dados = null;
    if (arquivo.startsWith(dir)) {
      let fd;
      try {
        fd = openSync(arquivo, "r");
        if (fstatSync(fd).isFile()) dados = readFileSync(fd);
      } catch { dados = null; } finally {
        if (fd !== undefined) closeSync(fd);
      }
    }
    if (dados === null) {
      if (extname(caminho) && extname(caminho) !== ".html") { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { "content-type": "text/html" });
      res.end(readFileSync(join(dir, entry)));
      return;
    }
    res.writeHead(200, { "content-type": tipos[extname(arquivo)] ?? "application/octet-stream" });
    res.end(dados);
  });
  await new Promise((r) => servidor.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${servidor.address().port}${base}`;
}

function findChrome() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  const cache = join(homedir(), ".cache", "ms-playwright");
  try {
    for (const entry of readdirSync(cache).sort().reverse()) {
      for (const rel of ["chrome-headless-shell-linux64/chrome-headless-shell", "chrome-linux/chrome", "chrome-linux64/chrome"]) {
        const p = join(cache, entry, rel);
        if (existsSync(p)) return p;
      }
    }
  } catch { /* cache ausente */ }
  for (const name of ["google-chrome-stable", "google-chrome", "chromium", "chromium-browser"]) {
    try {
      const found = execSync(`command -v ${name}`, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      if (found) return found;
    } catch { /* próximo */ }
  }
  return null;
}
const executablePath = findChrome();
if (!executablePath) { console.error("ERRO: nenhum Chrome/Chromium encontrado."); servidor?.close(); process.exit(2); }
const axeSource = readFileSync(join(raiz, cfg.toolsDir || ".", "node_modules", "axe-core", "axe.min.js"), "utf8");
const browser = await chromium.launch({
  executablePath,
  args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--no-first-run", "--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--hide-scrollbars", "--font-render-hinting=none", "--disable-lcd-text", "--force-device-scale-factor=1"],
});
let falhas = 0;
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, colorScheme: "light", reducedMotion: "reduce", bypassCSP: true });
  let bytes = 0;
  page.on("response", async (response) => { try { bytes += (await response.body()).length; } catch { /* corpo indisponível */ } });
  const t0 = Date.now();
  await page.goto(url, { waitUntil: "load", timeout: 30000 });
  await page.waitForFunction(() => document.body && document.body.textContent.trim().length > 20, { timeout: 15000 });
  await page.waitForTimeout(cfg.settleMs ?? 800);
  const loadMs = Date.now() - t0;
  // Determinismo visual: sem animação/transição; canvas (WebGL) mascarado.
  await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;font-family:'DejaVu Sans',sans-serif!important}canvas{visibility:hidden!important}html{scrollbar-width:none!important}::-webkit-scrollbar{display:none!important}" });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(200);

  await page.evaluate(axeSource);
  const resultado = await page.evaluate(async () => {
    const r = await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length }));
  });
  const graves = resultado.filter((v) => v.impact === "serious" || v.impact === "critical");
  const axeMaxGraves = cfg.axeMaxGraves ?? 0;
  console.log(`axe: violações=${resultado.length} graves=${graves.length} (teto ratchet ${axeMaxGraves}${axeMaxGraves ? " — violação conhecida aguardando pausa de design 16/12 10:26, sem mudança de interface nesta onda" : ""})`);
  for (const v of resultado) console.log(`  [${v.impact}] ${v.id} (${v.nodes} nós)`);
  if (graves.length > axeMaxGraves) falhas += graves.length - axeMaxGraves;

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  console.log(`overflow horizontal: ${overflow}px`);
  if (overflow > 1) falhas += 1;

  console.log(`performance budget: ${bytes} bytes (budget ${cfg.budgetBytes}), load ${loadMs}ms (budget ${cfg.budgetMs}ms) — ${cfg.nota || ""}`);
  if (bytes > cfg.budgetBytes) { console.error("PERF BUDGET bytes estourado"); falhas += 1; }
  if (loadMs > cfg.budgetMs) { console.error("PERF BUDGET load estourado"); falhas += 1; }

  const shot = await page.screenshot({ type: "png", animations: "disabled" });
  if (args.includes("--update-baseline")) {
    mkdirSync(dirname(baselinePath), { recursive: true });
    writeFileSync(baselinePath, shot);
    console.log(`visual-regression: baseline atualizada ${baselinePath} (${shot.length} bytes) — revisão visual registrada na matriz`);
  } else {
    const expected = PNG.sync.read(readFileSync(baselinePath));
    const actual = PNG.sync.read(shot);
    if (expected.width !== actual.width || expected.height !== actual.height) {
      console.error(`visual-regression: dimensões ${actual.width}x${actual.height} != baseline ${expected.width}x${expected.height}`);
      falhas += 1;
    } else {
      let diff = 0;
      for (let i = 0; i < expected.data.length; i += 4) {
        if (Math.abs(expected.data[i] - actual.data[i]) > 16 || Math.abs(expected.data[i + 1] - actual.data[i + 1]) > 16 || Math.abs(expected.data[i + 2] - actual.data[i + 2]) > 16) diff++;
      }
      const ratio = diff / (expected.width * expected.height);
      console.log(`visual-regression: diff ${(ratio * 100).toFixed(3)}% (máx ${(cfg.maxDiffRatio * 100).toFixed(1)}%)`);
      if (ratio > cfg.maxDiffRatio) { console.error("visual-regression: diff acima do teto"); falhas += 1; }
    }
  }
  await page.close();
} finally { await browser.close(); servidor?.close(); }
if (falhas > 0) { console.error(`ELEVAÇÃO UI NÃO PASSA: ${falhas} falha(s).`); process.exit(1); }
console.log("OK: axe dentro do teto ratchet, visual-regression dentro do teto, performance budget respeitado.");
