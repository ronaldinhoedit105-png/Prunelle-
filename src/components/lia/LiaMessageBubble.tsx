import React, { useEffect, useState } from 'react';
import {
  FileText,
  LayoutGrid,
  Loader2,
  Maximize2,
  Pause,
  Play,
  Share2,
  Sparkles,
  X,
} from 'lucide-react';
import { formatTimestamp } from '../../lib/firebase';
import { LIA_VOICES } from '../../lib/liaPersonas';
import type { LiaBoardPayload, LiaMessage } from '../../types/prunelle';

function formatVoiceSec(sec?: number): string {
  const s = Math.max(1, Math.round(sec || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? '0' : ''}${rem}`;
}

function renderInlineFormatting(text: string, isUser: boolean): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-bold">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className={`px-1.5 py-0.5 rounded font-mono text-[0.92em] ${
            isUser
              ? 'bg-white/20 text-white'
              : 'bg-[#F2EEF3] dark:bg-[#251F2E] text-[#6B2D5C] dark:text-[#DFB5D5]'
          }`}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function FormattedPedagogicalText({
  text,
  isUser,
}: {
  text: string;
  isUser: boolean;
}) {
  if (!text) return null;
  if (isUser) {
    return <p className="whitespace-pre-wrap leading-[1.65]">{text}</p>;
  }

  const lines = text.split('\n');
  const blocks: React.ReactNode[] = [];
  let idx = 0;

  while (idx < lines.length) {
    const rawLine = lines[idx];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      idx += 1;
      continue;
    }

    // Markdown table block
    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      const tableLines: string[] = [];
      while (idx < lines.length && lines[idx].trim().startsWith('|') && lines[idx].trim().endsWith('|')) {
        tableLines.push(lines[idx].trim());
        idx += 1;
      }
      const rows = tableLines
        .filter((l) => !/^\|[\s:-]+\|$/.test(l.replace(/\|[\s:-]+/g, '|---')))
        .map((l) =>
          l
            .slice(1, -1)
            .split('|')
            .map((cell) => cell.trim())
        );

      if (rows.length > 0) {
        const [header, ...bodyRows] = rows;
        blocks.push(
          <div key={`tbl_${idx}`} className="overflow-x-auto my-2 rounded-xl border border-black/10 dark:border-white/10">
            <table className="w-full text-left text-sm border-collapse">
              <thead className="bg-[#F5F2F7] dark:bg-[#221C2A]">
                <tr>
                  {header.map((cell, cIdx) => (
                    <th key={cIdx} className="px-3 py-2 font-semibold border-b border-black/10 dark:border-white/10">
                      {renderInlineFormatting(cell, false)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {bodyRows.map((row, rIdx) => (
                  <tr key={rIdx} className="border-t border-black/6 dark:border-white/8">
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} className="px-3 py-2 align-top">
                        {renderInlineFormatting(cell, false)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
        continue;
      }
    }

    // Headings
    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      blocks.push(
        <h4
          key={`hd_${idx}`}
          className="font-display font-bold text-base sm:text-[17px] text-[#6B2D5C] dark:text-[#DFB5D5] pt-1"
        >
          {renderInlineFormatting(headingMatch[2], false)}
        </h4>
      );
      idx += 1;
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (idx < lines.length && /^[-*•]\s+/.test(lines[idx].trim())) {
        items.push(lines[idx].trim().replace(/^[-*•]\s+/, ''));
        idx += 1;
      }
      blocks.push(
        <ul key={`ul_${idx}`} className="list-disc pl-5 space-y-1.5 leading-[1.65]">
          {items.map((item, liIdx) => (
            <li key={liIdx}>{renderInlineFormatting(item, false)}</li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (idx < lines.length && /^\d+[.)]\s+/.test(lines[idx].trim())) {
        items.push(lines[idx].trim().replace(/^\d+[.)]\s+/, ''));
        idx += 1;
      }
      blocks.push(
        <ol key={`ol_${idx}`} className="list-decimal pl-5 space-y-1.5 leading-[1.65]">
          {items.map((item, liIdx) => (
            <li key={liIdx}>{renderInlineFormatting(item, false)}</li>
          ))}
        </ol>
      );
      continue;
    }

    // Standard paragraph
    blocks.push(
      <p key={`p_${idx}`} className="whitespace-pre-wrap leading-[1.65]">
        {renderInlineFormatting(rawLine, false)}
      </p>
    );
    idx += 1;
  }

  return <div className="space-y-2">{blocks}</div>;
}

interface LiaMessageBubbleProps {
  msg: LiaMessage;
  isPlaying: boolean;
  isLoadingAudio: boolean;
  progressRatio: number;
  transcriptOpen: boolean;
  onTogglePlayVoice: (msg: LiaMessage) => void;
  onToggleTranscript: (msgId: string) => void;
  onShareText: (text: string) => void;
  onOpenBoard?: (board: LiaBoardPayload, autoNarrate?: boolean) => void;
  onGenerateBoardForMessage?: (msg: LiaMessage) => void;
  registerRef: (msgId: string, el: HTMLDivElement | null) => void;
}

export const LiaMessageBubble = React.memo(function LiaMessageBubble({
  msg,
  isPlaying,
  isLoadingAudio,
  progressRatio,
  transcriptOpen,
  onTogglePlayVoice,
  onToggleTranscript,
  onShareText,
  onOpenBoard,
  onGenerateBoardForMessage,
  registerRef,
}: LiaMessageBubbleProps) {
  const [imageLightboxOpen, setImageLightboxOpen] = useState(false);
  const isUser = msg.role === 'user';
  const isVoice = msg.messageType === 'voice';
  const canSuggestBoard =
    !isUser && !msg.board && Boolean(onGenerateBoardForMessage) && msg.text.length > 90;

  useEffect(() => {
    if (!imageLightboxOpen) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setImageLightboxOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [imageLightboxOpen]);

  return (
    <div
      ref={(el) => registerRef(msg.id, el)}
      className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
    >
      <div
        className={`max-w-[95%] sm:max-w-[88%] lg:max-w-[84%] rounded-2xl px-4 sm:px-5 py-4 text-[15.5px] sm:text-[16.5px] leading-[1.65] space-y-3 ${
          isUser
            ? 'bg-[#6B2D5C] text-white rounded-br-sm'
            : 'bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 text-[#171419] dark:text-[#F4F1F6] rounded-bl-sm'
        }`}
      >
        {msg.imageUrl && (
          <div className="relative group inline-block">
            <img
              src={msg.imageUrl}
              alt="Image analysée"
              loading="lazy"
              onClick={() => setImageLightboxOpen(true)}
              className="max-h-[380px] sm:max-h-[460px] w-auto rounded-xl object-contain cursor-zoom-in border border-black/10 dark:border-white/10"
            />
            <button
              type="button"
              onClick={() => setImageLightboxOpen(true)}
              className="absolute bottom-2 right-2 min-h-[34px] px-2.5 rounded-lg bg-black/75 text-white text-xs font-medium flex items-center gap-1.5 opacity-90 hover:opacity-100"
              title="Agrandir l’image en plein écran"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span>Agrandir</span>
            </button>
          </div>
        )}

        {isVoice ? (
          <div className="space-y-2 min-w-[240px]">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => onTogglePlayVoice(msg)}
                disabled={isLoadingAudio}
                className={`w-11 h-11 rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-95 ${
                  isUser
                    ? 'bg-white/20 hover:bg-white/30 text-white'
                    : 'bg-[#6B2D5C] hover:bg-[#5A244D] text-white'
                }`}
                aria-label={isPlaying ? 'Mettre en pause' : 'Écouter le message vocal'}
              >
                {isLoadingAudio ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : isPlaying ? (
                  <Pause className="w-4 h-4" />
                ) : (
                  <Play className="w-4 h-4 ml-0.5" />
                )}
              </button>

              <div className="flex-1 min-w-0 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs font-medium">
                  <span className={isUser ? 'text-white/95' : 'text-[#6B2D5C] dark:text-[#DFB5D5]'}>
                    {isUser
                      ? 'Votre message vocal'
                      : `Réponse vocale · ${
                          LIA_VOICES.find((v) => v.id === msg.voiceName)?.shortName ||
                          msg.voiceName ||
                          'LIA'
                        }`}
                  </span>
                  <span className="font-mono-tabular opacity-75">
                    {formatVoiceSec(msg.voiceDuration)}
                  </span>
                </div>
                <div
                  className={`h-2 w-full rounded-full overflow-hidden ${
                    isUser ? 'bg-white/25' : 'bg-[#EFE6ED] dark:bg-[#2A2333]'
                  }`}
                >
                  <div
                    className={`h-full transition-all duration-100 ${
                      isUser ? 'bg-white' : 'bg-[#6B2D5C] dark:bg-[#DFB5D5]'
                    }`}
                    style={{
                      width: `${Math.max(isPlaying ? 12 : 0, Math.round(progressRatio * 100))}%`,
                    }}
                  />
                </div>
              </div>
            </div>

            {!isUser && msg.speechStyle && (
              <p className="text-[11px] text-[#7D7383] dark:text-[#8E8495] italic">
                Intonation adaptée : {msg.speechStyle}
              </p>
            )}

            {msg.text && msg.text !== 'Message vocal' && (
              <div className="pt-0.5">
                <button
                  type="button"
                  onClick={() => onToggleTranscript(msg.id)}
                  className={`text-xs font-medium flex items-center gap-1 hover:underline ${
                    isUser ? 'text-white/85' : 'text-[#6E6474] dark:text-[#9A91A1]'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>
                    {transcriptOpen ? 'Masquer la transcription' : 'Voir la transcription'}
                  </span>
                </button>
                {transcriptOpen && (
                  <div className="mt-2 text-sm leading-[1.6] opacity-95 border-l-2 border-current/25 pl-3">
                    <FormattedPedagogicalText text={msg.text} isUser={isUser} />
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <FormattedPedagogicalText text={msg.text} isUser={isUser} />
        )}

        {!isUser && msg.board && onOpenBoard && (
          <div className="p-3.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-[#6B2D5C]/25 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 space-y-0.5">
                <p className="text-xs font-semibold text-[#6B2D5C] dark:text-[#DFB5D5] flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Tableau Intelligent · {msg.board.steps.length} étapes
                    {msg.board.detectedLevel ? ` · ${msg.board.detectedLevel}` : ''}
                  </span>
                </p>
                <p className="text-sm font-bold">{msg.board.title}</p>
                <p className="text-xs sm:text-[13px] text-[#6E6474] dark:text-[#9A91A1] leading-relaxed">
                  {msg.board.summary}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => onOpenBoard(msg.board!, false)}
                className="min-h-[40px] px-3.5 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <LayoutGrid className="w-4 h-4" />
                <span>Ouvrir en grand</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenBoard(msg.board!, true)}
                className="min-h-[40px] px-3.5 rounded-xl border border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5 text-xs font-medium flex items-center gap-1.5"
              >
                <Play className="w-3.5 h-3.5 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                <span>Écouter étape par étape</span>
              </button>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-3 pt-1 flex-wrap">
          <span
            className={`text-[11px] font-mono-tabular ${
              isUser ? 'text-white/75' : 'text-[#7D7383] dark:text-[#8E8495]'
            }`}
          >
            {formatTimestamp(msg.createdAt)}
          </span>
          {!isUser && (
            <div className="flex items-center gap-3.5 flex-wrap">
              {canSuggestBoard && (
                <button
                  type="button"
                  onClick={() => onGenerateBoardForMessage?.(msg)}
                  className="text-xs font-medium text-[#6B2D5C] dark:text-[#DFB5D5] flex items-center gap-1 hover:underline"
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>Illustrer au Tableau</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onShareText(msg.text)}
                className="text-xs font-medium text-[#6B2D5C] dark:text-[#DFB5D5] flex items-center gap-1 hover:underline"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>Envoyer en discussion</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {imageLightboxOpen && msg.imageUrl && (
        <div
          className="fixed inset-0 z-[80] bg-black/92 flex flex-col items-center justify-center p-3 sm:p-6"
          onClick={() => setImageLightboxOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Inspection de l’image en plein écran"
        >
          <div className="w-full max-w-5xl flex items-center justify-between pb-3 text-white">
            <span className="text-sm font-semibold">Aperçu plein écran</span>
            <button
              type="button"
              onClick={() => setImageLightboxOpen(false)}
              className="min-h-[44px] min-w-[44px] rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center"
              aria-label="Fermer l’aperçu plein écran"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <img
            src={msg.imageUrl}
            alt="Image analysée en plein écran"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[82vh] max-w-full rounded-xl object-contain"
          />
        </div>
      )}
    </div>
  );
});
