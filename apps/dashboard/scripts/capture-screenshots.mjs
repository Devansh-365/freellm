// Captures the dashboard screenshots used by the README, the landing page and
// the docs, filled with sample data, so they can be re-shot whenever the UI
// changes:
//
//   pnpm --filter @freellm/dashboard build
//   pnpm --filter @freellm/dashboard screenshots
//
// Needs Node 22+ (built-in WebSocket) and Chrome or Chromium; set CHROME_PATH
// if it is not in the default macOS location. The built dashboard is served
// from dist/public and every /api call is answered from the sample data
// below, so no gateway or provider keys are needed. The numbers are made up;
// provider names, privacy policies and model ids match the real registry.

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoDir = path.resolve(appDir, "../..");
const distDir = path.join(appDir, "dist/public");
const chromePath =
  process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

// ── Sample data ──────────────────────────────────────────────────────────────

const now = Date.now();
const ago = (seconds) => new Date(now - seconds * 1000).toISOString();

const PROVIDERS = [
  {
    id: "groq",
    name: "Groq",
    policy: "no-training",
    source: "https://groq.com/terms-of-use/",
    verified: "2026-04-09",
    models: ["groq/openai/gpt-oss-120b", "groq/openai/gpt-oss-20b", "groq/qwen/qwen3.8-27b"],
    ok: 412,
    failed: 3,
    prompt: 142_800,
    completion: 61_300,
    keys: 3,
    lastUsed: 2,
  },
  {
    id: "gemini",
    name: "Gemini",
    policy: "free-tier-trains",
    source: "https://ai.google.dev/gemini-api/terms",
    verified: "2026-12-06",
    models: [
      "gemini/gemini-3.5-flash-lite",
      "gemini/gemini-4-hydrogen",
      "gemini/gemini-3.8-flash",
      "gemini/gemini-3.6-flash",
    ],
    ok: 298,
    failed: 6,
    prompt: 120_400,
    completion: 58_200,
    keys: 2,
    lastUsed: 5,
  },
  {
    id: "nim",
    name: "NVIDIA NIM",
    policy: "free-tier-trains",
    source:
      "https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf",
    verified: "2026-12-06",
    models: [
      "nim/nvidia/nemotron-3.5-lightning-30b-a3b",
      "nim/nvidia/nemotron-3-ultra-550b-a55b",
      "nim/moonshotai/kimi-k3.1-pro",
      "nim/z-ai/glm-5.3-flash",
    ],
    ok: 121,
    failed: 11,
    prompt: 52_100,
    completion: 20_900,
    keys: 1,
    lastUsed: 48,
    state: "half_open",
    lastError: "429 Too Many Requests: rate limit reached for nemotron-3-ultra, retry in 41s",
  },
  {
    id: "cloudflare",
    name: "Cloudflare Workers AI",
    policy: "no-training",
    source: "https://developers.cloudflare.com/workers-ai/privacy/",
    verified: "2026-04-13",
    models: [
      "cloudflare/@cf/google/gemma-4-26b-a4b-it",
      "cloudflare/@cf/zai-org/glm-4.7-flash",
      "cloudflare/@cf/openai/gpt-oss-120b",
    ],
    ok: 187,
    failed: 4,
    prompt: 39_800,
    completion: 17_300,
    keys: 1,
    lastUsed: 9,
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    policy: "free-tier-trains",
    source: "https://openrouter.ai/terms",
    verified: "2026-12-06",
    models: [
      "openrouter/nvidia/nemotron-3-ultra-550b-a55b:free",
      "openrouter/baidu/ernie-5.5-flash-preview:free",
      "openrouter/nvidia/nemotron-3.5-super-vl:free",
    ],
    ok: 104,
    failed: 5,
    prompt: 30_200,
    completion: 12_400,
    keys: 1,
    lastUsed: 21,
  },
  {
    id: "nova",
    name: "Amazon Nova",
    policy: "free-tier-trains",
    source: "https://nova.amazon.com/dev",
    verified: "2026-12-06",
    models: ["nova/nova-2-pro-v1", "nova/nova-2-lite-v1"],
    ok: 63,
    failed: 2,
    prompt: 14_900,
    completion: 7_100,
    keys: 1,
    lastUsed: 74,
  },
  {
    id: "zai",
    name: "Z.ai (Zhipu)",
    policy: "free-tier-trains",
    source: "https://docs.z.ai/legal-agreement/privacy-policy",
    verified: "2026-12-06",
    models: ["zai/glm-4.7-flash", "zai/glm-4.6v-flash"],
    ok: 38,
    failed: 1,
    prompt: 7_200,
    completion: 5_000,
    keys: 1,
    lastUsed: 180,
  },
  {
    id: "requesty",
    name: "Requesty",
    policy: "free-tier-trains",
    source: "https://www.requesty.ai/terms",
    verified: "2026-12-06",
    models: ["requesty/nvidia/nemotron-3.5-lightning-30b-a3b", "requesty/google/gemma-4-31b-it"],
    ok: 21,
    failed: 1,
    prompt: 3_500,
    completion: 2_200,
    keys: 1,
    lastUsed: 360,
  },
  {
    id: "kilo",
    name: "Kilo Gateway",
    policy: "free-tier-trains",
    source: "https://kilo.ai/terms",
    verified: "2026-12-06",
    models: ["kilo/kilo-auto/free"],
    enabled: false,
  },
  {
    id: "ollama",
    name: "Ollama",
    policy: "local",
    source: "https://github.com/ollama/ollama",
    verified: "2026-04-09",
    models: ["ollama/qwen3:8b", "ollama/gemma4:12b"],
    ok: 7,
    failed: 0,
    prompt: 1_400,
    completion: 2_500,
    keys: 1,
    lastUsed: 720,
  },
];

