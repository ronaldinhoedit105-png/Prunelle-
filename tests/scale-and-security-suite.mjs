import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import {
  DailyUserQuotaGuard,
  DistributedBus,
  Resp2StreamParser,
  WsRoomHub,
  getIceServersConfig,
  isTurnConfigured,
} from '../server/scaleInfra.ts';

const BASE_HTTP = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const BASE_WS = BASE_HTTP.replace(/^http/i, 'ws');

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx] * 100) / 100;
}

function statsMs(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    count: sorted.length,
    minMs: sorted[0] ?? 0,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    maxMs: sorted[sorted.length - 1] ?? 0,
  };
}

async function waitForServerReady(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_HTTP}/api/ready`, { signal: AbortSignal.timeout(1500) });
      if (res.ok) return;
    } catch {
      // Retry until ready
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server not ready on ${BASE_HTTP} within ${timeoutMs}ms`);
}

function openEphemeralWsClient(wsUrl, uid) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      try {
        ws.terminate();
      } catch {
        // Ignore
      }
      reject(new Error(`WS connect timeout for ${uid}`));
    }, 8000);

    ws.once('open', () => {
      ws.send(JSON.stringify({ type: 'auth', uid }));
    });
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'auth_ok' && msg.uid === uid) {
          clearTimeout(timer);
          resolve(ws);
        }
      } catch {
        // Ignore
      }
    });
    ws.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function runInProcessShardedLoadTest() {
  const TOTAL_ROOMS = 50;
  const CLIENTS_PER_ROOM = 5;
  const TOTAL_CLIENTS = TOTAL_ROOMS * CLIENTS_PER_ROOM; // 250 concurrent sockets
  console.log(`\n[1/5] WsRoomHub Sharded O(1) Load Test (${TOTAL_CLIENTS} clients / ${TOTAL_ROOMS} rooms)...`);

  const hub = new WsRoomHub();
  const server = http.createServer();
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });

  wss.on('connection', (ws) => {
    hub.registerSocket(ws);
    ws.on('message', (raw) => {
      if (!hub.checkRateLimit(ws)) {
        ws.close(1008, 'rate_limited');
        return;
      }
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (msg.type === 'auth' && typeof msg.uid === 'string') {
        hub.bindUser(ws, msg.uid, true);
        ws.send(JSON.stringify({ type: 'auth_ok', uid: msg.uid, verified: true }));
        return;
      }
      if (!ws.verifiedAuth || !ws.uid) {
        ws.send(JSON.stringify({ type: 'auth_error', code: 'AUTH_REQUIRED' }));
        return;
      }
      if (msg.type === 'join' && typeof msg.conversationId === 'string') {
        hub.joinConversation(ws, msg.conversationId);
      } else if (msg.type === 'join_group_call' && typeof msg.groupCallId === 'string') {
        hub.joinGroupCall(ws, msg.groupCallId);
      } else if (msg.type === 'typing' && typeof msg.conversationId === 'string') {
        hub.broadcastToConversation(
          msg.conversationId,
          {
            type: 'typing',
            conversationId: msg.conversationId,
            uid: ws.uid,
            displayName: msg.displayName || 'Tester',
            isTyping: Boolean(msg.isTyping),
          },
          ws
        );
      } else if (msg.type === 'group_signal' && typeof msg.groupCallId === 'string') {
        hub.broadcastToGroupCall(
          msg.groupCallId,
          {
            type: 'group_signal',
            groupCallId: msg.groupCallId,
            uid: ws.uid,
            signalType: msg.signalType,
            signalPayload: msg.signalPayload,
          },
          ws
        );
      }
    });
    ws.on('close', () => hub.removeSocket(ws));
    ws.on('error', () => hub.removeSocket(ws));
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const wsUrl = `ws://127.0.0.1:${address.port}/ws`;

  const clients = [];
  const roomMap = new Map();
  const rssBeforeMb = Math.round(process.memoryUsage().rss / 1024 / 1024);

  try {
    for (let waveStart = 0; waveStart < TOTAL_CLIENTS; waveStart += 50) {
      const wave = [];
      for (let idx = waveStart; idx < waveStart + 50; idx++) {
        const roomIdx = Math.floor(idx / CLIENTS_PER_ROOM);
        const roomId = `load_conv_${roomIdx}`;
        const groupId = `load_gcall_${roomIdx}`;
        const uid = `user_load_${idx}`;
        wave.push(
          openEphemeralWsClient(wsUrl, uid).then((ws) => {
            const entry = {
              ws,
              uid,
              roomId,
              groupId,
              receivedTyping: [],
              receivedGroupSignals: [],
              crossRoomLeaks: 0,
            };
            ws.on('message', (raw) => {
              try {
                const data = JSON.parse(raw.toString());
                if (data.type === 'typing') {
                  if (data.conversationId !== roomId) entry.crossRoomLeaks += 1;
                  else entry.receivedTyping.push({ ...data, receivedAt: performance.now() });
                } else if (data.type === 'group_signal') {
                  if (data.groupCallId !== groupId) entry.crossRoomLeaks += 1;
                  else entry.receivedGroupSignals.push({ ...data, receivedAt: performance.now() });
                }
              } catch {
                // Ignore
              }
            });
            ws.send(JSON.stringify({ type: 'join', conversationId: roomId }));
            ws.send(JSON.stringify({ type: 'join_group_call', groupCallId: groupId }));
            clients.push(entry);
            if (!roomMap.has(roomId)) roomMap.set(roomId, []);
            roomMap.get(roomId).push(entry);
          })
        );
      }
      await Promise.all(wave);
    }

    await new Promise((r) => setTimeout(r, 120));

    const statsMid = hub.stats();
    assert.equal(statsMid.connections, TOTAL_CLIENTS);
    assert.equal(statsMid.conversationRooms, TOTAL_ROOMS);
    assert.equal(statsMid.groupCallRooms, TOTAL_ROOMS);

    const sentTypingAt = new Map();
    const sentGroupAt = new Map();
    for (let r = 0; r < TOTAL_ROOMS; r++) {
      const roomId = `load_conv_${r}`;
      const sender = roomMap.get(roomId)[0];
      sentTypingAt.set(roomId, performance.now());
      sender.ws.send(
        JSON.stringify({
          type: 'typing',
          conversationId: roomId,
          displayName: `Tester ${r}`,
          isTyping: true,
        })
      );
      sentGroupAt.set(sender.groupId, performance.now());
      sender.ws.send(
        JSON.stringify({
          type: 'group_signal',
          groupCallId: sender.groupId,
          signalType: 'offer',
          signalPayload: { type: 'offer', sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n' },
        })
      );
    }

    const expectedDeliveriesPerType = TOTAL_ROOMS * (CLIENTS_PER_ROOM - 1);
    const waitDeadline = Date.now() + 5000;
    while (Date.now() < waitDeadline) {
      let typingTotal = 0;
      let groupTotal = 0;
      for (const c of clients) {
        typingTotal += c.receivedTyping.length;
        groupTotal += c.receivedGroupSignals.length;
      }
      if (typingTotal >= expectedDeliveriesPerType && groupTotal >= expectedDeliveriesPerType) {
        break;
      }
      await new Promise((r) => setTimeout(r, 20));
    }

    const typingLatencies = [];
    const groupLatencies = [];
    let totalLeaks = 0;
    let totalTypingDeliveries = 0;
    let totalGroupDeliveries = 0;

    for (const c of clients) {
      totalLeaks += c.crossRoomLeaks;
      totalTypingDeliveries += c.receivedTyping.length;
      totalGroupDeliveries += c.receivedGroupSignals.length;
      for (const ev of c.receivedTyping) {
        const t0 = sentTypingAt.get(ev.conversationId);
        if (t0 !== undefined) typingLatencies.push(Math.max(0, ev.receivedAt - t0));
      }
      for (const ev of c.receivedGroupSignals) {
        const t0 = sentGroupAt.get(ev.groupCallId);
        if (t0 !== undefined) groupLatencies.push(Math.max(0, ev.receivedAt - t0));
      }
    }

    assert.equal(totalLeaks, 0, `Detected ${totalLeaks} cross-room leaks`);
    assert.equal(totalTypingDeliveries, expectedDeliveriesPerType);
    assert.equal(totalGroupDeliveries, expectedDeliveriesPerType);

    await Promise.all(
      clients.map(
        (c) =>
          new Promise((resolve) => {
            if (c.ws.readyState === WebSocket.CLOSED) return resolve();
            c.ws.once('close', resolve);
            c.ws.close(1000, 'load_test_done');
          })
      )
    );
    await new Promise((r) => setTimeout(r, 80));

    const statsAfter = hub.stats();
    assert.equal(statsAfter.connections, 0, 'Expected 0 lingering WS connections in WsRoomHub');
    assert.equal(statsAfter.conversationRooms, 0, 'Expected 0 lingering conversationRooms');
    assert.equal(statsAfter.groupCallRooms, 0, 'Expected 0 lingering groupCallRooms');

    const rssAfterMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
    const typingStats = statsMs(typingLatencies);
    const groupStats = statsMs(groupLatencies);
    console.log(
      `   PASS: ${TOTAL_CLIENTS} WS clients across ${TOTAL_ROOMS} rooms | 0 cross-room leaks | 100% delivery (${totalTypingDeliveries}/${expectedDeliveriesPerType}) | typing p95=${typingStats.p95Ms}ms | group-signal p95=${groupStats.p95Ms}ms | RSS delta=${Math.max(0, rssAfterMb - rssBeforeMb)}MB`
    );
    return { typingStats, groupStats, totalClients: TOTAL_CLIENTS, totalRooms: TOTAL_ROOMS };
  } finally {
    hub.shutdown();
    wss.close();
    server.close();
  }
}

function runScaleInfraUnitTests() {
  console.log('\n[2/5] Resp2StreamParser, DailyUserQuotaGuard & Optional Env Fallback Tests...');

  // A. Fragmented RESP2 stream with CRLF embedded inside a JSON bulk string
  const parser = new Resp2StreamParser(64 * 1024);
  const envelopeJson = JSON.stringify({
    originId: 'node-a',
    targetType: 'conversation',
    targetId: 'conv_1',
    payload: { type: 'chat_ping', note: 'line1\r\nline2\r\n$3\r\nfake' },
  });
  const byteLen = Buffer.byteLength(envelopeJson, 'utf8');
  const channel = 'prunelle:ws:bus:v1';
  const rawResp = Buffer.from(
    `*3\r\n$7\r\nmessage\r\n$${Buffer.byteLength(channel)}\r\n${channel}\r\n$${byteLen}\r\n${envelopeJson}\r\n+PONG\r\n`,
    'utf8'
  );

  const decoded = [];
  for (let offset = 0; offset < rawResp.length; offset += 7) {
    const chunk = rawResp.subarray(offset, Math.min(rawResp.length, offset + 7));
    decoded.push(...parser.push(chunk));
  }
  assert.equal(decoded.length, 2);
  assert.equal(decoded[0][0], 'message');
  assert.equal(decoded[0][1], 'prunelle:ws:bus:v1');
  const parsedEnv = JSON.parse(decoded[0][2]);
  assert.equal(parsedEnv.payload.note, 'line1\r\nline2\r\n$3\r\nfake');
  assert.equal(decoded[1], 'PONG');

  // B. DailyUserQuotaGuard bounded daily enforcement
  const quota = new DailyUserQuotaGuard(3, 100);
  assert.equal(quota.consume('u_alpha').allowed, true);
  assert.equal(quota.consume('u_alpha').allowed, true);
  const third = quota.consume('u_alpha');
  assert.equal(third.allowed, true);
  assert.equal(third.remaining, 0);
  const fourth = quota.consume('u_alpha');
  assert.equal(fourth.allowed, false);
  assert.equal(fourth.remaining, 0);
  // Independent user still has quota
  assert.equal(quota.consume('u_beta').allowed, true);

  // C. Optional TURN / REDIS env fallback safety
  const prevTurn = {
    urls: process.env.TURN_URLS,
    secret: process.env.TURN_SECRET,
    user: process.env.TURN_USERNAME,
    cred: process.env.TURN_CREDENTIAL,
    creds: process.env.TURN_CREDENTIALS,
  };
  try {
    delete process.env.TURN_URLS;
    delete process.env.TURN_SECRET;
    delete process.env.TURN_USERNAME;
    delete process.env.TURN_CREDENTIAL;
    delete process.env.TURN_CREDENTIALS;
    const emptyIce = getIceServersConfig();
    assert.equal(isTurnConfigured(), false);
    assert.equal(emptyIce.iceServers.length, 1);

    process.env.TURN_URLS = 'not_a_url, http://invalid, turn:relay.example.org:3478';
    process.env.TURN_USERNAME = 'u_test';
    process.env.TURN_CREDENTIALS = 'p_test';
    const aliasIce = getIceServersConfig();
    assert.equal(isTurnConfigured(), true);
    assert.equal(aliasIce.iceServers.length, 2);
    assert.deepEqual(aliasIce.iceServers[1].urls, ['turn:relay.example.org:3478']);
    assert.equal(aliasIce.iceServers[1].username, 'u_test');
    assert.equal(aliasIce.iceServers[1].credential, 'p_test');
  } finally {
    if (prevTurn.urls !== undefined) process.env.TURN_URLS = prevTurn.urls;
    else delete process.env.TURN_URLS;
    if (prevTurn.secret !== undefined) process.env.TURN_SECRET = prevTurn.secret;
    else delete process.env.TURN_SECRET;
    if (prevTurn.user !== undefined) process.env.TURN_USERNAME = prevTurn.user;
    else delete process.env.TURN_USERNAME;
    if (prevTurn.cred !== undefined) process.env.TURN_CREDENTIAL = prevTurn.cred;
    else delete process.env.TURN_CREDENTIAL;
    if (prevTurn.creds !== undefined) process.env.TURN_CREDENTIALS = prevTurn.creds;
    else delete process.env.TURN_CREDENTIALS;
  }

  const memBus = new DistributedBus('');
  assert.equal(memBus.getMode(), 'memory');
  let delivered = 0;
  memBus.onEnvelope(() => {
    delivered += 1;
  });
  memBus.publish({ targetType: 'user', targetId: 'u1', payload: { type: 'ping' } });
  assert.equal(delivered, 1);
  memBus.close();

  const badBus = new DistributedBus('invalid-redis-url');
  assert.equal(badBus.getMode(), 'memory-fallback');
  badBus.close();

  const unreachableTlsBus = new DistributedBus('rediss://user:pass@127.0.0.1:6399');
  assert.equal(unreachableTlsBus.getMode(), 'memory-fallback');
  unreachableTlsBus.close();

  console.log(
    '   PASS: Byte-exact RESP2 parser (fragmented TCP + embedded CRLF) | DailyUserQuotaGuard | Optional TURN & Redis fallback verified'
  );
}

async function runHttpConcurrencyAndGzipTest() {
  const TOTAL_REQUESTS = 420;
  console.log(`\n[3/5] Live HTTP Concurrency Burst (${TOTAL_REQUESTS} reqs), Gzip, Manifest & Rate Limiter Test...`);

  const latencies = [];
  let server5xx = 0;
  let okCount = 0;

  const batchSize = 70;
  const startedAt = performance.now();
  for (let offset = 0; offset < TOTAL_REQUESTS; offset += batchSize) {
    const batch = [];
    for (let i = 0; i < batchSize; i++) {
      const idx = offset + i;
      const endpoint =
        idx % 3 === 0 ? '/api/health' : idx % 3 === 1 ? '/api/ready' : '/api/rtc/ice-servers';
      const clientIp = `10.10.${Math.floor(idx / 250)}.${(idx % 250) + 1}`;
      batch.push(
        (async () => {
          const t0 = performance.now();
          const res = await fetch(`${BASE_HTTP}${endpoint}`, {
            headers: {
              'X-Forwarded-For': clientIp,
              'Accept-Encoding': 'gzip',
            },
          });
          await res.arrayBuffer();
          latencies.push(performance.now() - t0);
          if (res.status >= 500) server5xx += 1;
          if (res.ok) okCount += 1;
        })()
      );
    }
    await Promise.all(batch);
  }
  const elapsedSec = (performance.now() - startedAt) / 1000;
  const rps = Math.round((TOTAL_REQUESTS / elapsedSec) * 10) / 10;

  assert.equal(server5xx, 0, `Detected ${server5xx} 5xx responses under burst load`);
  assert.equal(okCount, TOTAL_REQUESTS, `Expected ${TOTAL_REQUESTS} 200 OK responses, got ${okCount}`);

  const gzipRes = await fetch(`${BASE_HTTP}/__/firebase/init.json`, {
    headers: { 'Accept-Encoding': 'gzip' },
  });
  assert.equal(gzipRes.status, 200);
  const initJsonText = await gzipRes.text();
  assert.ok(JSON.parse(initJsonText).projectId, 'Expected valid Firebase init JSON');

  const swManifestRes = await fetch(`${BASE_HTTP}/api/sw-precache-manifest`);
  assert.equal(swManifestRes.status, 200);
  const swManifest = await swManifestRes.json();
  assert.ok(Array.isArray(swManifest.assets), 'Expected assets array in /api/sw-precache-manifest');

  const attackerIp = `198.51.100.${Math.floor(Math.random() * 200) + 10}`;
  let got429 = false;
  let retryAfterHeader = null;
  let rateLimitHeader = null;
  for (let i = 0; i < 55; i++) {
    const r = await fetch(`${BASE_HTTP}/api/lia/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': attackerIp,
      },
      body: JSON.stringify({}),
    });
    if (r.status === 429) {
      got429 = true;
      retryAfterHeader = r.headers.get('retry-after');
      rateLimitHeader = r.headers.get('x-ratelimit-limit');
      const body = await r.json();
      assert.equal(body.code, 'RATE_LIMIT_EXCEEDED');
      break;
    }
  }
  assert.ok(got429, 'Expected 429 RATE_LIMIT_EXCEEDED when single IP exceeds /api/lia burst limit');
  assert.ok(Number(retryAfterHeader) >= 1, 'Expected valid Retry-After header on 429');
  assert.equal(rateLimitHeader, '45', 'Expected X-RateLimit-Limit: 45 on /api/lia/*');

  const healthBypass = await fetch(`${BASE_HTTP}/api/health`, {
    headers: { 'X-Forwarded-For': attackerIp },
  });
  assert.equal(healthBypass.status, 200, 'Health probe must bypass rate limiter');

  const httpStats = statsMs(latencies);
  console.log(
    `   PASS: ${okCount}/${TOTAL_REQUESTS} HTTP OK | 0 5xx | throughput=${rps} req/s | p95=${httpStats.p95Ms}ms | 429 burst guard active (Retry-After=${retryAfterHeader}s)`
  );
  return { httpStats, rps };
}

async function runSecurityPenetrationTests() {
  console.log('\n[4/5] Live Security, Auth Enforcement & Firestore Rules Audit...');

  const healthBefore = await (await fetch(`${BASE_HTTP}/api/health`)).json();
  const baselineWsConnections = healthBefore.ws?.connections ?? 0;

  // A. Every protected AI/BluwUp/Signaling REST endpoint must reject unauthenticated & forged callers with 401
  const protectedEndpoints = [
    { method: 'POST', path: '/api/lia/chat', body: { message: 'hello' } },
    { method: 'POST', path: '/api/lia/tts', body: { text: 'hello' } },
    { method: 'POST', path: '/api/lia/board', body: { prompt: 'hello' } },
    { method: 'POST', path: '/api/lia/video', body: { prompt: 'hello' } },
    { method: 'POST', path: '/api/vision/analyze', body: { mode: 'identify' } },
    { method: 'POST', path: '/api/bluwup/upload', body: {} },
    { method: 'POST', path: '/api/bluwup/analyze', body: { sourceType: 'link', linkUrl: 'https://example.com/v.mp4' } },
    { method: 'POST', path: '/api/bluwup/ask', body: { contextId: 'x', question: 'test' } },
    { method: 'POST', path: '/api/ai/transcribe', body: { audioBase64: 'AA==' } },
    { method: 'POST', path: '/api/ai/translate', body: { text: 'bonjour', targetLang: 'en' } },
    { method: 'POST', path: '/api/ai/chat-assist', body: { mode: 'reply', messages: [] } },
    { method: 'GET', path: '/api/music/search?q=lofi' },
    { method: 'POST', path: '/api/realtime/notify', body: { recipientId: 'victim', notification: { id: 'n1', title: 'x', body: 'y' } } },
    { method: 'POST', path: '/api/calls/signal', body: { targetUid: 'victim', callId: 'c1', signalType: 'ice', payload: {} } },
  ];

  for (const ep of protectedEndpoints) {
    const res = await fetch(`${BASE_HTTP}${ep.path}`, {
      method: ep.method,
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': `198.18.0.${Math.floor(Math.random() * 200) + 1}`,
        Authorization: 'Bearer forged.jwt.token',
      },
      ...(ep.body ? { body: JSON.stringify(ep.body) } : {}),
    });
    assert.equal(res.status, 401, `Expected 401 on unauthenticated ${ep.method} ${ep.path}, got ${res.status}`);
  }

  // B. /ws auth enforcement: forged idToken AND missing idToken must close with 4001
  for (const casePayload of [
    {
      name: 'forged_token',
      msg: {
        type: 'auth',
        uid: 'forged_user',
        idToken: 'eyJhbGciOiJSUzI1NiIsImtpZCI6ImZha2UifQ.eyJzdWIiOiJmb3JnZWRfdXNlciJ9.invalidsig',
      },
      expectedCode: 'INVALID_TOKEN',
    },
    {
      name: 'missing_token',
      msg: { type: 'auth', uid: 'spoofed_uid_without_token' },
      expectedCode: 'TOKEN_REQUIRED',
    },
  ]) {
    const res = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`${BASE_WS}/ws`);
      let authErrCode = null;
      const timer = setTimeout(() => reject(new Error(`WS ${casePayload.name} timed out`)), 6000);
      ws.on('open', () => ws.send(JSON.stringify(casePayload.msg)));
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'auth_error') authErrCode = msg.code;
      });
      ws.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code, authErrCode });
      });
    });
    assert.equal(res.code, 4001, `${casePayload.name} must close /ws with 4001`);
    assert.equal(res.authErrCode, casePayload.expectedCode);
  }

  // C. /ws unauthenticated room/signal mutations must be rejected with AUTH_REQUIRED
  const unauthMutationRes = await new Promise((resolve, reject) => {
    const ws = new WebSocket(`${BASE_WS}/ws`);
    const errors = [];
    const timer = setTimeout(() => reject(new Error('WS unauth mutation test timed out')), 5000);
    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'join', conversationId: 'conv_secret' }));
      ws.send(JSON.stringify({ type: 'typing', conversationId: 'conv_secret', isTyping: true }));
      ws.send(JSON.stringify({ type: 'group_signal', groupCallId: 'gc_secret', signalType: 'offer', signalPayload: {} }));
      setTimeout(() => ws.close(1000, 'done'), 180);
    });
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if ((msg.type === 'error' || msg.type === 'auth_error') && msg.code) {
        errors.push(msg.code);
      }
    });
    ws.on('close', () => {
      clearTimeout(timer);
      resolve(errors);
    });
  });
  assert.equal(unauthMutationRes.length, 3, 'All 3 unauthenticated /ws mutation frames must be rejected');
  assert.ok(unauthMutationRes.every((c) => c === 'AUTH_REQUIRED'));

  // D. /ws/lia-live start without verified idToken must emit auth_error and close 4001
  const liaLiveClose = await new Promise((resolve, reject) => {
    const ws = new WebSocket(`${BASE_WS}/ws/lia-live`);
    let gotErr = false;
    const timer = setTimeout(() => reject(new Error('/ws/lia-live auth test timed out')), 6000);
    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'start', config: { voice: 'Kore' } }));
    });
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'error' || msg.type === 'auth_error') gotErr = true;
    });
    ws.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, gotErr });
    });
  });
  assert.equal(liaLiveClose.code, 4001, 'Unauthenticated /ws/lia-live start must close 4001');
  assert.equal(liaLiveClose.gotErr, true);

  // E. WebSocket maxPayload > 64KB rejection check
  const bigPayloadClose = await new Promise((resolve, reject) => {
    const ws = new WebSocket(`${BASE_WS}/ws`);
    const timer = setTimeout(() => reject(new Error('WS maxPayload test timed out')), 5000);
    ws.on('open', () => ws.send('x'.repeat(90 * 1024)));
    ws.on('close', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
    ws.on('error', () => {});
  });
  assert.ok(bigPayloadClose === 1009 || bigPayloadClose === 1006, `Expected 1009/1006 on >64KB, got ${bigPayloadClose}`);

  // F. WebSocket flood guard (>60 frames in 5s closes with 1008)
  const floodCloseCode = await new Promise((resolve, reject) => {
    const ws = new WebSocket(`${BASE_WS}/ws`);
    const timer = setTimeout(() => reject(new Error('WS flood test timed out')), 5000);
    ws.on('open', () => {
      for (let i = 0; i < 65; i++) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping' }));
        }
      }
    });
    ws.on('close', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
  assert.equal(floodCloseCode, 1008, `Expected WS flood close code 1008, got ${floodCloseCode}`);

  // G. Security Headers & Iframe Compatibility Check
  const secRes = await fetch(`${BASE_HTTP}/api/health`);
  assert.equal(secRes.headers.get('x-powered-by'), null, 'X-Powered-By must be disabled');
  assert.equal(secRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(secRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.equal(secRes.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
  assert.equal(secRes.headers.get('x-frame-options'), null, 'X-Frame-Options must stay unset for AI Studio iframe');

  // H. Verify no leaked rooms or lingering sockets on live server beyond pre-existing baseline
  await new Promise((r) => setTimeout(r, 100));
  const healthAfter = await (await fetch(`${BASE_HTTP}/api/health`)).json();
  assert.ok(
    healthAfter.ws.connections <= baselineWsConnections,
    `Expected <= ${baselineWsConnections} WS connections after security tests, got ${healthAfter.ws.connections}`
  );
  assert.equal(healthAfter.ws.conversationRooms, 0, 'Expected 0 unauthenticated conversationRooms on live server');
  assert.equal(healthAfter.ws.groupCallRooms, 0, 'Expected 0 unauthenticated groupCallRooms on live server');

  // I. Firestore Security Rules ESLint validation
  execSync('npx eslint firestore.rules', { stdio: 'pipe' });

  console.log(
    `   PASS: 14 protected REST endpoints -> 401 | /ws & /ws/lia-live strict JWT auth -> 4001 | WS maxPayload (1009) & flood (1008) | Security headers & firestore.rules ESLint = 0 errors`
  );
}

function runClientIntegrityAudit() {
  console.log('\n[5/5] Client Integrity, Encryption, Bluw Up & Infra Config Audit...');
  const root = process.cwd();

  const chatWindowSrc = fs.readFileSync(path.join(root, 'src/components/chat/ChatWindow.tsx'), 'utf8');
  assert.ok(chatWindowSrc.includes("orderBy('createdAt', 'desc')"));
  assert.ok(!chatWindowSrc.includes("orderBy('createdAt', 'asc')"));
  assert.ok(chatWindowSrc.includes('startAfter('));
  assert.ok(!chatWindowSrc.includes('new WebSocket('));

  const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  assert.ok(appSrc.includes("import('./components/lia/LiaAssistant')"), 'LiaAssistant must be lazy-loaded');
  assert.ok(appSrc.includes('getDevicePerfProfile'), 'App must use adaptive hardware profile');

  const vaultSrc = fs.readFileSync(path.join(root, 'src/components/vault/PersonalVault.tsx'), 'utf8');
  assert.ok(vaultSrc.includes('encryptVaultItemPayload'), 'PersonalVault must encrypt secrets client-side with AES-GCM');
  assert.ok(vaultSrc.includes('decryptVaultItemPayload'), 'PersonalVault must decrypt secrets client-side');

  const secStudioSrc = fs.readFileSync(path.join(root, 'src/components/settings/SecurityPrivacyStudio.tsx'), 'utf8');
  assert.ok(secStudioSrc.includes('exportE2eeKeyBackup'), 'SecurityPrivacyStudio must support E2EE key backup');
  assert.ok(secStudioSrc.includes('importE2eeKeyBackup'), 'SecurityPrivacyStudio must support E2EE key restore');

  const bluwUpSrc = fs.readFileSync(path.join(root, 'src/components/vision/PrunelleVision.tsx'), 'utf8');
  assert.ok(bluwUpSrc.includes('/api/bluwup/upload'), 'Bluw Up UI must use streaming upload endpoint');
  assert.ok(bluwUpSrc.includes('/api/bluwup/analyze'), 'Bluw Up UI must use real /api/bluwup/analyze');
  assert.ok(bluwUpSrc.includes('/api/bluwup/ask'), 'Bluw Up UI must support follow-up Q&A');

  const indexesJson = JSON.parse(fs.readFileSync(path.join(root, 'firestore.indexes.json'), 'utf8'));
  assert.ok(Array.isArray(indexesJson.indexes) && indexesJson.indexes.length >= 20);
  assert.ok(fs.existsSync(path.join(root, 'storage.rules')), 'storage.rules template must exist');
  assert.ok(fs.existsSync(path.join(root, 'firebase.json')), 'firebase.json must exist');

  console.log(
    `   PASS: Lazy LIA chunking | Vault AES-GCM + E2EE key backup | Bluw Up streaming/Q&A | ${indexesJson.indexes.length} Firestore indexes + storage.rules + firebase.json verified`
  );
}

async function main() {
  console.log('=== PRUNELLE Scale, Security & Performance Suite ===');
  await waitForServerReady();
  const wsMetrics = await runInProcessShardedLoadTest();
  runScaleInfraUnitTests();
  const httpMetrics = await runHttpConcurrencyAndGzipTest();
  await runSecurityPenetrationTests();
  runClientIntegrityAudit();

  const iceRes = await (await fetch(`${BASE_HTTP}/api/rtc/ice-servers`)).json();
  assert.ok(Array.isArray(iceRes.iceServers) && iceRes.iceServers.length >= 1);

  const finalHealth = await (await fetch(`${BASE_HTTP}/api/health`)).json();
  assert.equal(finalHealth.rtc?.stunReady, true);
  assert.ok(['memory', 'memory-fallback', 'redis'].includes(finalHealth.ws?.busMode));

  console.log('\n=== SUMMARY METRICS ===');
  console.log(
    JSON.stringify(
      {
        status: 'ALL_TESTS_PASSED',
        ws: wsMetrics,
        http: httpMetrics,
        serverHealth: {
          memoryRssMb: finalHealth.memoryRssMb,
          heapUsedMb: finalHealth.heapUsedMb,
          eventLoopLag: finalHealth.eventLoopLag,
          circuitBreaker: finalHealth.circuitBreaker,
          activeWsConnections: finalHealth.ws.connections,
          busMode: finalHealth.ws.busMode,
          rtc: finalHealth.rtc,
        },
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error('\nSCALE & SECURITY SUITE FAILED:', err);
  process.exit(1);
});
