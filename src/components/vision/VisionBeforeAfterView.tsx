import React, { useMemo } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  ArrowRight,
  CheckCircle2,
  Clock,
  GitCompare,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { formatRelativeDay } from '../../lib/firebase';
import type { PrunelleVisionAnalysis, PrunelleVisionReport } from '../../types/prunelle';

interface VisionBeforeAfterViewProps {
  analyses: PrunelleVisionAnalysis[];
  beforeId: string;
  afterId: string;
  onChangeBefore: (id: string) => void;
  onChangeAfter: (id: string) => void;
  onSwapVersions: () => void;
  onOpenSingleReport: (item: PrunelleVisionAnalysis) => void;
}

function parseReport(item?: PrunelleVisionAnalysis): PrunelleVisionReport | null {
  if (!item) return null;
  try {
    return JSON.parse(item.reportJson) as PrunelleVisionReport;
  } catch {
    return null;
  }
}

function tokenizeWords(text: string): Set<string> {
  const stopWords = new Set([
    'dans', 'avec', 'pour', 'plus', 'moins', 'vous', 'votre', 'cette', 'sont',
    'une', 'des', 'les', 'aux', 'par', 'sur', 'est', 'que', 'qui', 'afin',
  ]);
  const tokens = (text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !stopWords.has(w));
  return new Set(tokens);
}

function areSimilarRecommendations(a: string, b: string): boolean {
  const setA = tokenizeWords(a);
  const setB = tokenizeWords(b);
  if (setA.size === 0 || setB.size === 0) return false;
  let shared = 0;
  setA.forEach((w) => {
    if (setB.has(w)) shared += 1;
  });
  const ratio = shared / Math.min(setA.size, setB.size);
  return ratio >= 0.45;
}

