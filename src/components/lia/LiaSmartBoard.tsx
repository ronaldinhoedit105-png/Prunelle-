import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Layers,
  Lightbulb,
  Loader2,
  Maximize2,
  MessageCircleQuestion,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  Sparkles,
  Volume2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  LiaBoardComplexity,
  LiaBoardHotspot,
  LiaBoardPayload,
  LiaBoardSubject,
  LiaVectorShape,
} from '../../types/prunelle';

const SUBJECT_LABELS: Record<LiaBoardSubject, string> = {
  biologie: 'Biologie',
  physique: 'Physique',
  chimie: 'Chimie',
  maths: 'Mathématiques',
  geographie: 'Géographie',
  histoire: 'Histoire',
  informatique: 'Technologie',
  autre: 'Explication visuelle',
};

const COMPLEXITY_LABELS: Record<LiaBoardComplexity, string> = {
  simple: 'Simple',
  standard: 'Standard',
  detaille: 'Détaillé',
};

interface LiaSmartBoardProps {
  board: LiaBoardPayload | null;
  loading?: boolean;
  refining?: boolean;
  activeStepIndex: number;
  selectedHotspotId: string | null;
  isNarrating?: boolean;
  liveMode?: boolean;
  onSelectStep: (stepIndex: number) => void;
  onSelectHotspot: (hotspot: LiaBoardHotspot | null) => void;
  onAskAboutHotspot: (hotspot: LiaBoardHotspot) => void;
  onToggleNarration?: () => void;
  onRefineBoard: (instruction: string, complexity?: LiaBoardComplexity) => void;
  onClose: () => void;
}