const RECENT = [
  [2, "success", "free", "groq", 412, 186, 94],
  [5, "success", "free-smart", "gemini", 1240, 902, 412],
  [7, "success", "free-fast", "groq", 4, 120, 64, { cached: true }],
  [9, "success", "cloudflare/@cf/google/gemma-4-26b-a4b-it", "cloudflare", 688, 340, 221],
  [14, "rate_limited", "free-smart", "nim", 2310],
  [15, "success", "free-smart", "gemini", 1890, null, null, { streaming: true }],
  [21, "success", "openrouter/nvidia/nemotron-3.5-super-vl:free", "openrouter", 940, 512, 300],
  [26, "success", "groq/openai/gpt-oss-20b", "groq", 233, 98, 141],
  [33, "error", "nova/nova-2-pro-v1", "nova", 2880, null, null, { error: "upstream 503" }],
  [41, "success", "nova/nova-2-lite-v1", "nova", 512, 204, 96],
  [52, "success", "free", "cloudflare", 703, 260, 188],
  [65, "success", "zai/glm-4.7-flash", "zai", 1104, 410, 233],
  [80, "success", "free-fast", "groq", 198, 77, 52],
  [100, "success", "ollama/qwen3:8b", "ollama", 1630, 120, 480],
].map(([s, status, model, provider, latencyMs, promptTokens, completionTokens, extra = {}], i) => ({
  id: `req_${String(i + 1).padStart(4, "0")}`,
  timestamp: ago(s),
  status,
  requestedModel: model,
  resolvedModel: model,
  provider,
  latencyMs,
  streaming: false,
  ...(promptTokens != null ? { promptTokens, completionTokens } : {}),
  ...extra,
}));

