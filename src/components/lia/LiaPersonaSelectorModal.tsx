import React, { useEffect, useRef, useState } from 'react';
import { Check, Loader2, Sparkles, Volume2, X } from 'lucide-react';
import type { LiaAvatarPersona, LiaVoiceName } from '../../types/prunelle';
import { LIA_PERSONAS, LIA_VOICES } from '../../lib/liaPersonas';
import { authFetch } from '../../lib/apiClient';
import type { VoiceTelemetryRef } from './LiaFocusParticles3D';
import { PrunelleRobotAvatar3D } from './PrunelleRobotAvatar3D';

interface LiaPersonaSelectorModalProps {
  open: boolean;
  initialPersona: LiaAvatarPersona;
  initialVoice: LiaVoiceName;
  lowRamMode?: boolean;
  canClose?: boolean;
  userName?: string;
  onConfirm: (persona: LiaAvatarPersona, voice: LiaVoiceName) => Promise<void> | void;
  onClose?: () => void;
}

export function LiaPersonaSelectorModal({
  open,
  initialPersona,
  initialVoice,
  lowRamMode = false,
  canClose = false,
  userName = 'toi',
  onConfirm,
  onClose,
}: LiaPersonaSelectorModalProps) {
  const [selectedPersona, setSelectedPersona] = useState<LiaAvatarPersona>(initialPersona);
  const [selectedVoice, setSelectedVoice] = useState<LiaVoiceName>(initialVoice);
  const [saving, setSaving] = useState(false);
  const [testingVoice, setTestingVoice] = useState<LiaAvatarPersona | null>(null);

  const femaleVoiceRef = useRef<VoiceTelemetryRef>({ level: 0, bass: 0, mid: 0, high: 0 });
  const maleVoiceRef = useRef<VoiceTelemetryRef>({ level: 0, bass: 0, mid: 0, high: 0 });
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (open) {
      setSelectedPersona(initialPersona);
      setSelectedVoice(initialVoice);
    }
  }, [open, initialPersona, initialVoice]);

  if (!open) return null;

  const stopSample = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = '';
      audioRef.current = null;
    }
    femaleVoiceRef.current = { level: 0, bass: 0, mid: 0, high: 0 };
    maleVoiceRef.current = { level: 0, bass: 0, mid: 0, high: 0 };
    setTestingVoice(null);
  };

  const handleSelectPersona = (persona: LiaAvatarPersona) => {
    setSelectedPersona(persona);
    const matchingVoices = LIA_VOICES.filter((v) => v.gender === persona);
    if (!matchingVoices.some((v) => v.id === selectedVoice)) {
      setSelectedVoice(LIA_PERSONAS[persona].defaultVoice);
    }
  };

  const handlePreview = async (persona: LiaAvatarPersona) => {
    stopSample();
    const targetVoice =
      LIA_VOICES.find((v) => v.id === selectedVoice && v.gender === persona)?.id ||
      LIA_PERSONAS[persona].defaultVoice;

    setTestingVoice(persona);
    const activeRef = persona === 'male' ? maleVoiceRef : femaleVoiceRef;
    const sampleText =
      persona === 'male'
        ? `Salut ${userName}, moi c'est Léo ! Je suis prêt à discuter de tout avec toi, sans prise de tête.`
        : `Salut ${userName}, moi c'est LIA ! Trop contente de te retrouver, on parle de tout ce que tu veux.`;

    try {
      const res = await authFetch('/api/lia/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: sampleText,
          voiceName: targetVoice,
          speechStyle: 'Warm, natural, cheerful French best-friend voice',
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.audioBase64) {
        stopSample();
        return;
      }
      const clean = String(data.audioBase64).includes(',')
        ? String(data.audioBase64).split(',')[1]
        : String(data.audioBase64);
      const bin = atob(clean);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: data.audioMimeType || 'audio/wav' });
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audioRef.current = audio;

      let step = 0;
      audio.onplay = () => {
        timerRef.current = window.setInterval(() => {
          step += 0.4;
          const env = 0.4 + 0.35 * Math.abs(Math.sin(step));
          activeRef.current = {
            level: env,
            bass: env * 0.7,
            mid: env * 1.1,
            high: 0.25 + 0.3 * Math.abs(Math.cos(step * 1.6)),
          };
        }, 50);
      };
      audio.onended = () => {
        URL.revokeObjectURL(url);
        stopSample();
      };
      audio.onerror = () => {
        URL.revokeObjectURL(url);
        stopSample();
      };
      await audio.play().catch(() => stopSample());
    } catch {
      stopSample();
    }
  };

  const handleConfirm = async () => {
    stopSample();
    setSaving(true);
    try {
      await onConfirm(selectedPersona, selectedVoice);
    } finally {
      setSaving(false);
    }
  };

  const voicesForSelected = LIA_VOICES.filter((v) => v.gender === selectedPersona);

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
      <div className="w-full max-w-2xl bg-white dark:bg-[#141219] border border-black/10 dark:border-white/12 rounded-3xl shadow-2xl overflow-hidden my-auto">
        <div className="px-5 sm:px-6 pt-5 pb-4 border-b border-black/6 dark:border-white/8 flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#6B2D5C] dark:text-[#DFB5D5]">
              <Sparkles className="w-3.5 h-3.5" />
              <span>CHOIX DE TON COMPAGNON LIA PRUNELLE</span>
            </div>
            <h2 className="font-display text-lg sm:text-xl font-bold text-[#171419] dark:text-white">
              Choisis la personnalité de LIA
            </h2>
            <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
              Tu pourras changer d’avatar et de voix à tout moment dans les Réglages.
            </p>
          </div>
          {canClose && onClose && (
            <button
              type="button"
              onClick={() => {
                stopSample();
                onClose();
              }}
              className="p-2 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 text-[#6E6474]"
              aria-label="Fermer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="p-5 sm:p-6 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {(['female', 'male'] as LiaAvatarPersona[]).map((id) => {
              const info = LIA_PERSONAS[id];
              const isSelected = selectedPersona === id;
              const isTesting = testingVoice === id;
              const refToUse = id === 'male' ? maleVoiceRef : femaleVoiceRef;

              return (
                <div
                  key={id}
                  onClick={() => handleSelectPersona(id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSelectPersona(id);
                    }
                  }}
                  className={`rounded-2xl border-2 overflow-hidden transition-all cursor-pointer flex flex-col ${
                    isSelected
                      ? id === 'male'
                        ? 'border-[#2563EB] ring-2 ring-[#2563EB]/25 bg-[#F4F8FF] dark:bg-[#121A2B]'
                        : 'border-[#6B2D5C] ring-2 ring-[#6B2D5C]/25 bg-[#FBF6FA] dark:bg-[#1E1422]'
                      : 'border-black/8 dark:border-white/10 hover:border-black/20 dark:hover:border-white/25'
                  }`}
                >
                  <div className="relative h-44 bg-[#110C18]">
                    <PrunelleRobotAvatar3D
                      persona={id}
                      phase={isTesting ? 'speaking' : 'idle'}
                      expression={isSelected ? 'happy' : 'neutral'}
                      voiceRef={refToUse}
                      compact
                      lowRamMode={lowRamMode}
                    />
                    {isSelected && (
                      <div
                        className={`absolute top-2.5 right-2.5 w-7 h-7 rounded-full flex items-center justify-center shadow-md ${info.badgeBgClass}`}
                      >
                        <Check className="w-4 h-4" />
                      </div>
                    )}
                  </div>

                  <div className="p-3.5 space-y-2 flex-1 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-display text-sm font-bold text-[#171419] dark:text-white">
                          {info.title}
                        </h3>
                        <span className="text-[11px] font-medium text-[#6E6474] dark:text-[#9A91A1]">
                          {info.tagline}
                        </span>
                      </div>
                      <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] mt-1 leading-relaxed">
                        {info.description}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSelectPersona(id);
                        void handlePreview(id);
                      }}
                      className="min-h-[34px] w-full px-3 rounded-xl border border-black/10 dark:border-white/12 text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-black/5 dark:hover:bg-white/5"
                    >
                      {isTesting ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Volume2 className="w-3.5 h-3.5" />
                      )}
                      <span>{isTesting ? 'Écoute en cours...' : `Entendre ${info.shortName}`}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-[#4C4352] dark:text-[#CBC3D1]">
              Voix naturelle associée à {LIA_PERSONAS[selectedPersona].title} :
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {voicesForSelected.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setSelectedVoice(v.id)}
                  className={`p-2.5 rounded-xl border text-left transition-colors ${
                    selectedVoice === v.id
                      ? 'border-[#6B2D5C] dark:border-[#DFB5D5] bg-[#F3EAF1] dark:bg-[#261B2A]'
                      : 'border-black/8 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5'
                  }`}
                >
                  <p className="text-xs font-semibold">{v.shortName}</p>
                  <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">{v.styleLabel}</p>
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            {canClose && onClose && (
              <button
                type="button"
                onClick={() => {
                  stopSample();
                  onClose();
                }}
                className="min-h-[42px] px-4 rounded-xl border border-black/10 dark:border-white/12 text-xs font-medium"
              >
                Annuler
              </button>
            )}
            <button
              type="button"
              disabled={saving}
              onClick={handleConfirm}
              className={`min-h-[42px] px-5 rounded-xl text-white text-xs font-semibold flex items-center gap-2 disabled:opacity-60 ${
                selectedPersona === 'male'
                  ? 'bg-[#1E4B8F] hover:bg-[#173B73]'
                  : 'bg-[#6B2D5C] hover:bg-[#5A244D]'
              }`}
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              <span>Commencer avec {LIA_PERSONAS[selectedPersona].title}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
