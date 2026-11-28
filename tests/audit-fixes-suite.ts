import 'dotenv/config';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  WORLD_COUNTRIES,
  looksLikeEmail,
  validateAndFormatPhone,
} from '../src/lib/countries.ts';
import { compressStatusVideo, validateSelectedMediaFile } from '../src/lib/mediaUtils.ts';
import {
  deriveDeterministicMessageId,
  isOfflineFirestoreError,
} from '../src/lib/firestoreErrors.ts';

const execFileAsync = promisify(execFile);

function countryByIso(iso: string) {
  return WORLD_COUNTRIES.find((c) => c.iso === iso) || WORLD_COUNTRIES[0];
}

function testInternationalPhoneValidation() {
  console.log('[1/4] Testing international E.164 phone validation (+243, +33, +1, 00...)...');

  const cdCountry = countryByIso('CD');
  const usCountry = countryByIso('US');

  const cd = validateAndFormatPhone(cdCountry, '0812345678');
  assert.equal(cd.isValid, true, 'DRC +243 number should be valid');
  assert.equal(cd.e164, '+243812345678');

  const fr = validateAndFormatPhone(cdCountry, '0033 6 12 34 56 78');
  assert.equal(fr.isValid, true, '0033 prefix should normalize to +33');
  assert.equal(fr.e164, '+33612345678');

  const us = validateAndFormatPhone(usCountry, '+1 415 555 2671');
  assert.equal(us.isValid, true, 'US +1 number should be valid');
  assert.equal(us.e164, '+14155552671');

  assert.equal(looksLikeEmail('user@example.com'), true, 'Email detection should catch @ addresses');
  const emailReject = validateAndFormatPhone(cdCountry, 'user@example.com');
  assert.equal(emailReject.isValid, false, 'Email addresses must be rejected for phone discovery');

  const shortReject = validateAndFormatPhone(cdCountry, '1234');
  assert.equal(shortReject.isValid, false, 'Too short phone input must be rejected');

  console.log('   PASS: International E.164 normalization & email rejection verified');
}

async function testMediaValidationAndFallbackRouting() {
  console.log('[2/4] Testing status media MIME/magic validation & server transcode fallback routing...');

  // 1. Reject 0-byte empty file
  const emptyFile = new File([], 'empty.mp4', { type: 'video/mp4' });
  const emptyRes = await validateSelectedMediaFile(emptyFile);
  assert.equal(emptyRes.ok, false, '0-byte file must be rejected cleanly');

  // 2. Reject random corrupted bytes when untyped / octet-stream
  const fakeFile = new File([new Uint8Array([0x01, 0x02, 0x03, 0x04, 0x05])], 'corrupt.bin', {
    type: 'application/octet-stream',
  });
  const fakeRes = await validateSelectedMediaFile(fakeFile);
  assert.equal(fakeRes.ok, false, 'Invalid non-media magic bytes must fail validation');

  // 3. Accept extensionless Android 3GP gallery file with application/octet-stream header
  const threeGpBytes = new Uint8Array([
    0x00, 0x00, 0x00, 0x14,
    0x66, 0x74, 0x79, 0x70, // ftyp
    0x33, 0x67, 0x70, 0x34, // 3gp4
    0x00, 0x00, 0x00, 0x00,
  ]);
  const androidGalleryClip = new File([threeGpBytes], '1000048219', {
    type: 'application/octet-stream',
  });
  const valid3gp = await validateSelectedMediaFile(androidGalleryClip);
  assert.equal(valid3gp.ok, true, 'Android 3GP ftyp bytes must validate as video/3gpp');
  assert.equal(valid3gp.mimeType, 'video/3gpp');
  assert.equal(valid3gp.kind, 'video');
  assert.equal(valid3gp.needsServerTranscode, true);

  // 4. Verify compressStatusVideo routes 3GP cleanly to server-side FFmpeg fallback without throwing conversion error
  const compResult = await compressStatusVideo(androidGalleryClip);
  assert.equal(
    compResult.needsServerTranscode,
    true,
    '3GP Android clip must trigger server-side FFmpeg normalization fallback cleanly'
  );
  assert.equal(compResult.blob, androidGalleryClip);

  // 5. Accept JPEG image untouched
  const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
  const photoFile = new File([jpegBytes], 'photo.jpg', { type: 'image/jpeg' });
  const validPhoto = await validateSelectedMediaFile(photoFile);
  assert.equal(validPhoto.ok, true);
  assert.equal(validPhoto.kind, 'image');

  console.log('   PASS: Status file validation & server FFmpeg fallback routing verified');
}

