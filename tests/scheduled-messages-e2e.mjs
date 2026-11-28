import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  deriveDeliveredMessageId,
  ScheduledMessagesService,
} from '../server/scheduledMessagesService.ts';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function runUnitAndPersistenceTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prunelle-sched-test-'));
  const dispatched = [];

  try {
    const svc = new ScheduledMessagesService({
      dataDir: tmpDir,
      autoStart: false,
      onDueDispatch: (item) => {
        dispatched.push(item);
      },
    });

    // 1. Reject past schedule timestamp
    assert.throws(
      () =>
        svc.upsertScheduledMessage('user_a', {
          id: 'sched_past',
          conversationId: 'conv_1',
          participantIds: ['user_a', 'user_b'],
          senderName: 'Alice',
          text: 'Test passé',
          scheduledForMs: Date.now() - 5000,
          timezone: 'Europe/Paris',
        }),
      /futur/i
    );

    // 2. Create valid future scheduled message with DST timezone & E2EE metadata
    const futureMs = Date.now() + 60_000;
    const created = svc.upsertScheduledMessage('user_a', {
      id: 'sched_future_1',
      conversationId: 'conv_1',
      conversationTitle: 'Bob',
      participantIds: ['user_a', 'user_b'],
      senderName: 'Alice',
      text: 'Bonjour programmé !',
      encrypted: true,
      iv: 'abc123iv',
      scheduledForMs: futureMs,
      timezone: 'Europe/Paris',
    });

    assert.equal(created.status, 'pending');
    assert.equal(created.timezone, 'Europe/Paris');
    assert.equal(created.encrypted, true);
    assert.equal(created.deliveredMessageId, deriveDeliveredMessageId('sched_future_1'));
    assert.equal(created.deliveredMessageId, 'msg_sched_sched_future_1');

    // 3. Edit text & reschedule
    const newFutureMs = Date.now() + 120_000;
    const edited = svc.updateScheduledMessage('user_a', 'sched_future_1', {
      text: 'Bonjour modifié (DST)',
      encrypted: false,
      scheduledForMs: newFutureMs,
      timezone: 'America/New_York',
    });
    assert.equal(edited.text, 'Bonjour modifié (DST)');
    assert.equal(edited.timezone, 'America/New_York');
    assert.equal(edited.scheduledForMs, Math.round(newFutureMs));

    // 4. Create second message & cancel it (cancelled messages must NEVER dispatch)
    svc.upsertScheduledMessage('user_a', {
      id: 'sched_cancel_1',
      conversationId: 'conv_1',
      participantIds: ['user_a', 'user_b'],
      senderName: 'Alice',
      text: 'Ne doit pas partir',
      scheduledForMs: Date.now() + 30_000,
      timezone: 'UTC',
    });
    const cancelled = svc.cancelScheduledMessage('user_a', 'sched_cancel_1');
    assert.equal(cancelled.status, 'cancelled');

    // Editing a cancelled message must fail
    assert.throws(
      () =>
        svc.updateScheduledMessage('user_a', 'sched_cancel_1', {
          text: 'Tentative edition annulée',
        }),
      /annulé/i
    );

    // 5. Persistence across server restart (simulate process reboot from DATA_DIR)
    svc.shutdown();
    const svcRebooted = new ScheduledMessagesService({
      dataDir: tmpDir,
      autoStart: false,
      onDueDispatch: (item) => {
        dispatched.push(item);
      },
    });
    const loaded = svcRebooted.listScheduledMessages('user_a');
    assert.equal(loaded.length, 2);
    assert.equal(loaded.find((x) => x.id === 'sched_future_1')?.text, 'Bonjour modifié (DST)');

    // 6. Trigger due tick past newFutureMs -> only sched_future_1 dispatches (not cancelled!)
    const dueBatch = await svcRebooted.tickDueMessages(newFutureMs + 1000);
    assert.equal(dueBatch.length, 1);
    assert.equal(dueBatch[0].id, 'sched_future_1');
    assert.equal(dueBatch[0].status, 'due_ready');
    assert.equal(dispatched.length, 1);

    // Immediate tick before 15s rebroadcast cooldown should NOT spam duplicate dispatch
    const dueBatchCooldown = await svcRebooted.tickDueMessages(newFutureMs + 2000);
    assert.equal(dueBatchCooldown.length, 0);

    // 7. Idempotent ack-sent prevents any duplicate dispatch forever
    const ack1 = svcRebooted.ackSentScheduledMessage('user_a', 'sched_future_1');
    assert.equal(ack1.alreadySent, false);
    assert.equal(ack1.item.status, 'sent');

    const ack2 = svcRebooted.ackSentScheduledMessage('user_a', 'sched_future_1');
    assert.equal(ack2.alreadySent, true);
    assert.equal(ack2.item.status, 'sent');

    // Tick after 'sent' never dispatches again
    const dueAfterSent = await svcRebooted.tickDueMessages(newFutureMs + 60_000);
    assert.equal(dueAfterSent.length, 0);

    // Cannot edit or cancel an already-sent message
    assert.throws(
      () =>
        svcRebooted.updateScheduledMessage('user_a', 'sched_future_1', {
          text: 'Edit apres envoi',
        }),
      /déjà été envoyé/i
    );
    assert.throws(
      () => svcRebooted.cancelScheduledMessage('user_a', 'sched_future_1'),
      /déjà envoyé/i
    );

    // 8. Delete removes record cleanly
    assert.equal(svcRebooted.deleteScheduledMessage('user_a', 'sched_cancel_1'), true);
    assert.equal(svcRebooted.listScheduledMessages('user_a').length, 1);
    svcRebooted.shutdown();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function runLiveHttpAuthGuardTest() {
  const port = 3217;
  const baseUrl = `http://127.0.0.1:${port}`;
  const srv = spawn('node', ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: 'production', PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });

  try {
    const deadline = Date.now() + 15000;
    let healthy = false;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`${baseUrl}/api/health`);
        if (res.ok) {
          healthy = true;
          break;
        }
      } catch {
        // Wait
      }
      await sleep(150);
    }
    assert.equal(healthy, true, 'Server must boot for HTTP auth guard verification');

    const unauthGet = await fetch(`${baseUrl}/api/scheduled-messages`);
    assert.equal(unauthGet.status, 401, 'GET /api/scheduled-messages must require Firebase auth');

    const unauthPost = await fetch(`${baseUrl}/api/scheduled-messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'sched_x', conversationId: 'c1', text: 'hi', scheduledForMs: Date.now() + 60000 }),
    });
    assert.equal(unauthPost.status, 401, 'POST /api/scheduled-messages must require Firebase auth');
  } finally {
    if (srv.pid) {
      try {
        process.kill(-srv.pid, 'SIGTERM');
      } catch {
        // Ignore
      }
      await sleep(250);
      try {
        process.kill(-srv.pid, 'SIGKILL');
      } catch {
        // Ignore
      }
    }
  }
}

async function main() {
  await runUnitAndPersistenceTests();
  await runLiveHttpAuthGuardTest();
  console.log(
    JSON.stringify(
      {
        ok: true,
        checks: [
          'future_timestamp_validation',
          'timezone_dst_and_e2ee_metadata',
          'edit_and_reschedule',
          'cancel_blocks_dispatch',
          'disk_persistence_across_restart',
          'auto_dispatch_on_due_timestamp',
          'idempotent_ack_prevents_duplicates',
          'delete_scheduled_message',
          'http_api_requires_firebase_auth_401',
        ],
      },
      null,
      2
    )
  );
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
