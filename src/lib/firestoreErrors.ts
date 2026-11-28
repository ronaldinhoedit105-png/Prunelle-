/**
 * Pure, runtime-agnostic Firestore transient/offline error classification and
 * deterministic message ID derivation utilities.
 */

export function isOfflineFirestoreError(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (!error) return false;
  if (typeof error === 'string') {
    const lower = error.toLowerCase();
    return (
      lower.includes('client is offline') ||
      lower.includes('did not respond') ||
      lower.includes('10 seconds') ||
      lower.includes('could not reach') ||
      lower.includes('unavailable') ||
      lower.includes('timeout') ||
      lower.includes('network')
    );
  }
  if (typeof error !== 'object') return false;
  const code = 'code' in error ? String((error as { code?: unknown }).code || '').toLowerCase() : '';
  const msg = 'message' in error ? String((error as { message?: unknown }).message || '').toLowerCase() : '';
  return (
    code === 'unavailable' ||
    code === 'failed-precondition' ||
    code === 'deadline-exceeded' ||
    code === 'aborted' ||
    msg.includes('client is offline') ||
    msg.includes('network') ||
    msg.includes('unavailable') ||
    msg.includes('deadline-exceeded') ||
    msg.includes('did not respond') ||
    msg.includes('10 seconds') ||
    msg.includes('could not reach') ||
    msg.includes('timeout') ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror')
  );
}

export function deriveDeterministicMessageId(localId: string): string {
  const sanitized = (localId || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/^_+/, '')
    .slice(0, 118);
  const core = sanitized || `fb_${Date.now().toString(36)}`;
  return (core.startsWith('msg_') ? core : `msg_${core}`).slice(0, 128);
}