function buildStatus() {
  const providers = PROVIDERS.map((p) => {
    const enabled = p.enabled !== false;
    const ok = enabled ? p.ok : 0;
    const failed = enabled ? p.failed : 0;
    const prompt = enabled ? p.prompt : 0;
    const completion = enabled ? p.completion : 0;
    const keyCount = enabled ? p.keys : 0;
    return {
      id: p.id,
      name: p.name,
      enabled,
      circuitBreakerState: p.state ?? "closed",
      totalRequests: ok + failed,
      successRequests: ok,
      failedRequests: failed,
      rateLimitedRequests: p.state === "half_open" ? 4 : 0,
      lastError: p.lastError ?? null,
      lastUsedAt: enabled ? ago(p.lastUsed) : null,
      models: p.models,
      keyCount,
      keysAvailable: keyCount,
      keys: Array.from({ length: keyCount }, (_, index) => ({
        index,
        rateLimited: false,
        requestsInWindow: 3 + index,
        maxRequests: 30,
        retryAfterMs: null,
      })),
      usage: {
        promptTokens: prompt,
        completionTokens: completion,
        totalTokens: prompt + completion,
        requestCount: ok + failed,
      },
      privacy: { policy: p.policy, sourceUrl: p.source, lastVerified: p.verified },
    };
  });
  const sum = (key) => providers.reduce((n, p) => n + p[key], 0);
  const sumUsage = (key) => providers.reduce((n, p) => n + p.usage[key], 0);
  const total = sum("totalRequests");
  return {
    routingStrategy: "round_robin",
    totalRequests: total,
    successRequests: sum("successRequests"),
    failedRequests: sum("failedRequests"),
    providers,
    recentRequests: RECENT,
    usage: {
      promptTokens: sumUsage("promptTokens"),
      completionTokens: sumUsage("completionTokens"),
      totalTokens: sumUsage("totalTokens"),
      requestCount: total,
    },
    cache: {
      enabled: true,
      ttlMs: 3_600_000,
      maxEntries: 1000,
      currentSize: 186,
      hits: 214,
      misses: total - 214,
      sets: total - 214,
      evictions: 0,
      hitRate: 214 / total,
    },
    browserTokens: { enabled: true, minSecretBytes: 32, maxTtlSeconds: 900 },
  };
}

function buildModels() {
  const meta = ["free", "free-fast", "free-smart"].map((id) => ({ id, provider: "freellm" }));
  const real = PROVIDERS.filter((p) => p.enabled !== false).flatMap((p) =>
    p.models.map((id) => ({ id, provider: p.id })),
  );
  return {
    object: "list",
    data: [...meta, ...real].map((m) => ({
      ...m,
      object: "model",
      created: 1_700_000_000,
      owned_by: m.provider,
    })),
  };
}

const API = {
  "/api/healthz": { status: "ok" },
  "/api/v1/status": buildStatus(),
  "/api/v1/models": buildModels(),
};

// ── Shots ────────────────────────────────────────────────────────────────────

const docs = (name) => path.join(repoDir, "docs/screenshots", name);
const web = (name) => path.join(repoDir, "apps/web/public", name);

// `until` picks the elements whose lowest bottom edge ends the image; `hide`
// drops a section the crop would otherwise cut through.
const SHOTS = [
  {
    route: "/",
    scheme: "dark",
    until: "[aria-labelledby=requests-heading], [aria-labelledby=providers-heading]",
    hide: "[aria-labelledby=access-heading]",
    out: [
      { file: docs("dashboard.png"), format: "png" },
      { file: web("dashboard.webp"), format: "webp" },
    ],
  },
  {
    route: "/",
    scheme: "light",
    until: "[aria-labelledby=requests-heading], [aria-labelledby=providers-heading]",
    hide: "[aria-labelledby=access-heading]",
    out: [{ file: docs("dashboard-light.png"), format: "png" }],
  },
  {
    route: "/models",
    scheme: "dark",
    height: 980,
    out: [{ file: docs("models.png"), format: "png" }],
  },
  {
    route: "/models",
    scheme: "light",
    height: 980,
    out: [{ file: docs("models-light.png"), format: "png" }],
  },
  {
    route: "/quickstart",
    scheme: "dark",
    until: ".code-panel",
    out: [{ file: docs("quickstart.png"), format: "png" }],
  },
];

const WIDTH = 1312; // the 1280px frame plus a gutter on each side
const SCALE = 1.5;

// ── Static server for the built dashboard ────────────────────────────────────

const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".txt": "text/plain",
};