async function testRealFfmpegTranscodeAndPosterPipeline() {
  console.log('[3/4] Testing real /usr/bin/ffmpeg AVI/MPEG4 -> H.264 Baseline MP4 + poster JPEG...');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prunelle-ffmpeg-test-'));
  const rawAvi = path.join(tmpDir, 'sample.avi');
  const outMp4 = path.join(tmpDir, 'out.mp4');
  const outPoster = path.join(tmpDir, 'poster.jpg');

  try {
    // Generate synthetic 1.2s AVI (mpeg4) video + sine audio
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc=duration=1.2:size=640x360:rate=24',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=1.2',
        '-c:v',
        'mpeg4',
        '-c:a',
        'mp3',
        rawAvi,
      ],
      { timeout: 15_000 }
    );
    assert.ok(fs.existsSync(rawAvi) && fs.statSync(rawAvi).size > 1000, 'Synthetic AVI generated');

    // Run exact production transcode args
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-i',
        rawAvi,
        '-map',
        '0:v:0',
        '-map',
        '0:a?',
        '-sn',
        '-dn',
        '-t',
        '60',
        '-vf',
        "scale='min(720,iw)':-2",
        '-c:v',
        'libx264',
        '-profile:v',
        'baseline',
        '-level',
        '3.1',
        '-pix_fmt',
        'yuv420p',
        '-preset',
        'veryfast',
        '-crf',
        '26',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-ac',
        '2',
        '-movflags',
        '+faststart',
        outMp4,
      ],
      { timeout: 25_000 }
    );
    assert.ok(fs.existsSync(outMp4) && fs.statSync(outMp4).size > 1000, 'Transcoded MP4 must exist');

    const { stdout: probeJson } = await execFileAsync('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=format_name:stream=codec_type,codec_name,width,height',
      '-of',
      'json',
      outMp4,
    ]);
    const parsed = JSON.parse(probeJson) as {
      format?: { format_name?: string };
      streams?: Array<{ codec_type?: string; codec_name?: string; width?: number }>;
    };
    const vStream = parsed.streams?.find((s) => s.codec_type === 'video');
    const aStream = parsed.streams?.find((s) => s.codec_type === 'audio');
    assert.ok(parsed.format?.format_name?.includes('mp4'), 'Output container must be MP4');
    assert.equal(vStream?.codec_name, 'h264', 'Output video codec must be H.264');
    assert.equal(aStream?.codec_name, 'aac', 'Output audio codec must be AAC');

    await execFileAsync('ffmpeg', [
      '-y',
      '-ss',
      '0.3',
      '-i',
      outMp4,
      '-frames:v',
      '1',
      '-vf',
      "scale='min(480,iw)':-2",
      '-q:v',
      '4',
      outPoster,
    ]);
    assert.ok(fs.existsSync(outPoster) && fs.statSync(outPoster).size > 500, 'Poster JPEG extracted');
    console.log('   PASS: Real FFmpeg H.264/AAC MP4 transcode & JPEG poster extraction verified');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function testLiveServerRoutes() {
  console.log('[4/4] Testing live server endpoints on http://127.0.0.1:3000...');

  const healthRes = await fetch('http://127.0.0.1:3000/api/health');
  assert.equal(healthRes.status, 200);
  const health = (await healthRes.json()) as {
    ok: boolean;
    rtc?: { stunReady?: boolean };
    errors?: { total5xx?: number; unhandledRejections?: number; uncaughtExceptions?: number };
  };
  assert.equal(health.ok, true);
  assert.equal(health.rtc?.stunReady, true);
  assert.equal(typeof health.errors?.total5xx, 'number', '/api/health must expose error telemetry');
  assert.equal(typeof health.errors?.unhandledRejections, 'number');

  const phoneUnauth = await fetch('http://127.0.0.1:3000/api/contacts/phone-hash', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phoneNumber: '+243812345678' }),
  });
  assert.equal(phoneUnauth.status, 401, 'Unauthenticated phone-hash must return 401');

  const phoneInvalidToken = await fetch('http://127.0.0.1:3000/api/contacts/phone-hash', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer invalid.jwt.token',
    },
    body: JSON.stringify({ phoneNumber: '+243812345678' }),
  });
  assert.ok(
    phoneInvalidToken.status === 401 || phoneInvalidToken.status === 503,
    `Invalid JWT must return 401 or 503 (got ${phoneInvalidToken.status})`
  );

  const posterMissing = await fetch('http://127.0.0.1:3000/api/media/med_missing_0001/poster');
  assert.equal(posterMissing.status, 404, 'Missing media poster must return 404');

  const bluwupUnauth = await fetch('http://127.0.0.1:3000/api/bluwup/analyze', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream, application/json',
    },
    body: JSON.stringify({ sourceType: 'link', url: 'https://example.com/clip.mp4' }),
  });
  assert.equal(bluwupUnauth.status, 401, 'Unauthenticated Bluw Up analyze must return 401 fast');

  console.log('   PASS: Live HTTP contracts (/api/health, phone-hash, media/poster, bluwup) verified');
}

function testStabilityAndOfflineRecovery() {
  console.log('[5/5] Testing Firestore 10s timeout detection & deterministic message ID idempotency...');

  const timeoutErr = new Error(
    '@firebase/firestore: Firestore (13.3.0): Could not reach Cloud Firestore backend. Backend didn\'t respond within 10 seconds.'
  );
  assert.equal(
    isOfflineFirestoreError(timeoutErr),
    true,
    'Firestore 10s backend timeout must be classified as offline/transient recoverable error'
  );
  assert.equal(
    isOfflineFirestoreError({ code: 'deadline-exceeded', message: 'Request timed out' }),
    true
  );
  assert.equal(isOfflineFirestoreError({ code: 'permission-denied', message: 'Missing permissions' }), false);

  const idA = deriveDeterministicMessageId('outbox_abc123');
  const idB = deriveDeterministicMessageId('outbox_abc123');
  assert.equal(idA, idB, 'Deterministic message ID must remain identical across retries');
  assert.equal(idA, 'msg_outbox_abc123');

  console.log('   PASS: Firestore timeout classification & duplicate-free outbox IDs verified');
}

async function main() {
  console.log('=== PRUNELLE Deep Audit & Fixes Verification Suite ===');
  testInternationalPhoneValidation();
  await testMediaValidationAndFallbackRouting();
  await testRealFfmpegTranscodeAndPosterPipeline();
  await testLiveServerRoutes();
  testStabilityAndOfflineRecovery();
  console.log('AUDIT_FIXES_SUITE_PASSED');
  process.exit(0);
}

main().catch((err) => {
  console.error('AUDIT_FIXES_SUITE_FAILED:', err);
  process.exit(1);
});
