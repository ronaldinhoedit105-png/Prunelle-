import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Award, BarChart3, Film, Link2, TrendingDown, TrendingUp } from 'lucide-react';
import { parseDateLike } from '../../lib/firebase';
import type { PrunelleVisionAnalysis } from '../../types/prunelle';

interface VisionScoreDashboardProps {
  analyses: PrunelleVisionAnalysis[];
  onSelectAnalysis: (item: PrunelleVisionAnalysis) => void;
}

interface ChartPoint {
  index: number;
  id: string;
  label: string;
  fullDate: string;
  title: string;
  score: number;
  sourceType: 'upload' | 'link';
  raw: PrunelleVisionAnalysis;
}

function CustomScoreTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload: ChartPoint }>;
}) {
  if (!active || !payload || !payload[0]) return null;
  const pt = payload[0].payload;
  return (
    <div className="rounded-xl bg-[#0F2421] text-white border border-emerald-400/30 shadow-lg px-3 py-2 text-xs space-y-1 max-w-[230px]">
      <p className="font-display font-bold truncate">{pt.title}</p>
      <div className="flex items-center justify-between gap-3 text-[11px] text-emerald-100/80">
        <span>{pt.fullDate}</span>
        <span className="font-mono-tabular font-bold text-emerald-300">
          {pt.score}/100
        </span>
      </div>
      <p className="text-[10px] text-emerald-200/70">
        {pt.sourceType === 'upload' ? 'Vidéo importée' : 'Lien public'}
      </p>
    </div>
  );
}