function serve() {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    let file = path.join(distDir, decodeURIComponent(url.pathname));
    if (!file.startsWith(distDir) || !existsSync(file) || !path.extname(file)) {
      file = path.join(distDir, "index.html"); // SPA fallback
    }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    res.end(readFileSync(file));
  });
  // Port 3000 is the gateway's default, so the Quickstart shows the URL a
  // self-hoster sees. Fall back to any free port when 3000 is taken.
  return new Promise((resolve) => {
    server.once("error", () => server.listen(0, "127.0.0.1", () => resolve(server)));
    server.listen(3000, "127.0.0.1", () => resolve(server));
  });
}

// ── Chrome over the DevTools protocol ────────────────────────────────────────

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launchChrome() {
  const profile = mkdtempSync(path.join(tmpdir(), "freellm-shots-"));
  const proc = spawn(
    chromePath,
    [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      "--no-first-run",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  const portFile = path.join(profile, "DevToolsActivePort");
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
  const port = readFileSync(portFile, "utf8").split("\n")[0];
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));

  let id = 0;
  const pending = new Map();
  const handlers = new Map();
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    } else if (msg.method && handlers.has(msg.method)) {
      handlers.get(msg.method)(msg.params);
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const i = ++id;
      pending.set(i, (msg) =>
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result),
      );
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  const close = async () => {
    const exited = new Promise((resolve) => proc.once("exit", resolve));
    proc.kill();
    await exited;
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };
  return { send, on: (method, fn) => handlers.set(method, fn), close };
}

async function main() {
  if (!existsSync(path.join(distDir, "index.html"))) {
    throw new Error("No build found. Run `pnpm --filter @freellm/dashboard build` first.");
  }
  const server = await serve();
  const base = `http://localhost:${server.address().port}`;
  const chrome = await launchChrome();
  const { send } = chrome;

  // Answer the dashboard's API calls from the sample data.
  chrome.on("Fetch.requestPaused", ({ requestId, request }) => {
    const { pathname } = new URL(request.url);
    const body = API[pathname];
    send("Fetch.fulfillRequest", {
      requestId,
      responseCode: body ? 200 : 404,
      responseHeaders: [{ name: "Content-Type", value: "application/json" }],
      body: Buffer.from(JSON.stringify(body ?? { error: { message: "Not found" } })).toString(
        "base64",
      ),
    });
  });
  await send("Fetch.enable", { patterns: [{ urlPattern: `${base}/api/*` }] });
  await send("Runtime.enable");

  const evaluate = async (expression) =>
    (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result
      .value;

  try {
    for (const shot of SHOTS) {
      await send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-color-scheme", value: shot.scheme }],
      });
      await send("Emulation.setDeviceMetricsOverride", {
        width: WIDTH,
        height: 900,
        deviceScaleFactor: SCALE,
        mobile: false,
      });
      await send("Page.navigate", { url: base + shot.route });
      for (let i = 0; i < 50; i++) {
        if (await evaluate("!!document.querySelector('main h1')")) break;
        await sleep(100);
      }
      // Still frames: no pulses, fades or carets.
      await evaluate(`(() => {
        const s = document.createElement('style');
        s.textContent = '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}' + ${JSON.stringify(shot.hide ? `${shot.hide}{display:none!important}` : "")};
        document.head.append(s);
        return document.fonts.ready.then(() => true);
      })()`);
      await sleep(700);

      const height =
        shot.height ??
        (await evaluate(
          `Math.ceil(Math.max(...[...document.querySelectorAll(${JSON.stringify(
            shot.until,
          )})].map((el) => el.getBoundingClientRect().bottom + scrollY)) + 40)`,
        ));

      for (const { file, format } of shot.out) {
        const { data } = await send("Page.captureScreenshot", {
          format,
          ...(format === "webp" ? { quality: 86 } : {}),
          captureBeyondViewport: true,
          clip: { x: 0, y: 0, width: WIDTH, height, scale: 1 },
        });
        writeFileSync(file, Buffer.from(data, "base64"));
        console.log(`${path.relative(repoDir, file)}  ${WIDTH}x${height} @${SCALE}x`);
      }
    }
  } finally {
    await chrome.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
