import { spawn } from 'child_process';
import fs from 'fs';
import { createRequire } from 'module';
import path from 'path';

const require = createRequire('/usr/local/share/bun-global/node_modules/playwright-core/package.json');
const { chromium } = require('/usr/local/share/bun-global/node_modules/playwright-core');

const EXECUTABLE_PATH =
  '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';

const PORT = 3199;
const BASE_URL = `http://127.0.0.1:${PORT}`;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForServer(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
    } catch {
      // Wait for server listen
    }
    await sleep(150);
  }
  throw new Error(`Server at ${url} did not become healthy within ${timeoutMs}ms`);
}

function getBundleSummary() {
  const distAssetsDir = path.join(process.cwd(), 'dist', 'assets');
  const files = fs.readdirSync(distAssetsDir);
  let jsBytes = 0;
  let cssBytes = 0;
  let imgBytes = 0;
  let maxJsFile = { name: '', bytes: 0 };
  for (const f of files) {
    const st = fs.statSync(path.join(distAssetsDir, f));
    if (f.endsWith('.js')) {
      jsBytes += st.size;
      if (st.size > maxJsFile.bytes) maxJsFile = { name: f, bytes: st.size };
    } else if (f.endsWith('.css')) {
      cssBytes += st.size;
    } else if (/\.(jpg|jpeg|png|webp|svg)$/i.test(f)) {
      imgBytes += st.size;
    }
  }
  return {
    totalFiles: files.length,
    jsKb: Math.round((jsBytes / 1024) * 10) / 10,
    cssKb: Math.round((cssBytes / 1024) * 10) / 10,
    imgKb: Math.round((imgBytes / 1024) * 10) / 10,
    maxJsFile: `${maxJsFile.name} (${Math.round((maxJsFile.bytes / 1024) * 10) / 10} KB)`,
  };
}