export function VisionScoreDashboard({
  analyses,
  onSelectAnalysis,
}: VisionScoreDashboardProps) {
  const [sourceFilter, setSourceFilter] = useState<'all' | 'upload' | 'link'>('all');

  const filteredChrono = useMemo(() => {
    const base =
      sourceFilter === 'all'
        ? analyses
        : analyses.filter((a) => a.sourceType === sourceFilter);

    const withDates = base.map((item) => {
      const dt = parseDateLike(item.createdAt) || new Date();
      return { item, ts: dt.getTime(), dt };
    });

    withDates.sort((a, b) => a.ts - b.ts);

    return withDates.map<ChartPoint>(({ item, dt }, idx) => ({
      index: idx + 1,
      id: item.id,
      label: dt.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }),
      fullDate: dt.toLocaleString('fr-FR', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      }),
      title: item.title,
      score: item.overallScore,
      sourceType: item.sourceType,
      raw: item,
    }));
  }, [analyses, sourceFilter]);

  const metrics = useMemo(() => {
    if (filteredChrono.length === 0) {
      return { avg: 0, best: 0, delta: null as number | null, total: 0 };
    }
    const sum = filteredChrono.reduce((acc, p) => acc + p.score, 0);
    const avg = Math.round(sum / filteredChrono.length);
    const best = Math.max(...filteredChrono.map((p) => p.score));
    const delta =
      filteredChrono.length >= 2
        ? filteredChrono[filteredChrono.length - 1].score -
          filteredChrono[filteredChrono.length - 2].score
        : null;
    return { avg, best, delta, total: filteredChrono.length };
  }, [filteredChrono]);

  return (
    <section className="bg-white dark:bg-[#121819] border border-black/8 dark:border-white/10 rounded-2xl p-5 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h2 className="font-display text-sm sm:text-base font-bold flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            <span>Évolution de la qualité vidéo</span>
          </h2>
          <p className="text-xs text-[#5F6F6C] dark:text-[#8A9D99]">
            Suivi chronologique des scores PRUNELLE VISION sur vos vidéos analysées.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#EEF2F1] dark:bg-[#1A2223]">
          {(
            [
              { id: 'all', label: 'Toutes' },
              { id: 'upload', label: 'Galerie' },
              { id: 'link', label: 'Liens' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setSourceFilter(f.id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                sourceFilter === f.id
                  ? 'bg-white dark:bg-[#0F1415] text-[#0F2421] dark:text-emerald-300 shadow-2xs'
                  : 'text-[#5A6B68] dark:text-[#8FA39F]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-3 rounded-xl bg-[#F4F8F7] dark:bg-[#0D1314] border border-black/6 dark:border-white/8">
          <span className="text-[11px] text-[#5F6F6C] dark:text-[#8A9D99]">Score moyen</span>
          <p className="font-display text-lg font-bold font-mono-tabular mt-0.5">
            {metrics.total > 0 ? `${metrics.avg}/100` : '—'}
          </p>
        </div>

        <div className="p-3 rounded-xl bg-[#F4F8F7] dark:bg-[#0D1314] border border-black/6 dark:border-white/8">
          <span className="text-[11px] text-[#5F6F6C] dark:text-[#8A9D99] flex items-center gap-1">
            <Award className="w-3 h-3 text-emerald-600" />
            <span>Meilleur score</span>
          </span>
          <p className="font-display text-lg font-bold font-mono-tabular text-emerald-700 dark:text-emerald-300 mt-0.5">
            {metrics.total > 0 ? `${metrics.best}/100` : '—'}
          </p>
        </div>

        <div className="p-3 rounded-xl bg-[#F4F8F7] dark:bg-[#0D1314] border border-black/6 dark:border-white/8">
          <span className="text-[11px] text-[#5F6F6C] dark:text-[#8A9D99]">Dernière tendance</span>
          <p
            className={`font-display text-lg font-bold font-mono-tabular mt-0.5 flex items-center gap-1 ${
              metrics.delta === null
                ? ''
                : metrics.delta > 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : metrics.delta < 0
                ? 'text-rose-600 dark:text-rose-400'
                : ''
            }`}
          >
            {metrics.delta === null ? (
              '—'
            ) : metrics.delta > 0 ? (
              <>
                <TrendingUp className="w-4 h-4" />
                <span>+{metrics.delta} pts</span>
              </>
            ) : metrics.delta < 0 ? (
              <>
                <TrendingDown className="w-4 h-4" />
                <span>{metrics.delta} pts</span>
              </>
            ) : (
              'Stable (0)'
            )}
          </p>
        </div>

        <div className="p-3 rounded-xl bg-[#F4F8F7] dark:bg-[#0D1314] border border-black/6 dark:border-white/8">
          <span className="text-[11px] text-[#5F6F6C] dark:text-[#8A9D99]">Vidéos analysées</span>
          <p className="font-display text-lg font-bold font-mono-tabular mt-0.5">
            {metrics.total}
          </p>
        </div>
      </div>

      {/* Recharts AreaChart */}
      {filteredChrono.length === 0 ? (
        <div className="h-[200px] rounded-xl bg-[#F4F8F7] dark:bg-[#0D1314] border border-dashed border-black/10 dark:border-white/10 flex flex-col items-center justify-center text-center p-6 gap-2">
          <BarChart3 className="w-6 h-6 text-emerald-700/60 dark:text-emerald-400/60" />
          <p className="text-xs font-medium text-[#5F6F6C] dark:text-[#8A9D99]">
            Analysez au moins une vidéo dans cette catégorie pour afficher la courbe d’évolution des scores.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="h-[240px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={filteredChrono}
                margin={{ top: 10, right: 14, left: -18, bottom: 4 }}
                onClick={(state) => {
                  const idx = state?.activeTooltipIndex;
                  if (typeof idx === 'number' && filteredChrono[idx]) {
                    onSelectAnalysis(filteredChrono[idx].raw);
                  }
                }}
              >
                <defs>
                  <linearGradient id="prunelleVisionScoreGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10B981" stopOpacity={0.34} />
                    <stop offset="95%" stopColor="#10B981" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="#64748B"
                  strokeOpacity={0.18}
                />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  domain={[0, 100]}
                  ticks={[0, 25, 50, 75, 100]}
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<CustomScoreTooltip />} />
                {metrics.avg > 0 && (
                  <ReferenceLine
                    y={metrics.avg}
                    stroke="#0F5C4D"
                    strokeDasharray="4 4"
                    strokeOpacity={0.6}
                  />
                )}
                <Area
                  type="monotone"
                  dataKey="score"
                  stroke="#10B981"
                  strokeWidth={2.5}
                  fill="url(#prunelleVisionScoreGrad)"
                  dot={{
                    r: 4,
                    fill: '#0F5C4D',
                    stroke: '#6EE7B7',
                    strokeWidth: 2,
                  }}
                  activeDot={{
                    r: 6,
                    fill: '#10B981',
                    stroke: '#FFFFFF',
                    strokeWidth: 2,
                    cursor: 'pointer',
                  }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#5F6F6C] dark:text-[#8A9D99]">
            <span className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <Film className="w-3 h-3 text-emerald-600" />
                <span>Cliquez sur un point pour ouvrir le rapport correspondant</span>
              </span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Link2 className="w-3 h-3" />
              <span>Ligne pointillée : moyenne ({metrics.avg}/100)</span>
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
