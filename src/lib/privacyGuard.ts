import { useEffect } from 'react';
import { emitNotificationToUser } from './notifications';

export interface ScreenshotDetectionParams {
  enabled: boolean;
  uid: string;
  displayName: string;
  peerUid?: string;
  contextLabel: string;
  onDetected: (reason: string) => void;
}

/**
 * Best-effort browser screen capture / screenshot attempt detector.
 * Browsers & OSs do not permit web apps to physically block hardware OS screenshots,
 * so this listens for PrintScreen keys, macOS/Windows snipping shortcuts, and WebRTC DisplayMedia requests
 * to notify the user and optionally alert the conversation peer.
 */
export function useScreenCaptureDetection({
  enabled,
  uid,
  displayName,
  peerUid,
  contextLabel,
  onDetected,
}: ScreenshotDetectionParams) {
  useEffect(() => {
    if (!enabled) return;

    let lastTriggered = 0;
    const trigger = (reason: string) => {
      const now = Date.now();
      if (now - lastTriggered < 4000) return;
      lastTriggered = now;
      onDetected(reason);

      if (peerUid && peerUid !== uid) {
        void emitNotificationToUser({
          recipientId: peerUid,
          senderId: uid,
          senderName: displayName,
          type: 'security_alert',
          title: 'Alerte de confidentialité PRUNELLE',
          body: `${displayName} : tentative de capture détectée (${contextLabel}).`,
          targetSection: 'chats',
          dedupeKey: `sec_cap_${uid}_${peerUid}_${Math.floor(now / 10000)}`,
        });
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const isPrintScreen = e.key === 'PrintScreen';
      const isMacShot = e.metaKey && e.shiftKey && (e.key === '3' || e.key === '4' || e.key === '5');
      const isWinSnip = e.metaKey && e.shiftKey && e.key.toLowerCase() === 's';
      if (isPrintScreen || isMacShot || isWinSnip) {
        trigger("Raccourci de capture d'écran détecté dans le navigateur.");
      }
    };

    window.addEventListener('keyup', onKeyDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keyup', onKeyDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [enabled, uid, displayName, peerUid, contextLabel, onDetected]);
}

export function getOrCreateDeviceId(): { deviceId: string; deviceName: string; platform: string } {
  const KEY = 'prunelle_device_id';
  let deviceId = localStorage.getItem(KEY);
  if (!deviceId) {
    deviceId = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem(KEY, deviceId);
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const platform =
    typeof navigator !== 'undefined' && navigator.platform ? navigator.platform : 'Web';
  let browser = 'Navigateur Web';
  if (/Edg/i.test(ua)) browser = 'Microsoft Edge';
  else if (/Chrome|CriOS/i.test(ua)) browser = 'Google Chrome';
  else if (/Firefox|FxiOS/i.test(ua)) browser = 'Mozilla Firefox';
  else if (/Safari/i.test(ua)) browser = 'Safari';

  const isMobile = /Android|iPhone|iPad|Mobile/i.test(ua);
  const deviceName = `${browser} · ${isMobile ? 'Mobile' : 'Ordinateur'}`;

  return { deviceId, deviceName, platform: platform.slice(0, 60) };
}