export function LiaSmartBoard({
  board,
  loading = false,
  refining = false,
  activeStepIndex,
  selectedHotspotId,
  isNarrating = false,
  liveMode = false,
  onSelectStep,
  onSelectHotspot,
  onAskAboutHotspot,
  onToggleNarration,
  onRefineBoard,
  onClose,
}: LiaSmartBoardProps) {
  const [layerMode, setLayerMode] = useState<'hybrid' | 'diagram'>('hybrid');
  const [fullScreen, setFullScreen] = useState(false);
  const [zoomScale, setZoomScale] = useState<1 | 1.25 | 1.5>(1);
  const svgInstanceId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const arrowheadId = `lia-board-arrowhead-${svgInstanceId}`;
  const gridPatternId = `lia-board-grid-${svgInstanceId}`;

  useEffect(() => {
    if (!fullScreen) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setFullScreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fullScreen]);

  const safeSteps = board?.steps || [];
  const safeHotspots = board?.hotspots || [];
  const safeShapes = board?.shapes || [];
  const boundedStepIdx =
    safeSteps.length > 0 ? Math.max(0, Math.min(safeSteps.length - 1, activeStepIndex)) : 0;
  const activeStep = safeSteps[boundedStepIdx];

  const selectedHotspot = useMemo(
    () => safeHotspots.find((h) => h.id === selectedHotspotId) || null,
    [safeHotspots, selectedHotspotId]
  );

  const focusedHotspotSet = useMemo(() => {
    const ids = new Set<string>(activeStep?.focusHotspotIds || []);
    if (selectedHotspotId) ids.add(selectedHotspotId);
    return ids;
  }, [activeStep, selectedHotspotId]);

  const highlightedShapeSet = useMemo(
    () => new Set<string>(activeStep?.highlightShapeIds || []),
    [activeStep]
  );

  const showRasterLayer = Boolean(board?.imageDataUrl && layerMode === 'hybrid');

  const renderShape = (shape: LiaVectorShape) => {
    const isHighlighted =
      highlightedShapeSet.has(shape.id) ||
      shape.stepIndex === boundedStepIdx ||
      (selectedHotspotId && shape.hotspotId === selectedHotspotId);

    const isFutureStep =
      typeof shape.stepIndex === 'number' && shape.stepIndex > boundedStepIdx && !isHighlighted;
    const opacity = isFutureStep ? 0.34 : isHighlighted ? 1 : shape.opacity ?? 0.9;
    const stroke = shape.stroke || '#DFB5D5';
    const fill = shape.fill || 'rgba(223,181,213,0.14)';
    const strokeWidth = isHighlighted
      ? Math.max(2.8, (shape.strokeWidth || 2.5) + 1.2)
      : shape.strokeWidth || 2.4;

    const linkedHotspot = shape.hotspotId
      ? safeHotspots.find((h) => h.id === shape.hotspotId) || null
      : null;

    const commonProps = {
      opacity,
      className: linkedHotspot
        ? 'cursor-pointer transition-opacity duration-300'
        : 'transition-opacity duration-300',
      onClick: linkedHotspot
        ? (ev: React.MouseEvent) => {
            ev.stopPropagation();
            onSelectHotspot(linkedHotspot);
          }
        : undefined,
    };

    const startX = shape.x1 ?? shape.x ?? 100;
    const startY = shape.y1 ?? shape.y ?? 150;
    const endX = shape.x2 ?? (shape.y2 !== undefined ? startX : startX + 90);
    const endY = shape.y2 ?? (shape.x2 !== undefined ? startY : startY);
    const centerX = shape.cx ?? shape.x ?? 200;
    const centerY = shape.cy ?? shape.y ?? 200;
    const rectX = shape.x ?? shape.x1 ?? 100;
    const rectY = shape.y ?? shape.y1 ?? 100;
    const rectW =
      shape.width ?? (shape.x2 !== undefined && shape.x2 > rectX ? shape.x2 - rectX : 140);
    const rectH =
      shape.height ?? (shape.y2 !== undefined && shape.y2 > rectY ? shape.y2 - rectY : 90);

    const labelX =
      shape.kind === 'rect'
        ? rectX + rectW / 2
        : shape.kind === 'arrow' || shape.kind === 'line'
        ? (startX + endX) / 2
        : centerX;
    const labelY =
      shape.kind === 'rect'
        ? rectY + rectH / 2
        : shape.kind === 'arrow' || shape.kind === 'line'
        ? (startY + endY) / 2 - 14
        : shape.kind === 'circle'
        ? centerY + (shape.r ?? 40) + 18
        : shape.kind === 'ellipse'
        ? centerY + (shape.ry ?? 35) + 18
        : centerY - 10;

    return (
      <g key={shape.id} {...commonProps}>
        {shape.kind === 'rect' && (
          <rect
            x={rectX}
            y={rectY}
            width={rectW}
            height={rectH}
            rx={shape.rx ?? 14}
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeDasharray={shape.dashed ? '7 5' : undefined}
          />
        )}

        {shape.kind === 'circle' && (
          <circle
            cx={centerX}
            cy={centerY}
            r={shape.r ?? 44}
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeDasharray={shape.dashed ? '7 5' : undefined}
          />
        )}

        {shape.kind === 'ellipse' && (
          <ellipse
            cx={centerX}
            cy={centerY}
            rx={shape.rx ?? 64}
            ry={shape.ry ?? 40}
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeDasharray={shape.dashed ? '7 5' : undefined}
          />
        )}

        {shape.kind === 'line' && (
          <line
            x1={startX}
            y1={startY}
            x2={endX}
            y2={endY}
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeDasharray={shape.dashed ? '8 6' : undefined}
            strokeLinecap="round"
          />
        )}

        {shape.kind === 'arrow' && (
          <line
            x1={startX}
            y1={startY}
            x2={endX}
            y2={endY}
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeDasharray={shape.animatedFlow ? '12 7' : shape.dashed ? '8 6' : undefined}
            strokeLinecap="round"
            markerEnd={`url(#${arrowheadId})`}
          >
            {shape.animatedFlow && !isFutureStep && (
              <animate
                attributeName="stroke-dashoffset"
                from="38"
                to="0"
                dur="1.15s"
                repeatCount="indefinite"
              />
            )}
          </line>
        )}

        {shape.kind === 'path' && shape.d && (
          <path
            d={shape.d}
            fill={shape.fill || 'none'}
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeDasharray={shape.animatedFlow ? '12 7' : shape.dashed ? '7 5' : undefined}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            {shape.animatedFlow && !isFutureStep && (
              <animate
                attributeName="stroke-dashoffset"
                from="38"
                to="0"
                dur="1.3s"
                repeatCount="indefinite"
              />
            )}
          </path>
        )}

        {shape.kind === 'polygon' && shape.points && (
          <polygon
            points={shape.points}
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
        )}

        {shape.kind === 'text' && (shape.text || shape.label) && (
          <text
            x={shape.x ?? centerX}
            y={shape.y ?? centerY}
            fill={shape.fill && shape.fill !== 'none' ? shape.fill : '#F4F1F6'}
            fontSize={shape.fontSize ?? 16}
            fontWeight={shape.fontWeight === 'bold' ? 700 : 600}
            textAnchor={shape.textAnchor || 'middle'}
            dominantBaseline="middle"
          >
            {shape.text || shape.label}
          </text>
        )}

        {shape.kind !== 'text' && (shape.label || shape.text) && (
          <g pointerEvents="none">
            <text
              x={labelX}
              y={labelY}
              fill="#F8F5FA"
              fontSize={14}
              fontWeight={isHighlighted ? 700 : 600}
              textAnchor="middle"
              dominantBaseline="middle"
              stroke="#110D1B"
              strokeWidth={4}
              paintOrder="stroke"
            >
              {shape.label || shape.text}
            </text>
          </g>
        )}
      </g>
    );
  };

  if (loading && !board) {
    return (
      <div
        className={`rounded-2xl border p-6 sm:p-8 flex flex-col items-center justify-center gap-3 text-center ${
          liveMode
            ? 'bg-[#120F1C]/95 border-white/15 text-white'
            : 'bg-white dark:bg-[#17151C] border-black/10 dark:border-white/10 text-[#171419] dark:text-[#F4F1F6]'
        }`}
      >
        <div className="w-12 h-12 rounded-2xl bg-[#6B2D5C]/20 text-[#DFB5D5] flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
        <div className="space-y-1">
          <p className="font-display text-base font-bold">LIA prépare le Tableau Intelligent...</p>
          <p className="text-sm opacity-75 max-w-lg">
            Analyse pédagogique de la question, vérification des légendes et création des étapes synchronisées.
          </p>
        </div>
      </div>
    );
  }

  if (!board) return null;

  const isDarkSurface = liveMode || fullScreen;

  const boardBody = (
    <section
      aria-label="Tableau Intelligent LIA"
      className={`${
        fullScreen
          ? 'w-full max-w-7xl mx-auto h-full max-h-[95vh] rounded-2xl border flex flex-col overflow-hidden bg-[#110D1B] border-white/15 text-white shadow-2xl'
          : `rounded-2xl border overflow-hidden transition-all ${
              liveMode
                ? 'bg-[#110D1B]/95 border-white/15 text-white shadow-2xl'
                : 'bg-white dark:bg-[#17151C] border-black/10 dark:border-white/10 text-[#171419] dark:text-[#F4F1F6]'
            }`
      }`}
    >
      {/* Header Bar */}
      <div
        className={`px-4 sm:px-5 py-3.5 border-b flex items-center justify-between gap-3 flex-wrap shrink-0 ${
          isDarkSurface ? 'border-white/12' : 'border-black/8 dark:border-white/10'
        }`}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs font-medium opacity-80 flex-wrap">
            <Sparkles className="w-3.5 h-3.5 text-[#DFB5D5] shrink-0" />
            <span>Tableau Intelligent</span>
            <span>·</span>
            <span>{SUBJECT_LABELS[board.subject] || 'Explication'}</span>
            <span>·</span>
            <span>Niveau {COMPLEXITY_LABELS[board.complexity] || 'Standard'}</span>
            {board.detectedLevel && (
              <>
                <span>·</span>
                <span className="text-[#6B2D5C] dark:text-[#DFB5D5] font-semibold">
                  {board.detectedLevel}
                </span>
              </>
            )}
            {board.pedagogicalCheck?.relevant && (
              <span
                className="inline-flex items-center gap-1 text-emerald-500 font-semibold"
                title="Pertinence vérifiée par LIA avec votre question"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Sujet vérifié</span>
              </span>
            )}
          </div>
          <h3 className="font-display text-base sm:text-lg font-bold mt-0.5 leading-snug">
            {board.title}
          </h3>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {board.imageDataUrl && (
            <button
              type="button"
              onClick={() => setLayerMode((m) => (m === 'hybrid' ? 'diagram' : 'hybrid'))}
              className={`min-h-[40px] px-3 rounded-xl border text-xs font-medium flex items-center gap-1.5 ${
                isDarkSurface
                  ? 'border-white/15 bg-white/8 hover:bg-white/15 text-white'
                  : 'border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5'
              }`}
              title="Basculer entre illustration IA + schéma et schéma vectoriel pur"
            >
              <Layers className="w-4 h-4 text-[#DFB5D5]" />
              <span>{layerMode === 'hybrid' ? 'Schéma seul' : 'Illustration + Schéma'}</span>
            </button>
          )}

          {onToggleNarration && safeSteps.length > 0 && (
            <button
              type="button"
              onClick={onToggleNarration}
              className="min-h-[40px] px-3.5 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              {isNarrating ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              <span>{isNarrating ? 'Pause vocale' : 'Expliquer à l’oral'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setFullScreen((v) => !v)}
            className={`min-h-[40px] px-3 rounded-xl border text-xs font-semibold flex items-center gap-1.5 ${
              isDarkSurface
                ? 'border-white/15 bg-white/10 hover:bg-white/18 text-white'
                : 'border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5'
            }`}
            title={fullScreen ? 'Quitter le plein écran' : 'Ouvrir le tableau en plein écran'}
          >
            {fullScreen ? (
              <>
                <Minimize2 className="w-4 h-4 text-[#DFB5D5]" />
                <span>Réduire</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-4 h-4 text-[#DFB5D5]" />
                <span>Plein écran</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              if (fullScreen) {
                setFullScreen(false);
              } else {
                onClose();
              }
            }}
            className={`min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center ${
              isDarkSurface
                ? 'hover:bg-white/12 text-white/85'
                : 'hover:bg-black/5 dark:hover:bg-white/10 text-[#6E6474] dark:text-[#CBC3D1]'
            }`}
            aria-label="Fermer le Tableau Intelligent"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Two-Zone Pedagogical Grid */}
      <div
        className={`grid grid-cols-1 lg:grid-cols-12 ${
          fullScreen ? 'flex-1 min-h-0 overflow-y-auto' : ''
        }`}
      >
        {/* Zone 1: Enlarged Interactive Diagram Canvas + Zoom + Legend */}
        <div className="lg:col-span-7 p-3.5 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-xs font-medium opacity-75">
              Touche un repère numéroté ou une légende ci-dessous pour explorer
            </span>
            <div className="flex items-center gap-1">
              {([1, 1.25, 1.5] as const).map((z) => (
                <button
                  key={z}
                  type="button"
                  onClick={() => setZoomScale(z)}
                  className={`min-h-[30px] px-2.5 rounded-lg text-xs font-semibold border transition-colors ${
                    zoomScale === z
                      ? 'bg-[#6B2D5C] border-[#6B2D5C] text-white'
                      : isDarkSurface
                      ? 'border-white/15 bg-white/5 text-white/80 hover:bg-white/12'
                      : 'border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5'
                  }`}
                  title={`Zoom ${Math.round(z * 100)}%`}
                >
                  {Math.round(z * 100)}%
                </button>
              ))}
            </div>
          </div>

          <div
            className={`w-full overflow-auto rounded-xl border border-white/10 ${
              fullScreen ? 'min-h-[300px] sm:min-h-[430px] max-h-[62vh]' : 'min-h-[260px] sm:min-h-[370px]'
            }`}
            style={{ backgroundColor: board.canvasBg || '#110D1B' }}
          >
            <div
              onClick={() => onSelectHotspot(null)}
              style={{ width: `${zoomScale * 100}%` }}
              className="relative aspect-[16/10] min-w-full select-none"
            >
              {showRasterLayer && board.imageDataUrl && (
                <img
                  src={board.imageDataUrl}
                  alt={board.title}
                  className="absolute inset-0 w-full h-full object-cover opacity-55 pointer-events-none"
                />
              )}

              <svg
                viewBox={`0 0 ${board.viewBoxWidth || 800} ${board.viewBoxHeight || 500}`}
                className="relative z-10 w-full h-full"
                role="img"
                aria-label={board.title}
              >
                <defs>
                  <marker
                    id={arrowheadId}
                    markerWidth="10"
                    markerHeight="10"
                    refX="8"
                    refY="3.5"
                    orient="auto"
                  >
                    <polygon points="0 0, 9 3.5, 0 7" fill="#F4F1F6" />
                  </marker>
                  <pattern
                    id={gridPatternId}
                    width="40"
                    height="40"
                    patternUnits="userSpaceOnUse"
                  >
                    <path
                      d="M 40 0 L 0 0 0 40"
                      fill="none"
                      stroke="rgba(255,255,255,0.035)"
                      strokeWidth="1"
                    />
                  </pattern>
                </defs>
                <rect width="800" height="500" fill={`url(#${gridPatternId})`} />
                {safeShapes.map(renderShape)}
              </svg>

              {/* Interactive Clickable Hotspot Pins */}
              {safeHotspots.map((hotspot, idx) => {
                const isSelected = selectedHotspotId === hotspot.id;
                const isStepFocus = focusedHotspotSet.has(hotspot.id);
                return (
                  <button
                    key={hotspot.id}
                    type="button"
                    onClick={(ev) => {
                      ev.stopPropagation();
                      onSelectHotspot(hotspot);
                    }}
                    style={{
                      left: `${hotspot.xPct}%`,
                      top: `${hotspot.yPct}%`,
                      borderColor: hotspot.accentColor || '#DFB5D5',
                    }}
                    className={`absolute z-20 -translate-x-1/2 -translate-y-1/2 min-w-[34px] min-h-[34px] px-2 rounded-full border-2 text-xs font-bold flex items-center gap-1 transition-transform active:scale-95 shadow-md ${
                      isSelected
                        ? 'bg-[#6B2D5C] text-white scale-110 ring-4 ring-[#DFB5D5]/35'
                        : isStepFocus
                        ? 'bg-[#1D152B]/95 text-white scale-105 ring-2 ring-emerald-400/50'
                        : 'bg-[#14101E]/90 text-white/95 hover:scale-105'
                    }`}
                    title={`${hotspot.label} — Toucher pour explorer`}
                  >
                    <span className="font-mono-tabular">{hotspot.number || idx + 1}</span>
                    <span className="hidden md:inline max-w-[115px] truncate font-medium">
                      {hotspot.label}
                    </span>
                  </button>
                );
              })}

              {refining && (
                <div className="absolute inset-0 z-30 bg-[#0D0A14]/75 flex items-center justify-center gap-2 text-sm font-semibold text-white">
                  <Loader2 className="w-5 h-5 animate-spin text-[#DFB5D5]" />
                  <span>LIA ajuste le schéma...</span>
                </div>
              )}
            </div>
          </div>

          {/* Clickable Numbered Legend Strip (Essential on Phones so every number is readable) */}
          {safeHotspots.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {safeHotspots.map((h, idx) => {
                const active = selectedHotspotId === h.id || focusedHotspotSet.has(h.id);
                return (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => onSelectHotspot(h)}
                    className={`min-h-[34px] px-2.5 py-1 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition-colors ${
                      selectedHotspotId === h.id
                        ? 'bg-[#6B2D5C] border-[#6B2D5C] text-white'
                        : active
                        ? isDarkSurface
                          ? 'bg-white/12 border-[#DFB5D5]/55 text-white'
                          : 'bg-[#EFE6ED] dark:bg-[#2A2030] border-[#6B2D5C]/40'
                        : isDarkSurface
                        ? 'bg-white/5 border-white/12 text-white/80 hover:bg-white/10'
                        : 'bg-[#FAF9FA] dark:bg-[#100E14] border-black/10 dark:border-white/10 hover:bg-black/5'
                    }`}
                  >
                    <span
                      className="w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center shrink-0 text-white"
                      style={{ backgroundColor: h.accentColor || '#6B2D5C' }}
                    >
                      {h.number || idx + 1}
                    </span>
                    <span>{h.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Direct Visual Caption Explaining What the Student Is Looking At */}
          {board.imageCaption && (
            <div
              className={`p-3 rounded-xl border text-sm leading-relaxed ${
                isDarkSurface
                  ? 'bg-white/5 border-white/10 text-white/90'
                  : 'bg-[#FAF9FA] dark:bg-[#100E14] border-black/8 dark:border-white/10'
              }`}
            >
              <span className="font-semibold text-[#6B2D5C] dark:text-[#DFB5D5]">
                Ce que montre ce schéma :{' '}
              </span>
              <span>{board.imageCaption}</span>
            </div>
          )}

          {/* Interactive Refinement Controls */}
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              disabled={refining}
              onClick={() =>
                onRefineBoard(
                  'Refais ce schéma de façon beaucoup plus simple, visuelle et facile à retenir',
                  'simple'
                )
              }
              className={`min-h-[40px] px-3 rounded-xl border text-xs font-medium flex items-center gap-1.5 disabled:opacity-50 ${
                isDarkSurface
                  ? 'border-white/15 bg-white/8 hover:bg-white/15'
                  : 'border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5'
              }`}
            >
              <ZoomOut className="w-4 h-4 text-[#DFB5D5]" />
              <span>Plus simple</span>
            </button>

            <button
              type="button"
              disabled={refining}
              onClick={() =>
                onRefineBoard(
                  'Ajoute plus de détails scientifiques et précise davantage les flèches et éléments',
                  'detaille'
                )
              }
              className={`min-h-[40px] px-3 rounded-xl border text-xs font-medium flex items-center gap-1.5 disabled:opacity-50 ${
                isDarkSurface
                  ? 'border-white/15 bg-white/8 hover:bg-white/15'
                  : 'border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5'
              }`}
            >
              <ZoomIn className="w-4 h-4 text-[#DFB5D5]" />
              <span>Plus détaillé</span>
            </button>

            <button
              type="button"
              disabled={refining}
              onClick={() =>
                onRefineBoard(
                  'Refais ce dessin sous un angle encore plus clair et mieux structuré',
                  board.complexity
                )
              }
              className={`min-h-[40px] px-3 rounded-xl border text-xs font-medium flex items-center gap-1.5 disabled:opacity-50 ${
                isDarkSurface
                  ? 'border-white/15 bg-white/8 hover:bg-white/15'
                  : 'border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5'
              }`}
            >
              <RefreshCw className="w-4 h-4 text-[#DFB5D5]" />
              <span>Refaire</span>
            </button>
          </div>
        </div>

        {/* Zone 2: Synchronized Step Guide, Concrete Example & Selected Element Inspector */}
        <div
          className={`lg:col-span-5 border-t lg:border-t-0 lg:border-l p-4 sm:p-5 flex flex-col justify-between gap-4 ${
            isDarkSurface ? 'border-white/12' : 'border-black/8 dark:border-white/10'
          }`}
        >
          <div className="space-y-3.5">
            {selectedHotspot ? (
              <div
                className={`p-4 rounded-xl border space-y-2.5 ${
                  isDarkSurface
                    ? 'bg-[#1B152A] border-[#DFB5D5]/40'
                    : 'bg-[#F8F3F7] dark:bg-[#1F1A28] border-[#6B2D5C]/30'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-[#6B2D5C] dark:text-[#DFB5D5]">
                      Élément sélectionné (#{selectedHotspot.number})
                    </p>
                    <h4 className="font-display text-base font-bold mt-0.5">
                      {selectedHotspot.label}
                    </h4>
                    <p className="text-xs sm:text-sm opacity-80">{selectedHotspot.shortRole}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectHotspot(null)}
                    className="p-1.5 rounded-lg hover:bg-black/10 dark:hover:bg-white/10"
                    aria-label="Fermer ce détail"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <p className="text-sm leading-[1.6] opacity-95">{selectedHotspot.explanation}</p>

                <button
                  type="button"
                  onClick={() => onAskAboutHotspot(selectedHotspot)}
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5"
                >
                  <MessageCircleQuestion className="w-4 h-4" />
                  <span>Demander à LIA sur « {selectedHotspot.label} »</span>
                </button>
              </div>
            ) : (
              <p className="text-sm leading-[1.6] opacity-90">{board.summary}</p>
            )}

            {/* Step Navigation & Active Spoken Script */}
            {safeSteps.length > 0 && activeStep && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold flex items-center gap-1.5">
                    <Volume2 className="w-4 h-4 text-[#DFB5D5] shrink-0" />
                    <span>{activeStep.title}</span>
                  </span>
                  <span className="text-xs font-mono-tabular opacity-75">
                    {String(boundedStepIdx + 1).padStart(2, '0')} /{' '}
                    {String(safeSteps.length).padStart(2, '0')}
                  </span>
                </div>

                <div
                  className={`p-3.5 rounded-xl border text-sm sm:text-[15px] leading-[1.65] ${
                    isDarkSurface
                      ? 'bg-white/5 border-white/10 text-white/95'
                      : 'bg-[#FAF9FA] dark:bg-[#100E14] border-black/8 dark:border-white/8'
                  }`}
                >
                  {activeStep.spokenText}
                  {activeStep.keyFact && (
                    <p className="mt-2.5 pt-2.5 border-t border-current/10 text-xs sm:text-sm font-medium text-[#6B2D5C] dark:text-[#DFB5D5]">
                      À retenir : {activeStep.keyFact}
                    </p>
                  )}
                </div>

                {/* Step Selector Strip */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {safeSteps.map((st, idx) => (
                    <button
                      key={st.stepIndex ?? idx}
                      type="button"
                      onClick={() => onSelectStep(idx)}
                      className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap border transition-colors ${
                        idx === boundedStepIdx
                          ? 'bg-[#6B2D5C] border-[#6B2D5C] text-white'
                          : isDarkSurface
                          ? 'bg-white/5 border-white/12 text-white/80 hover:bg-white/12'
                          : 'bg-[#FAF9FA] dark:bg-[#100E14] border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5'
                      }`}
                    >
                      <span className="font-mono-tabular mr-1">{idx + 1}.</span>
                      <span>{st.title.slice(0, 22)}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Concrete Example Box */}
            {board.concreteExample && (
              <div
                className={`p-3.5 rounded-xl border text-sm leading-relaxed flex items-start gap-2.5 ${
                  isDarkSurface
                    ? 'bg-emerald-950/35 border-emerald-400/30 text-emerald-100'
                    : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-700/40 text-emerald-950 dark:text-emerald-100'
                }`}
              >
                <Lightbulb className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">Exemple concret : </span>
                  <span>{board.concreteExample}</span>
                </div>
              </div>
            )}
          </div>

          <div className="space-y-2.5 pt-1">
            {board.scientificNote && (
              <p className="text-xs opacity-75 leading-relaxed">{board.scientificNote}</p>
            )}

            {safeSteps.length > 1 && (
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={boundedStepIdx <= 0}
                  onClick={() => onSelectStep(Math.max(0, boundedStepIdx - 1))}
                  className={`flex-1 min-h-[42px] px-3 rounded-xl border text-xs sm:text-sm font-medium flex items-center justify-center gap-1.5 disabled:opacity-40 ${
                    isDarkSurface
                      ? 'border-white/15 hover:bg-white/10'
                      : 'border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5'
                  }`}
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Précédent</span>
                </button>
                <button
                  type="button"
                  disabled={boundedStepIdx >= safeSteps.length - 1}
                  onClick={() => onSelectStep(Math.min(safeSteps.length - 1, boundedStepIdx + 1))}
                  className={`flex-1 min-h-[42px] px-3 rounded-xl border text-xs sm:text-sm font-medium flex items-center justify-center gap-1.5 disabled:opacity-40 ${
                    isDarkSurface
                      ? 'border-white/15 hover:bg-white/10'
                      : 'border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5'
                  }`}
                >
                  <span>Suivant</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );

  if (fullScreen) {
    return (
      <div
        className="fixed inset-0 z-[80] bg-black/88 p-2 sm:p-5 flex items-center justify-center"
        role="dialog"
        aria-modal="true"
        aria-label="Tableau Intelligent en plein écran"
      >
        {boardBody}
      </div>
    );
  }

  return boardBody;
}
