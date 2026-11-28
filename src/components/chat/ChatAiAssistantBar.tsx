import React, { useState } from 'react';
import {
  FileText,
  Loader2,
  PenLine,
  Search,
  Sparkles,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import { authFetch } from '../../lib/apiClient';
import type { ChatMessage } from '../../types/prunelle';

interface ChatAiAssistantBarProps {
  open: boolean;
  onClose: () => void;
  conversationTitle: string;
  currentUid: string;
  userName?: string;
  messages: ChatMessage[];
  onInsertDraft: (text: string) => void;
}

export function ChatAiAssistantBar({
  open,
  onClose,
  conversationTitle,
  currentUid,
  userName = 'Utilisateur',
  messages,
  onInsertDraft,
}: ChatAiAssistantBarProps) {
  const [activeAction, setActiveAction] = useState<
    'summarize' | 'smart_replies' | 'draft' | 'search_highlights' | 'ask'
  >('summarize');
  const [promptInput, setPromptInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultText, setResultText] = useState('');
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [highlights, setHighlights] = useState<string[]>([]);

  if (!open) return null;

  const recentContext = messages
    .filter((m) => !m.deleted && !m.encrypted)
    .slice(-40)
    .map((m) => ({
      sender: m.senderId === currentUid ? 'Moi' : m.senderName,
      text: m.transcript ? `[Vocal] ${m.transcript}` : m.text || `[${m.type}]`,
    }));

  const runAssist = async (
    action: 'summarize' | 'smart_replies' | 'draft' | 'search_highlights' | 'ask',
    customPrompt?: string
  ) => {
    setActiveAction(action);
    setError(null);
    setLoading(true);
    try {
      const promptValue = (customPrompt ?? promptInput).trim();
      const res = await authFetch('/api/ai/chat-assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          userName,
          messages: recentContext,
          query: action === 'search_highlights' ? promptValue || conversationTitle : '',
          prompt: promptValue,
        }),
      });
      const data = (await res.json()) as {
        summary?: string;
        answer?: string;
        draft?: string;
        smartReplies?: string[];
        highlights?: string[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Assistant indisponible.');
      const resolvedText =
        action === 'summarize'
          ? data.summary || data.answer || ''
          : action === 'draft'
          ? data.draft || data.answer || ''
          : data.answer || data.summary || '';
      setResultText(String(resolvedText));
      setSuggestions(Array.isArray(data.smartReplies) ? data.smartReplies : []);
      setHighlights(Array.isArray(data.highlights) ? data.highlights : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur LIA en discussion.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative z-20 bg-white/98 dark:bg-[#17151C]/98 border-b border-black/8 dark:border-white/10 px-3 sm:px-5 py-3 space-y-2.5 shadow-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
          <span className="text-xs font-bold tracking-tight">
            LIA PRUNELLE dans la discussion
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 text-[#6E6474]"
          aria-label="Fermer l'assistant IA"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
        <button
          type="button"
          onClick={() => runAssist('summarize')}
          disabled={loading}
          className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap ${
            activeAction === 'summarize'
              ? 'bg-[#6B2D5C] text-white'
              : 'bg-[#F2EEF3] dark:bg-[#231F2A] text-[#5C5361] dark:text-[#CFC8D6]'
          }`}
        >
          <FileText className="w-3.5 h-3.5" />
          <span>Résumer le fil</span>
        </button>
        <button
          type="button"
          onClick={() => runAssist('smart_replies')}
          disabled={loading}
          className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap ${
            activeAction === 'smart_replies'
              ? 'bg-[#6B2D5C] text-white'
              : 'bg-[#F2EEF3] dark:bg-[#231F2A] text-[#5C5361] dark:text-[#CFC8D6]'
          }`}
        >
          <Zap className="w-3.5 h-3.5" />
          <span>Réponses suggérées</span>
        </button>
        <button
          type="button"
          onClick={() => runAssist('search_highlights')}
          disabled={loading}
          className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap ${
            activeAction === 'search_highlights'
              ? 'bg-[#6B2D5C] text-white'
              : 'bg-[#F2EEF3] dark:bg-[#231F2A] text-[#5C5361] dark:text-[#CFC8D6]'
          }`}
        >
          <Search className="w-3.5 h-3.5" />
          <span>Décisions & dates clés</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveAction('draft')}
          className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap ${
            activeAction === 'draft'
              ? 'bg-[#6B2D5C] text-white'
              : 'bg-[#F2EEF3] dark:bg-[#231F2A] text-[#5C5361] dark:text-[#CFC8D6]'
          }`}
        >
          <PenLine className="w-3.5 h-3.5" />
          <span>Aide à la rédaction</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveAction('ask')}
          className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap ${
            activeAction === 'ask'
              ? 'bg-[#6B2D5C] text-white'
              : 'bg-[#F2EEF3] dark:bg-[#231F2A] text-[#5C5361] dark:text-[#CFC8D6]'
          }`}
        >
          <Wand2 className="w-3.5 h-3.5" />
          <span>Question</span>
        </button>
      </div>

      {(activeAction === 'draft' || activeAction === 'ask') && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!promptInput.trim()) return;
            void runAssist(activeAction, promptInput.trim());
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            placeholder={
              activeAction === 'draft'
                ? 'Ex : Propose un rendez-vous demain matin de façon chaleureuse...'
                : 'Posez une question sur cette conversation...'
            }
            className="flex-1 min-w-0 min-h-[36px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
          />
          <button
            type="submit"
            disabled={loading || !promptInput.trim()}
            className="min-h-[36px] px-3.5 rounded-xl bg-[#6B2D5C] text-white text-xs font-semibold disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Lancer'}
          </button>
        </form>
      )}

      {error && (
        <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
      )}

      {loading && (
        <div className="flex items-center gap-2 text-xs text-[#6B2D5C] dark:text-[#DFB5D5] py-1">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>LIA analyse la conversation...</span>
        </div>
      )}

      {!loading && resultText && (
        <div className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 space-y-2 max-h-44 overflow-y-auto">
          <p className="text-xs whitespace-pre-wrap leading-relaxed">{resultText}</p>
          {activeAction === 'draft' && (
            <button
              type="button"
              onClick={() => {
                onInsertDraft(resultText);
                onClose();
              }}
              className="px-3 py-1.5 rounded-lg bg-[#6B2D5C] text-white text-[11px] font-semibold"
            >
              Insérer ce brouillon dans le message
            </button>
          )}
        </div>
      )}

      {!loading && highlights.length > 0 && (
        <ul className="space-y-1 text-xs text-[#4C4352] dark:text-[#CFC8D6] pl-1">
          {highlights.map((h, i) => (
            <li key={i} className="flex items-start gap-1.5">
              <span className="text-[#6B2D5C] dark:text-[#DFB5D5] font-bold">•</span>
              <span>{h}</span>
            </li>
          ))}
        </ul>
      )}

      {!loading && suggestions.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {suggestions.map((s, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => {
                onInsertDraft(s);
                onClose();
              }}
              className="px-3 py-1.5 rounded-xl bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] text-xs font-medium hover:opacity-90 text-left"
            >
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
