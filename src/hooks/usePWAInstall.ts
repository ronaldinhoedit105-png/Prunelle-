import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

let deferredPromptGlobal: BeforeInstallPromptEvent | null = null;

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPromptGlobal = e as BeforeInstallPromptEvent;
    window.dispatchEvent(new CustomEvent('prunelle:pwa-prompt-available'));
  });
}

export function usePWAInstall() {
  const [canPromptInstall, setCanPromptInstall] = useState<boolean>(() =>
    Boolean(deferredPromptGlobal)
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.matchMedia?.('(display-mode: standalone)').matches ||
      Boolean((navigator as { standalone?: boolean }).standalone)
    );
  });

  const isIos =
    typeof navigator !== 'undefined' &&
    /iPad|iPhone|iPod/.test(navigator.userAgent || '') &&
    !(window as unknown as { MSStream?: unknown }).MSStream;

  const isAndroid =
    typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '');

  useEffect(() => {
    const syncPrompt = () => setCanPromptInstall(Boolean(deferredPromptGlobal));
    const onInstalled = () => {
      deferredPromptGlobal = null;
      setCanPromptInstall(false);
      setIsInstalled(true);
    };
    const mq = window.matchMedia?.('(display-mode: standalone)');
    const onDisplayMode = (e: MediaQueryListEvent) => {
      if (e.matches) setIsInstalled(true);
    };

    window.addEventListener('prunelle:pwa-prompt-available', syncPrompt);
    window.addEventListener('appinstalled', onInstalled);
    mq?.addEventListener?.('change', onDisplayMode);

    return () => {
      window.removeEventListener('prunelle:pwa-prompt-available', syncPrompt);
      window.removeEventListener('appinstalled', onInstalled);
      mq?.removeEventListener?.('change', onDisplayMode);
    };
  }, []);

  const promptInstall = useCallback(async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    if (!deferredPromptGlobal) return 'unavailable';
    try {
      await deferredPromptGlobal.prompt();
      const choice = await deferredPromptGlobal.userChoice;
      deferredPromptGlobal = null;
      setCanPromptInstall(false);
      if (choice.outcome === 'accepted') {
        setIsInstalled(true);
      }
      return choice.outcome;
    } catch {
      return 'unavailable';
    }
  }, []);

  return {
    canPromptInstall,
    isInstalled,
    isIos,
    isAndroid,
    promptInstall,
  };
}
