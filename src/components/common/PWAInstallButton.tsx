import React, { useState } from 'react';
import { CheckCircle2, Download, Smartphone } from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall';

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { canPromptInstall, isInstalled, isIos, isAndroid, promptInstall } = usePWAInstall();
  const [hintOpen, setHintOpen] = useState(false);

  if (isInstalled) {
    if (compact) return null;
    return (
      <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 rounded-xl px-3.5 py-2.5">
        <CheckCircle2 className="w-4 h-4 shrink-0" />
        <span>PRUNELLE est déjà installée en application autonome sur cet appareil.</span>
      </div>
    );
  }

  const handleInstall = async () => {
    if (canPromptInstall) {
      const outcome = await promptInstall();
      if (outcome !== 'accepted') {
        setHintOpen(true);
      }
      return;
    }
    setHintOpen((v) => !v);
  };

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={handleInstall}
        className={
          compact
            ? 'w-full min-h-[40px] px-4 py-2 rounded-xl border border-black/10 dark:border-white/10 text-xs font-medium text-[#5C5361] dark:text-[#C5BCCB] hover:bg-black/5 dark:hover:bg-white/5 transition-colors flex items-center justify-center gap-2'
            : 'min-h-[42px] px-4 py-2 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-semibold transition-colors flex items-center gap-2'
        }
      >
        {canPromptInstall ? (
          <Download className="w-4 h-4 shrink-0" />
        ) : (
          <Smartphone className="w-4 h-4 shrink-0" />
        )}
        <span>
          {canPromptInstall
            ? "Installer l'application PRUNELLE"
            : isAndroid
            ? 'Installer PRUNELLE sur Android'
            : isIos
            ? 'Installer PRUNELLE sur iPhone / iPad'
            : 'Installer PRUNELLE sur cet appareil'}
        </span>
      </button>

      {hintOpen && (
        <div className="text-[11px] text-[#5C5361] dark:text-[#A9A0AE] bg-[#FAF9FA] dark:bg-[#100E14] border border-black/8 dark:border-white/10 rounded-xl p-3 leading-relaxed">
          {isIos ? (
            <span>
              Dans Safari, touchez l’icône <strong>Partager</strong> en bas puis{' '}
              <strong>Sur l’écran d’accueil</strong> pour installer PRUNELLE comme une application.
            </span>
          ) : isAndroid ? (
            <span>
              Dans Chrome Android, ouvrez le menu <strong>⋮</strong> en haut à droite puis sélectionnez{' '}
              <strong>Installer l’application</strong> ou <strong>Ajouter à l’écran d’accueil</strong>.
            </span>
          ) : (
            <span>
              Ouvrez PRUNELLE dans Chrome ou Edge et utilisez l’icône d’installation dans la barre d’adresse pour l’installer en mode autonome.
            </span>
          )}
        </div>
      )}
    </div>
  );
}