export function VisionBeforeAfterView({
  analyses,
  beforeId,
  afterId,
  onChangeBefore,
  onChangeAfter,
  onSwapVersions,
  onOpenSingleReport,
}: VisionBeforeAfterViewProps) {
  const beforeItem = analyses.find((a) => a.id === beforeId);
  const afterItem = analyses.find((a) => a.id === afterId);
  const beforeReport = useMemo(() => parseReport(beforeItem), [beforeItem]);
  const afterReport = useMemo(() => parseReport(afterItem), [afterItem]);

  const recommendationDiff = useMemo(() => {
    const prevImps = beforeReport?.improvements || [];
    const nextImps = afterReport?.improvements || [];

    const beforeAnnotated = prevImps.map((text) => {
      const stillPresent = nextImps.some((n) => areSimilarRecommendations(text, n));
      return {
        text,
        status: stillPresent ? ('persisting' as const) : ('resolved' as const),
      };
    });

    const afterAnnotated = nextImps.map((text) => {
      const fromBefore = prevImps.some((p) => areSimilarRecommendations(p, text));
      return {
        text,
        status: fromBefore ? ('persisting' as const) : ('new' as const),
      };
    });

    const resolvedCount = beforeAnnotated.filter((x) => x.status === 'resolved').length;
    const persistingCount = afterAnnotated.filter((x) => x.status === 'persisting').length;
    const newCount = afterAnnotated.filter((x) => x.status === 'new').length;

    return { beforeAnnotated, afterAnnotated, resolvedCount, persistingCount, newCount };
  }, [beforeReport, afterReport]);

  if (analyses.length < 2) {
    return (
      <div className="bg-white dark:bg-[#121819] border border-black/8 dark:border-white/10 rounded-2xl p-8 text-center space-y-3">
        <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 mx-auto flex items-center justify-center">
          <GitCompare className="w-6 h-6 text-emerald-700 dark:text-emerald-400" />
        </div>
        <h3 className="font-display text-base font-bold">
          Comparaison Avant / Après indisponible
        </h3>
        <p className="text-xs sm:text-sm text-[#5F6F6C] dark:text-[#8A9D99] max-w-md mx-auto leading-relaxed">
          Analysez au moins deux versions d’une vidéo dans PRUNELLE VISION pour comparer visuellement l’évolution des scores et des recommandations d’amélioration.
        </p>
      </div>
    );
  }

  const scoreDelta =
    beforeReport && afterReport
      ? afterReport.overallScore - beforeReport.overallScore
      : 0;

  return (
    <div className="bg-white dark:bg-[#121819] border border-black/8 dark:border-white/10 rounded-2xl p-5 sm:p-6 space-y-5">
      {/* Header & Version Pickers */}
      <div className="space-y-3 pb-4 border-b border-black/6 dark:border-white/8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base sm:text-lg font-bold flex items-center gap-2">
              <GitCompare className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
              <span>Comparaison visuelle Avant / Après</span>
            </h2>
            <p className="text-xs text-[#5F6F6C] dark:text-[#8A9D99]">
              Comparez les recommandations et progrès entre deux versions d’une même vidéo.
            </p>
          </div>
          <button
            type="button"
            onClick={onSwapVersions}
            className="min-h-[34px] px-3 rounded-xl border border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5 text-xs font-medium flex items-center gap-1.5"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            <span>Inverser A / B</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="p-3 rounded-xl bg-[#F4F8F7] dark:bg-[#0D1314] border border-black/6 dark:border-white/8 space-y-1.5">
            <label className="block text-[10px] font-bold uppercase tracking-wider text-[#5A6B68] dark:text-[#8FA39F]">
              Version Avant (v1)
            </label>
            <select
              value={beforeId}
              onChange={(e) => onChangeBefore(e.target.value)}
              className="w-full min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-[#121819] border border-black/10 dark:border-white/10 text-xs font-medium"
            >
              {analyses.map((a) => (
                <option key={a.id} value={a.id}>
                  [{a.overallScore}/100] {a.title} ({formatRelativeDay(a.createdAt)})
                </option>
              ))}
            </select>
          </div>

          <div className="p-3 rounded-xl bg-[#EEF6F4] dark:bg-[#10211E] border border-emerald-600/25 space-y-1.5">
            <label className="block text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
              Version Après (v2)
            </label>
            <select
              value={afterId}
              onChange={(e) => onChangeAfter(e.target.value)}
              className="w-full min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-[#121819] border border-emerald-600/30 text-xs font-medium"
            >
              {analyses.map((a) => (
                <option key={a.id} value={a.id}>
                  [{a.overallScore}/100] {a.title} ({formatRelativeDay(a.createdAt)})
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {beforeId === afterId ? (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>Sélectionnez deux analyses différentes pour afficher le comparatif Avant / Après.</span>
        </div>
      ) : beforeItem && afterItem && beforeReport && afterReport ? (
        <>
          {/* Score Progression Visual Comparison */}
          <div className="grid grid-cols-1 md:grid-cols-11 gap-3 items-center p-4 rounded-2xl bg-[#F4F8F7] dark:bg-[#0D1314] border border-black/6 dark:border-white/8">
            <div className="md:col-span-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#5A6B68] dark:text-[#8FA39F]">
                  Avant
                </span>
                <button
                  type="button"
                  onClick={() => onOpenSingleReport(beforeItem)}
                  className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                >
                  Ouvrir
                </button>
              </div>
              <p className="text-xs font-semibold truncate">{beforeReport.title}</p>
              <div className="flex items-center gap-2">
                <div className="flex-1 h-2.5 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-slate-500 transition-all"
                    style={{ width: `${beforeReport.overallScore}%` }}
                  />
                </div>
                <span className="font-mono-tabular text-sm font-bold">
                  {beforeReport.overallScore}/100
                </span>
              </div>
            </div>

            <div className="md:col-span-3 flex flex-col items-center justify-center text-center py-2">
              <span
                className={`px-3 py-1.5 rounded-xl font-mono-tabular text-xs font-bold inline-flex items-center gap-1.5 ${
                  scoreDelta > 0
                    ? 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 border border-emerald-600/25'
                    : scoreDelta < 0
                    ? 'bg-rose-600/15 text-rose-700 dark:text-rose-300 border border-rose-600/25'
                    : 'bg-black/8 dark:bg-white/10 text-[#5A6B68] dark:text-[#9CB0AC]'
                }`}
              >
                {scoreDelta > 0 ? (
                  <>
                    <TrendingUp className="w-3.5 h-3.5" />
                    <span>+{scoreDelta} pts</span>
                  </>
                ) : scoreDelta < 0 ? (
                  <>
                    <TrendingDown className="w-3.5 h-3.5" />
                    <span>{scoreDelta} pts</span>
                  </>
                ) : (
                  <>
                    <ArrowRight className="w-3.5 h-3.5" />
                    <span>0 pt</span>
                  </>
                )}
              </span>
              <span className="text-[10px] text-[#5F6F6C] dark:text-[#8A9D99] mt-1">
                {recommendationDiff.resolvedCount} recommandation(s) levée(s)
              </span>
            </div>

            <div className="md:col-span-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                  Après
                </span>
                <button
                  type="button"
                  onClick={() => onOpenSingleReport(afterItem)}
                  className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                >
                  Ouvrir
                </button>
              </div>
              <p className="text-xs font-semibold truncate">{afterReport.title}</p>
              <div className="flex items-center gap-2">
                <div className="flex-1 h-2.5 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-all"
                    style={{ width: `${afterReport.overallScore}%` }}
                  />
                </div>
                <span className="font-mono-tabular text-sm font-bold text-emerald-700 dark:text-emerald-300">
                  {afterReport.overallScore}/100
                </span>
              </div>
            </div>
          </div>

          {/* Diff Legend */}
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/50 font-medium">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Corrigé / Levé ({recommendationDiff.resolvedCount})</span>
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/50 font-medium">
              <Clock className="w-3.5 h-3.5" />
              <span>Toujours à travailler ({recommendationDiff.persistingCount})</span>
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-50 dark:bg-sky-950/30 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800/50 font-medium">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Nouvelles pistes v2 ({recommendationDiff.newCount})</span>
            </span>
          </div>

          {/* Side-by-side Recommendations Visual Comparison */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-[#F7F9F8] dark:bg-[#0D1314] border border-black/6 dark:border-white/8 space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#5A6B68] dark:text-[#8FA39F]">
                Recommandations — Avant (v1)
              </h3>
              {recommendationDiff.beforeAnnotated.length === 0 ? (
                <p className="text-xs text-[#5F6F6C]">Aucune recommandation enregistrée.</p>
              ) : (
                <ul className="space-y-2">
                  {recommendationDiff.beforeAnnotated.map((item, idx) => (
                    <li
                      key={idx}
                      className={`p-2.5 rounded-lg border text-xs leading-relaxed space-y-1 ${
                        item.status === 'resolved'
                          ? 'bg-emerald-50/70 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900/50'
                          : 'bg-amber-50/60 dark:bg-amber-950/15 border-amber-200/80 dark:border-amber-900/40'
                      }`}
                    >
                      <span
                        className={`inline-block text-[10px] font-bold uppercase ${
                          item.status === 'resolved'
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : 'text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {item.status === 'resolved' ? '✓ Résolu dans la v2' : '• Toujours d’actualité'}
                      </span>
                      <p className={item.status === 'resolved' ? 'line-through opacity-80' : ''}>
                        {item.text}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="p-4 rounded-xl bg-[#EEF6F4]/70 dark:bg-[#10211E]/70 border border-emerald-600/20 space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                Recommandations — Après (v2)
              </h3>
              {recommendationDiff.afterAnnotated.length === 0 ? (
                <p className="text-xs text-[#5F6F6C]">Aucune recommandation restante.</p>
              ) : (
                <ul className="space-y-2">
                  {recommendationDiff.afterAnnotated.map((item, idx) => (
                    <li
                      key={idx}
                      className={`p-2.5 rounded-lg border text-xs leading-relaxed space-y-1 ${
                        item.status === 'new'
                          ? 'bg-sky-50/80 dark:bg-sky-950/25 border-sky-200 dark:border-sky-900/50'
                          : 'bg-amber-50/60 dark:bg-amber-950/15 border-amber-200/80 dark:border-amber-900/40'
                      }`}
                    >
                      <span
                        className={`inline-block text-[10px] font-bold uppercase ${
                          item.status === 'new'
                            ? 'text-sky-700 dark:text-sky-300'
                            : 'text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {item.status === 'new' ? '★ Nouvelle recommandation' : '• Maintenu depuis v1'}
                      </span>
                      <p>{item.text}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Technical pillars side-by-side */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
            <div className="p-4 rounded-xl bg-[#F4F8F7] dark:bg-[#0D1314] border border-black/6 dark:border-white/8 space-y-2">
              <h4 className="text-xs font-bold text-[#5A6B68] dark:text-[#8FA39F] uppercase">
                Bilan technique — Avant
              </h4>
              <p className="text-xs leading-relaxed">
                <strong className="font-semibold">Montage :</strong> {beforeReport.pacingAndEditing}
              </p>
              <p className="text-xs leading-relaxed">
                <strong className="font-semibold">Visuel :</strong> {beforeReport.visualQuality}
              </p>
              <p className="text-xs leading-relaxed">
                <strong className="font-semibold">Accroche :</strong> {beforeReport.hookAnalysis}
              </p>
            </div>

            <div className="p-4 rounded-xl bg-[#EEF6F4]/70 dark:bg-[#10211E]/70 border border-emerald-600/20 space-y-2">
              <h4 className="text-xs font-bold text-emerald-800 dark:text-emerald-300 uppercase">
                Bilan technique — Après
              </h4>
              <p className="text-xs leading-relaxed">
                <strong className="font-semibold">Montage :</strong> {afterReport.pacingAndEditing}
              </p>
              <p className="text-xs leading-relaxed">
                <strong className="font-semibold">Visuel :</strong> {afterReport.visualQuality}
              </p>
              <p className="text-xs leading-relaxed">
                <strong className="font-semibold">Accroche :</strong> {afterReport.hookAnalysis}
              </p>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