async function runScenario(browser, opts) {
  const { name, throttleAndroid = false, seedReturningSession = false } = opts;
  const context = await browser.newContext({
    viewport: throttleAndroid ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    userAgent: throttleAndroid
      ? 'Mozilla/5.0 (Linux; Android 11; Redmi 9A) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36'
      : undefined,
  });

  if (throttleAndroid) {
    await context.addInitScript(() => {
      try {
        Object.defineProperty(navigator, 'deviceMemory', { get: () => 2, configurable: true });
        Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 4, configurable: true });
      } catch {
        // Ignore
      }
    });
  }

  if (seedReturningSession) {
    await context.addInitScript(() => {
      const uid = 'bench_user_001';
      const now = Date.now();
      const profile = {
        uid,
        displayName: 'Camille Laurent',
        handle: 'camille.laurent',
        bio: 'Disponible sur PRUNELLE',
        isDiscoverable: true,
        online: true,
        themePreference: 'light',
        wallpaperPreference: 'default',
        appBackgroundWallpaper: 'none',
        animationsEnabled: true,
        createdAt: now,
        updatedAt: now,
      };
      const convs = Array.from({ length: 12 }, (_, i) => ({
        id: `conv_${i}`,
        type: 'direct',
        participantIds: [uid, `peer_${i}`],
        participantNames: { [uid]: 'Camille Laurent', [`peer_${i}`]: `Contact ${i + 1}` },
        lastMessageText: `Dernier message de test #${i + 1}`,
        lastMessageType: 'text',
        lastMessageSenderId: `peer_${i}`,
        createdAt: now - i * 60000,
        updatedAt: now - i * 60000,
        lastMessageAt: now - i * 60000,
      }));
      localStorage.setItem(
        'prunelle_last_verified_session_v1',
        JSON.stringify({ uid, emailVerified: true, hasPhone: true, email: 'camille@prunelle.app', updatedAt: now })
      );
      localStorage.setItem(
        `prunelle_swr_self_profile_${uid}`,
        JSON.stringify({ data: profile, updatedAt: now })
      );
      localStorage.setItem(
        `prunelle_cached_convs_${uid}`,
        JSON.stringify({ data: convs, updatedAt: now })
      );
      localStorage.setItem(
        `prunelle_cached_users_${uid}`,
        JSON.stringify({ data: {}, updatedAt: now })
      );
    });
  }

  const page = await context.newPage();

  if (throttleAndroid) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 140,
      downloadThroughput: (1.6 * 1024 * 1024) / 8,
      uploadThroughput: (0.75 * 1024 * 1024) / 8,
    });
  }

  const reqs = [];
  let localBytes = 0;
  let externalRequests = 0;
  const cdpNet = await context.newCDPSession(page);
  await cdpNet.send('Network.enable');
  const urlById = new Map();
  cdpNet.on('Network.requestWillBeSent', (ev) => {
    urlById.set(ev.requestId, ev.request.url);
    if (ev.request.url.startsWith(BASE_URL)) {
      reqs.push(ev.request.url);
    } else if (!ev.request.url.startsWith('data:') && !ev.request.url.startsWith('blob:')) {
      externalRequests += 1;
    }
  });
  cdpNet.on('Network.loadingFinished', (ev) => {
    const u = urlById.get(ev.requestId) || '';
    if (u.startsWith(BASE_URL)) {
      localBytes += ev.encodedDataLength || 0;
    }
  });

  await page.addInitScript(() => {
    window.__prunelleBench = { fcp: null, lcp: null, firstShellOrAuthAt: null };
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.name === 'first-contentful-paint') {
          window.__prunelleBench.fcp = Math.round(entry.startTime);
        }
      }
    }).observe({ type: 'paint', buffered: true });
    new PerformanceObserver((list) => {
      const entries = list.getEntries();
      const last = entries[entries.length - 1];
      if (last) window.__prunelleBench.lcp = Math.round(last.startTime);
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  });

  const t0 = performance.now();
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });

  // Wait until PRUNELLE moves past the blocking "Chargement de PRUNELLE..." screen
  const firstUi = await page.waitForFunction(() => {
    const bodyText = document.body?.innerText || '';
    const isSpinner = bodyText.includes('Chargement de PRUNELLE...');
    const hasMainWorkspace = Boolean(document.querySelector('main')) && bodyText.includes('Discussions');
    const hasAuthScreen =
      bodyText.includes('Connexion ou inscription') ||
      bodyText.includes('Recevoir le code par SMS');
    if (!isSpinner && (hasMainWorkspace || hasAuthScreen)) {
      return {
        elapsed: Math.round(performance.now()),
        mode: hasMainWorkspace ? 'main_workspace' : 'auth_screen',
      };
    }
    return false;
  }, null, { timeout: 20000 });

  const uiResult = await firstUi.jsonValue();
  // Let network settle briefly (600ms) to capture immediate boot burst requests
  await page.waitForLoadState('load').catch(() => {});
  await sleep(600);

  const navMetrics = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0];
    return {
      ttfbMs: nav ? Math.round(nav.responseStart) : null,
      domContentLoadedMs: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
      loadMs: nav ? Math.round(nav.loadEventEnd) : null,
      fcpMs: window.__prunelleBench?.fcp ?? null,
      lcpMs: window.__prunelleBench?.lcp ?? null,
    };
  });

  const wallInteractiveMs = Math.round(performance.now() - t0);
  await context.close();

  return {
    name,
    uiMode: uiResult.mode,
    interactiveMs: uiResult.elapsed,
    wallInteractiveMs,
    ...navMetrics,
    localRequests: reqs.length,
    localTransferKb: Math.round((localBytes / 1024) * 10) / 10,
    externalRequests,
  };
}

async function main() {
  const srv = spawn('node', ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: 'production', PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });

  try {
    await waitForServer(BASE_URL);
    const browser = await chromium.launch({
      executablePath: EXECUTABLE_PATH,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });

    try {
      const bundle = getBundleSummary();
      // Warmup 1 request to prime Node module caches
      await fetch(`${BASE_URL}/api/health`);

      const desktopCold = await runScenario(browser, {
        name: 'Desktop Cold Start (Fresh)',
        throttleAndroid: false,
        seedReturningSession: false,
      });
      const androidCold = await runScenario(browser, {
        name: 'Android Low-RAM 4x CPU + Slow 4G (Fresh)',
        throttleAndroid: true,
        seedReturningSession: false,
      });
      const androidReturning = await runScenario(browser, {
        name: 'Android Low-RAM 4x CPU + Slow 4G (Returning Session)',
        throttleAndroid: true,
        seedReturningSession: true,
      });

      console.log(JSON.stringify({ bundle, scenarios: [desktopCold, androidCold, androidReturning] }, null, 2));
    } finally {
      await browser.close();
    }
  } finally {
    if (srv.pid) {
      try {
        process.kill(-srv.pid, 'SIGTERM');
      } catch {
        try {
          srv.kill('SIGTERM');
        } catch {
          // Already exited
        }
      }
      await sleep(300);
      try {
        process.kill(-srv.pid, 'SIGKILL');
      } catch {
        // Already terminated
      }
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
