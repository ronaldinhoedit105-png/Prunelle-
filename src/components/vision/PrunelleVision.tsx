import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  ChevronDown,
  Clapperboard,
  Clock,
  Download,
  FileDown,
  FileText,
  Film,
  GitCompare,
  Hash,
  History,
  Link2,
  Loader2,
  MessageCircle,
  ScanEye,
  Send,
  Share2,
  ShieldAlert,
  Sparkles,
  Trash2,
  TrendingUp,
  Upload,
  X,
} from 'lucide-react';
import { authFetch, getFirebaseAuthToken, resolveApiUrl } from '../../lib/apiClient';
import { getDevicePerfProfile } from '../../lib/devicePerf';
import {
  db,
  formatRelativeDay,
  generateSafeId,
  handleFirestoreError,
  isOfflineFirestoreError,
  OperationType,
} from '../../lib/firebase';
import { readSwrCache, writeSwrCache } from '../../lib/mediaCache';
import { blobToDataUrl } from '../../lib/mediaUtils';
import { exportVisionReportAsPdf, exportVisionReportAsText } from '../../lib/visionExport';
import type {
  Conversation,
  PrunelleVisionAnalysis,
  PrunelleVisionReport,
  UserPublicProfile,
} from '../../types/prunelle';
import { VisionBeforeAfterView } from './VisionBeforeAfterView';
import { VisionScoreDashboard } from './VisionScoreDashboard';

const DAILY_FREE_QUOTA = 10;
const BLUW_UP_MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
const BLUW_UP_INLINE_LIMIT_BYTES = 4_500_000;

interface ExtractedFrame {
  timestampSec: number;
  dataUrl: string;
}

interface ExtractedVideoMeta {
  fileName: string;
  durationSec: number;
  width: number;
  height: number;
  hasAudio: boolean;
  frames: ExtractedFrame[];
  videoBase64?: string;
  videoMimeType?: string;
  browserDecodeUnsupported?: boolean;
}

interface PrunelleVisionProps {
  currentProfile: UserPublicProfile;
  conversations: Conversation[];
  onShareToConversation: (conversationId: string, text: string) => Promise<void>;
}

async function extractVideoFramesAndMeta(
  file: File,
  onProgress?: (pct: number) => void
): Promise<ExtractedVideoMeta> {
  const perf = getDevicePerfProfile();
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = objectUrl;

  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error('Format vidéo non pris en charge par le navigateur.'));
    });

    const durationSec = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 6;
    const width = video.videoWidth || 640;
    const height = video.videoHeight || 360;

    const targetW = Math.min(perf.recommendedVideoFrameWidth, width);
    const targetH = Math.max(1, Math.round((height / width) * targetW));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Contexte graphique indisponible.');

    const frameCount = Math.min(perf.recommendedVideoFrameCount, Math.max(4, Math.round(durationSec / 3) + 3));
    const frames: ExtractedFrame[] = [];

    for (let i = 0; i < frameCount; i++) {
      const ratio = frameCount === 1 ? 0.2 : i / (frameCount - 1);
      const t = Math.min(Math.max(0.08, durationSec * ratio * 0.96), Math.max(0.1, durationSec - 0.1));
      video.currentTime = t;
      await new Promise<void>((resolve) => {
        const done = () => {
          video.removeEventListener('seeked', done);
          resolve();
        };
        video.addEventListener('seeked', done);
        setTimeout(done, 700);
      });
      ctx.drawImage(video, 0, 0, targetW, targetH);
      const dataUrl = canvas.toDataURL('image/jpeg', perf.isLowEndAndroid ? 0.65 : 0.74);
      frames.push({ timestampSec: t, dataUrl });
      onProgress?.(Math.round(((i + 1) / frameCount) * 35));
    }

    const vidWithAudio = video as HTMLVideoElement & {
      mozHasAudio?: boolean;
      webkitAudioDecodedByteCount?: number;
      audioTracks?: { length: number };
    };
    const hasAudio = Boolean(
      vidWithAudio.mozHasAudio ||
        (vidWithAudio.webkitAudioDecodedByteCount || 0) > 0 ||
        (vidWithAudio.audioTracks?.length || 0) > 0
    );

    let videoBase64: string | undefined;
    let videoMimeType: string | undefined;
    if (file.size <= BLUW_UP_INLINE_LIMIT_BYTES) {
      videoBase64 = await blobToDataUrl(file);
      videoMimeType = file.type || 'video/mp4';
    }

    return {
      fileName: file.name,
      durationSec,
      width,
      height,
      hasAudio,
      frames,
      videoBase64,
      videoMimeType,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
    video.remove();
  }
}

async function uploadVideoStreamToBluwUp(
  file: File,
  onProgress: (pct: number) => void
): Promise<{
  uploadToken: string;
  mimeType: string;
  sizeBytes: number;
  durationSec?: number;
  width?: number;
  height?: number;
  hasAudio?: boolean;
}> {
  const token = await getFirebaseAuthToken();
  if (!token) {
    throw new Error('Connexion Firebase requise pour envoyer une vidéo vers Bluw Up.');
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', resolveApiUrl('/api/bluwup/upload'), true);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('Content-Type', file.type || 'video/mp4');
    xhr.setRequestHeader('x-file-name', encodeURIComponent(file.name));
    xhr.timeout = 120_000;

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        onProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };
    xhr.onload = () => {
      try {
        const parsed = JSON.parse(xhr.responseText || '{}') as {
          uploadToken?: string;
          mimeType?: string;
          sizeBytes?: number;
          durationSec?: number;
          width?: number;
          height?: number;
          hasAudio?: boolean;
          error?: string;
        };
        if (xhr.status >= 200 && xhr.status < 300 && parsed.uploadToken) {
          resolve({
            uploadToken: parsed.uploadToken,
            mimeType: parsed.mimeType || file.type || 'video/mp4',
            sizeBytes: parsed.sizeBytes || file.size,
            durationSec: parsed.durationSec,
            width: parsed.width,
            height: parsed.height,
            hasAudio: parsed.hasAudio,
          });
        } else {
          reject(new Error(parsed.error || `Échec d'envoi vidéo (HTTP ${xhr.status}).`));
        }
      } catch {
        reject(new Error(`Réponse invalide lors de l'envoi vidéo (HTTP ${xhr.status}).`));
      }
    };
    xhr.onerror = () => reject(new Error("Erreur réseau lors de l'envoi vidéo vers Bluw Up."));
    xhr.ontimeout = () =>
      reject(new Error("Délai dépassé lors de l'envoi vidéo. Essaie un fichier plus court."));
    xhr.send(file);
  });
}

function normalizeBaseVideoName(label: string): string {
  return (label || '')
    .toLowerCase()
    .replace(/\.(mp4|mov|webm|m4v|avi)$/i, '')
    .replace(/([_-]?(v|ver|version|edit|final|avant|apres|après)?\s*\d+)$/i, '')
    .replace(/\(?\d+\)?$/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function PrunelleVision({
  currentProfile,
  conversations,
  onShareToConversation,
}: PrunelleVisionProps) {
  const [sourceTab, setSourceTab] = useState<'upload' | 'link'>('upload');
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [extractedMeta, setExtractedMeta] = useState<ExtractedVideoMeta | null>(null);
  const [publicUrl, setPublicUrl] = useState('');
  const [focusQuestion, setFocusQuestion] = useState('');

  const [analyzing, setAnalyzing] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressLabel, setProgressLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [browserCompatNote, setBrowserCompatNote] = useState<string | null>(null);
  const [linkBlockedInfo, setLinkBlockedInfo] = useState<string | null>(null);

  const [analyses, setAnalyses] = useState<PrunelleVisionAnalysis[]>([]);
  const [activeReport, setActiveReport] = useState<PrunelleVisionReport | null>(null);
  const [activeContextId, setActiveContextId] = useState<string | null>(null);
  const [qaInput, setQaInput] = useState('');
  const [qaLoading, setQaLoading] = useState(false);
  const [qaTurns, setQaTurns] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>([]);
  const [shareText, setShareText] = useState<string | null>(null);

  const [rightViewMode, setRightViewMode] = useState<'report' | 'compare'>('report');
  const [beforeAnalysisId, setBeforeAnalysisId] = useState<string>('');
  const [afterAnalysisId, setAfterAnalysisId] = useState<string>('');
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  // Sync user's PRUNELLE VISION analyses history with SWR offline cache
  useEffect(() => {
    const cacheKey = `prunelle_vision_analyses_${currentProfile.uid}`;
    const cached = readSwrCache<PrunelleVisionAnalysis[]>(cacheKey, 1000 * 60 * 60 * 24 * 14);
    if (cached && Array.isArray(cached.data) && cached.data.length > 0) {
      setAnalyses(cached.data);
    }

    const q = query(
      collection(db, 'users', currentProfile.uid, 'visionAnalyses'),
      where('ownerId', '==', currentProfile.uid),
      orderBy('createdAt', 'desc'),
      limit(25)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as PrunelleVisionAnalysis);
        setAnalyses(list);
        writeSwrCache(cacheKey, list);
      },
      (err) => {
        if (!isOfflineFirestoreError(err)) {
          handleFirestoreError(err, OperationType.LIST, `users/${currentProfile.uid}/visionAnalyses`);
        }
      }
    );
    return () => unsub();
  }, [currentProfile.uid]);

  // Keep valid default Avant / Après pair when analyses update
  useEffect(() => {
    if (analyses.length < 2) {
      setBeforeAnalysisId(analyses[0]?.id || '');
      setAfterAnalysisId('');
      return;
    }

    const hasBefore = analyses.some((a) => a.id === beforeAnalysisId);
    const hasAfter = analyses.some((a) => a.id === afterAnalysisId);
    if (hasBefore && hasAfter && beforeAnalysisId !== afterAnalysisId) return;

    // Prefer pairing two analyses sharing a normalized base title/filename
    let pairedBefore = analyses[1].id;
    let pairedAfter = analyses[0].id;
    for (let i = 0; i < analyses.length; i += 1) {
      const baseA = normalizeBaseVideoName(analyses[i].sourceLabel || analyses[i].title);
      if (!baseA) continue;
      const matchIdx = analyses.findIndex(
        (cand, j) =>
          j > i && normalizeBaseVideoName(cand.sourceLabel || cand.title) === baseA
      );
      if (matchIdx !== -1) {
        pairedAfter = analyses[i].id; // newer (list is desc)
        pairedBefore = analyses[matchIdx].id; // older
        break;
      }
    }

    setBeforeAnalysisId(pairedBefore);
    setAfterAnalysisId(pairedAfter);
  }, [analyses, beforeAnalysisId, afterAnalysisId]);

  // Close export dropdown on outside click
  useEffect(() => {
    if (!exportMenuOpen) return;
    const onMouseDown = (ev: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(ev.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [exportMenuOpen]);

  useEffect(() => {
    return () => {
      if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    };
  }, [videoPreviewUrl]);

  const todayCount = useMemo(() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    const d = now.getDate();
    return analyses.filter((item) => {
      const dt =
        item.createdAt instanceof Date
          ? item.createdAt
          : (item.createdAt as { toDate?: () => Date })?.toDate?.();
      if (!dt) return false;
      return dt.getFullYear() === y && dt.getMonth() === m && dt.getDate() === d;
    }).length;
  }, [analyses]);

  const remainingQuota = Math.max(0, DAILY_FREE_QUOTA - todayCount);

  const handleVideoFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setBrowserCompatNote(null);
    if (file.size > BLUW_UP_MAX_UPLOAD_BYTES) {
      setError(
        `Cette vidéo pèse ${Math.round(
          file.size / (1024 * 1024)
        )} Mo (limite : 100 Mo). Compresse-la ou coupe un extrait avant de l'analyser.`
      );
      return;
    }
    setVideoFile(file);
    setExtractedMeta(null);
    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setVideoPreviewUrl(URL.createObjectURL(file));

    try {
      setProgressLabel('Préparation des séquences clés...');
      setProgressPct(15);
      const meta = await extractVideoFramesAndMeta(file, (pct) => setProgressPct(pct));
      setExtractedMeta(meta);
      setProgressPct(0);
      setProgressLabel('');
    } catch {
      // Browser/Android WebView cannot decode containers like MKV/AVI/3G2/HEVC locally — stream straight to server FFmpeg instead of failing
      setVideoPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      setExtractedMeta({
        fileName: file.name,
        durationSec: 0,
        width: 0,
        height: 0,
        hasAudio: true,
        frames: [],
        browserDecodeUnsupported: true,
      });
      setBrowserCompatNote(
        'Aperçu navigateur indisponible pour ce conteneur : la vidéo sera convertie et analysée directement sur le serveur Bluw Up.'
      );
      setProgressPct(0);
      setProgressLabel('');
    }
  };

  const runAnalysis = async (e: React.FormEvent) => {
    e.preventDefault();
    if (analyzing) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError(
        'Mode hors ligne : l’analyse IA de nouvelles vidéos nécessite Internet. Vos rapports, exports et comparatifs enregistrés restent accessibles.'
      );
      return;
    }
    if (remainingQuota <= 0) {
      setError(
        `Limite gratuite quotidienne atteinte (${DAILY_FREE_QUOTA} analyses/jour). Réessayez demain.`
      );
      return;
    }

    setError(null);
    setLinkBlockedInfo(null);
    setRightViewMode('report');
    setAnalyzing(true);
    setProgressPct(15);
    setProgressLabel(
      sourceTab === 'upload'
        ? 'Extraction des repères vidéo...'
        : 'Récupération sécurisée du flux vidéo depuis le lien...'
    );

    try {
      let body: Record<string, unknown>;
      if (sourceTab === 'upload') {
        if (!videoFile) {
          throw new Error('Veuillez sélectionner une vidéo depuis votre galerie.');
        }
        let meta = extractedMeta;
        if (!meta) {
          try {
            meta = await extractVideoFramesAndMeta(videoFile, (pct) => setProgressPct(pct));
          } catch {
            meta = {
              fileName: videoFile.name,
              durationSec: 0,
              width: 0,
              height: 0,
              hasAudio: true,
              frames: [],
              browserDecodeUnsupported: true,
            };
          }
          setExtractedMeta(meta);
        }

        let uploadToken: string | undefined;
        if (videoFile.size > BLUW_UP_INLINE_LIMIT_BYTES || meta.browserDecodeUnsupported) {
          setProgressLabel(
            meta.browserDecodeUnsupported
              ? 'Envoi et conversion serveur du conteneur vidéo vers Bluw Up...'
              : 'Envoi du flux vidéo complet vers Bluw Up...'
          );
          try {
            const uploaded = await uploadVideoStreamToBluwUp(videoFile, (upPct) => {
              setProgressPct(35 + Math.round(upPct * 0.35));
            });
            uploadToken = uploaded.uploadToken;
            meta = {
              ...meta,
              durationSec: uploaded.durationSec || meta.durationSec,
              width: uploaded.width || meta.width,
              height: uploaded.height || meta.height,
              hasAudio: uploaded.hasAudio ?? meta.hasAudio,
            };
            setExtractedMeta(meta);
          } catch (uploadErr) {
            if (!meta.frames || meta.frames.length === 0) {
              throw uploadErr;
            }
            // Fallback cleanly to extracted visual keyframes when full stream upload is blocked or oversized
            setProgressLabel('Flux complet indisponible — bascule sur les images clés...');
          }
        }

        setProgressPct(75);
        setProgressLabel('Bluw Up analyse les scènes, mouvements, audio et erreurs...');
        body = {
          sourceType: 'upload',
          uploadToken,
          fileName: meta.fileName,
          durationSec: meta.durationSec,
          width: meta.width,
          height: meta.height,
          hasAudio: meta.hasAudio,
          frames: meta.frames,
          videoBase64: uploadToken ? undefined : meta.videoBase64,
          videoMimeType: uploadToken ? undefined : meta.videoMimeType,
          focusQuestion: focusQuestion.trim(),
        };
      } else {
        if (!publicUrl.trim() || !/^https?:\/\//i.test(publicUrl.trim())) {
          throw new Error('Entrez un lien public http(s) valide (TikTok autorisé ou MP4 direct).');
        }
        setProgressPct(45);
        setProgressLabel('Bluw Up inspecte le lien vidéo et analyse le flux réel...');
        body = {
          sourceType: 'link',
          url: publicUrl.trim(),
          focusQuestion: focusQuestion.trim(),
        };
      }

      const analyzeController = new AbortController();
      const analyzeTimeoutId = window.setTimeout(() => analyzeController.abort(), 95_000);
      let data: {
        report?: PrunelleVisionReport;
        contextId?: string;
        error?: string;
      } = {};
      let responseStatus = 200;
      let responseOk = true;

      try {
        const res = await authFetch('/api/bluwup/analyze', {
          method: 'POST',
          signal: analyzeController.signal,
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream, application/json',
          },
          body: JSON.stringify(body),
        });
        responseStatus = res.status;
        responseOk = res.ok;
        const ctype = res.headers.get('content-type') || '';

        if (ctype.includes('text/event-stream') && res.body) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let sseBuffer = '';

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            sseBuffer += decoder.decode(value, { stream: true });
            const lines = sseBuffer.split('\n');
            sseBuffer = lines.pop() || '';
            for (const line of lines) {
              if (!line.startsWith('data: ')) continue;
              const raw = line.slice(6).trim();
              if (!raw) continue;
              const evt = JSON.parse(raw) as {
                type?: 'progress' | 'complete' | 'error';
                progressPct?: number;
                label?: string;
                statusCode?: number;
                error?: string;
                payload?: {
                  report?: PrunelleVisionReport;
                  contextId?: string;
                };
              };
              if (evt.type === 'progress') {
                if (typeof evt.progressPct === 'number') {
                  setProgressPct((prev) => Math.max(prev, Math.min(98, evt.progressPct!)));
                }
                if (evt.label) {
                  setProgressLabel(evt.label);
                }
              } else if (evt.type === 'error') {
                responseOk = false;
                responseStatus = evt.statusCode || 500;
                data = { error: evt.error };
              } else if (evt.type === 'complete' && evt.payload) {
                data = evt.payload;
                setProgressPct(100);
              }
            }
          }
        } else {
          setProgressPct(90);
          data = (await res.json()) as {
            report?: PrunelleVisionReport;
            contextId?: string;
            error?: string;
          };
        }
      } catch (fetchErr) {
        if (fetchErr instanceof Error && fetchErr.name === 'AbortError') {
          throw new Error(
            "L'analyse vidéo a expiré (délai réseau dépassé). Essayez une vidéo plus courte ou importez-la depuis votre galerie."
          );
        }
        throw fetchErr;
      } finally {
        window.clearTimeout(analyzeTimeoutId);
      }

      if (!responseOk || !data.report) {
        if (responseStatus === 422 && sourceTab === 'link') {
          setLinkBlockedInfo(
            data.error ||
              "Ce lien bloque l’accès au flux vidéo brut. Importez la vidéo depuis votre galerie pour une analyse multimodale réelle."
          );
          return;
        }
        throw new Error(data.error || "Échec de l'analyse Bluw Up.");
      }

      const report = data.report as PrunelleVisionReport;
      setActiveReport(report);
      setActiveContextId(typeof data.contextId === 'string' ? data.contextId : null);
      setQaTurns([]);
      setProgressPct(100);

      // Persist in Firestore
      const analysisId = generateSafeId('vis');
      const compactJson = JSON.stringify(report).slice(0, 95000);
      await setDoc(doc(db, 'users', currentProfile.uid, 'visionAnalyses', analysisId), {
        id: analysisId,
        ownerId: currentProfile.uid,
        sourceType: sourceTab,
        sourceLabel: (
          report.sourceLabel ||
          (sourceTab === 'upload' ? videoFile?.name : publicUrl) ||
          'Vidéo'
        ).slice(0, 280),
        title: (report.title || 'Analyse vidéo').slice(0, 140),
        overallScore: Math.max(0, Math.min(100, Math.round(Number(report.overallScore) || 70))),
        summary: (report.summary || '').slice(0, 1900),
        reportJson: compactJson,
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur pendant l'analyse Bluw Up.");
    } finally {
      setAnalyzing(false);
      setTimeout(() => {
        setProgressPct(0);
        setProgressLabel('');
      }, 450);
    }
  };

  const handleAskBluwUp = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = qaInput.trim();
    if (!q || qaLoading || !activeReport) return;
    setQaInput('');
    const nextHistory = [...qaTurns, { role: 'user' as const, text: q }];
    setQaTurns(nextHistory);
    setQaLoading(true);
    try {
      const res = await authFetch('/api/bluwup/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contextId: activeContextId || undefined,
          question: q,
          history: qaTurns.slice(-6),
          fallbackReport: activeReport,
        }),
      });
      const data = (await res.json()) as { answer?: string; error?: string };
      if (!res.ok) throw new Error(data.error || 'Réponse indisponible.');
      setQaTurns((prev) => [
        ...prev,
        { role: 'assistant', text: data.answer || 'Analyse terminée.' },
      ]);
    } catch (err) {
      setQaTurns((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: `Erreur : ${err instanceof Error ? err.message : 'Impossible de répondre.'}`,
        },
      ]);
    } finally {
      setQaLoading(false);
    }
  };

  const openSavedAnalysis = (item: PrunelleVisionAnalysis) => {
    try {
      const parsed = JSON.parse(item.reportJson) as PrunelleVisionReport;
      setActiveReport(parsed);
      setActiveContextId(null);
      setQaTurns([]);
      setRightViewMode('report');
      setError(null);
    } catch {
      setError('Impossible de charger ce rapport sauvegardé.');
    }
  };

  const triggerExport = (format: 'pdf' | 'txt') => {
    if (!activeReport) return;
    setExportMenuOpen(false);
    try {
      const filename =
        format === 'pdf'
          ? exportVisionReportAsPdf(activeReport)
          : exportVisionReportAsText(activeReport);
      setExportNotice(`Rapport téléchargé : ${filename}`);
      setTimeout(() => setExportNotice(null), 3800);
    } catch {
      setError("Impossible d'exporter le rapport pour le moment.");
    }
  };

  const assignForComparison = (role: 'before' | 'after', itemId: string) => {
    if (role === 'before') {
      if (itemId === afterAnalysisId && analyses.length >= 2) {
        const alt = analyses.find((a) => a.id !== itemId);
        if (alt) setAfterAnalysisId(alt.id);
      }
      setBeforeAnalysisId(itemId);
    } else {
      if (itemId === beforeAnalysisId && analyses.length >= 2) {
        const alt = analyses.find((a) => a.id !== itemId);
        if (alt) setBeforeAnalysisId(alt.id);
      }
      setAfterAnalysisId(itemId);
    }
    setRightViewMode('compare');
  };

  const formatReportForChat = (r: PrunelleVisionReport): string => {
    const topStrengths = (r.strengths || []).slice(0, 3).map((s) => `• ${s}`).join('\n');
    const topImprovements = (r.improvements || []).slice(0, 3).map((s) => `• ${s}`).join('\n');
    return `🎬 PRUNELLE VISION — ${r.title} (${r.overallScore}/100)\n\n${r.summary}\n\n✅ Points forts :\n${topStrengths}\n\n🚀 Pistes d'amélioration :\n${topImprovements}`;
  };

  return (
    <div className="h-full overflow-y-auto bg-[#F7F9F8] dark:bg-[#0B0F10]">
      <div className="max-w-5xl mx-auto p-4 sm:p-6 lg:p-8 space-y-6 pb-12">
        {/* Distinct PRUNELLE VISION Header (Independent Obsidian-Emerald Studio) */}
        <header className="rounded-2xl bg-gradient-to-br from-[#0F2421] via-[#122D29] to-[#0B1716] text-white p-5 sm:p-6 border border-emerald-400/20 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/20 border border-emerald-400/35 flex items-center justify-center shrink-0">
              <ScanEye className="w-6 h-6 text-emerald-300" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="font-display text-lg sm:text-xl font-bold tracking-tight">
                  BLUW UP · PRUNELLE VISION
                </h1>
                <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/30 text-[10px] font-semibold uppercase tracking-wider text-emerald-200">
                  IA Analyse Vidéo Réelle
                </span>
              </div>
              <p className="text-xs sm:text-sm text-emerald-100/75 mt-1">
                Analyse multimodale réelle : compréhension de contexte, scènes, mouvements, erreurs observables et questions interactives sur vos vidéos (jusqu’à 100 Mo) ou liens autorisés.
              </p>
            </div>
          </div>

          <div className="px-3.5 py-2.5 rounded-xl bg-black/30 border border-white/10 text-right shrink-0 self-start sm:self-center">
            <p className="text-[10px] uppercase tracking-wider text-emerald-200/75">
              Quota gratuit du jour
            </p>
            <p className="font-display text-base font-bold font-mono-tabular text-emerald-300">
              {remainingQuota} / {DAILY_FREE_QUOTA} restantes
            </p>
          </div>
        </header>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Input Studio + History */}
          <div className="lg:col-span-5 space-y-5">
            <form
              onSubmit={runAnalysis}
              className="bg-white dark:bg-[#121819] border border-black/8 dark:border-white/10 rounded-2xl p-5 space-y-4"
            >
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#EEF2F1] dark:bg-[#1A2223]">
                <button
                  type="button"
                  onClick={() => setSourceTab('upload')}
                  className={`min-h-[38px] rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                    sourceTab === 'upload'
                      ? 'bg-white dark:bg-[#0F1415] text-[#0F2421] dark:text-emerald-300 shadow-xs'
                      : 'text-[#5A6B68] dark:text-[#8FA39F]'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Importer vidéo</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSourceTab('link')}
                  className={`min-h-[38px] rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                    sourceTab === 'link'
                      ? 'bg-white dark:bg-[#0F1415] text-[#0F2421] dark:text-emerald-300 shadow-xs'
                      : 'text-[#5A6B68] dark:text-[#8FA39F]'
                  }`}
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>Lien public</span>
                </button>
              </div>

              {sourceTab === 'upload' ? (
                <div className="space-y-3">
                  <label className="min-h-[112px] p-4 rounded-xl border border-dashed border-emerald-700/35 dark:border-emerald-400/30 bg-[#F4F8F7] dark:bg-[#0D1314] flex flex-col items-center justify-center gap-2 text-center cursor-pointer hover:border-emerald-600 transition-colors">
                    <Film className="w-6 h-6 text-emerald-700 dark:text-emerald-400" />
                    <span className="text-xs font-semibold">
                      {videoFile ? videoFile.name : 'Choisir une vidéo depuis la galerie'}
                    </span>
                    <span className="text-[11px] text-[#5F6F6C] dark:text-[#8A9D99]">
                      MP4, WebM, MOV, MKV, 3GP, AVI · Conversion serveur automatique si besoin
                    </span>
                    <input
                      type="file"
                      accept="video/*,.mp4,.webm,.mov,.m4v,.mkv,.avi,.3gp,.3g2,.ogv,.mpeg"
                      onChange={handleVideoFileSelect}
                      className="hidden"
                    />
                  </label>

                  {videoPreviewUrl && (
                    <video
                      src={videoPreviewUrl}
                      controls
                      className="w-full max-h-44 rounded-xl bg-black object-contain"
                    />
                  )}

                  {browserCompatNote && (
                    <p className="text-[11px] text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/35 border border-amber-300/60 dark:border-amber-800/60 rounded-xl px-3 py-2">
                      {browserCompatNote}
                    </p>
                  )}

                  {extractedMeta && !extractedMeta.browserDecodeUnsupported && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[11px] text-[#5A6B68] dark:text-[#8FA39F] font-mono-tabular">
                        <span>
                          {extractedMeta.width}×{extractedMeta.height} ·{' '}
                          {extractedMeta.durationSec.toFixed(1)}s
                        </span>
                        <span>{extractedMeta.frames.length} séquences extraites</span>
                      </div>
                      <div className="flex gap-1.5 overflow-x-auto pb-1">
                        {extractedMeta.frames.map((fr, idx) => (
                          <img
                            key={idx}
                            src={fr.dataUrl}
                            alt={`Séquence ${idx + 1}`}
                            className="h-12 w-16 rounded-lg object-cover shrink-0 border border-black/10 dark:border-white/10"
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  <label className="block text-xs font-medium">
                    URL publique compatible (YouTube, TikTok, Vimeo, MP4 direct)
                  </label>
                  <input
                    type="url"
                    value={publicUrl}
                    onChange={(e) => setPublicUrl(e.target.value)}
                    placeholder="https://www.youtube.com/watch?v=..."
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#F4F8F7] dark:bg-[#0D1314] border border-black/10 dark:border-white/10 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-600/35"
                  />
                  <p className="text-[11px] text-[#5F6F6C] dark:text-[#8A9D99]">
                    Analyse les métadonnées publiques et vignettes vérifiées (ou le flux direct pour un MP4 public).
                  </p>
                </div>
              )}

              <div className="space-y-2">
                <label className="block text-xs font-medium">
                  Axe d’analyse prioritaire (optionnel)
                </label>
                <input
                  type="text"
                  maxLength={200}
                  value={focusQuestion}
                  onChange={(e) => setFocusQuestion(e.target.value)}
                  placeholder="Ex : Évalue l’accroche des 3 premières secondes et le montage..."
                  className="w-full min-h-[40px] px-3.5 rounded-xl bg-[#F4F8F7] dark:bg-[#0D1314] border border-black/10 dark:border-white/10 text-xs"
                />
                <div className="flex flex-wrap gap-1.5">
                  {[
                    'Qualité visuelle & lumière',
                    'Montage & transitions',
                    'Potentiel TikTok / Reels',
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setFocusQuestion(preset)}
                      className="px-2.5 py-1 rounded-lg bg-[#EEF2F1] dark:bg-[#1A2223] text-[11px] hover:text-emerald-700 dark:hover:text-emerald-300"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              {(analyzing || progressPct > 0) && (
                <div className="space-y-1.5 p-3 rounded-xl bg-[#EEF6F4] dark:bg-[#10211E] border border-emerald-600/25">
                  <div className="flex items-center justify-between text-xs font-medium text-emerald-800 dark:text-emerald-300">
                    <span className="flex items-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>{progressLabel || 'Analyse en cours...'}</span>
                    </span>
                    <span className="font-mono-tabular">{progressPct}%</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-emerald-600 transition-all duration-300"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>
              )}

              {linkBlockedInfo && (
                <div className="text-xs text-amber-900 dark:text-amber-100 bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-800/60 rounded-xl p-3.5 space-y-2.5">
                  <div className="flex items-start gap-2">
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-300" />
                    <p className="leading-relaxed">{linkBlockedInfo}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setLinkBlockedInfo(null);
                      setError(null);
                      setSourceTab('upload');
                    }}
                    className="min-h-[36px] px-3 rounded-lg bg-[#0F5C4D] hover:bg-[#0C4A3E] text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Importer la vidéo depuis la galerie</span>
                  </button>
                </div>
              )}

              {error && (
                <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-xl p-3 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={analyzing || remainingQuota <= 0}
                className="w-full min-h-[44px] px-4 rounded-xl bg-[#0F5C4D] hover:bg-[#0C4A3E] text-white text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50 transition-colors"
              >
                <ScanEye className="w-4 h-4" />
                <span>{analyzing ? 'Analyse en cours...' : 'Lancer PRUNELLE VISION'}</span>
              </button>
            </form>

            {/* Saved History */}
            <div className="bg-white dark:bg-[#121819] border border-black/8 dark:border-white/10 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-sm font-bold flex items-center gap-2">
                  <History className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  <span>Historique des analyses ({analyses.length})</span>
                </h2>
                {analyses.length >= 2 && (
                  <button
                    type="button"
                    onClick={() =>
                      setRightViewMode((m) => (m === 'compare' ? 'report' : 'compare'))
                    }
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 transition-colors ${
                      rightViewMode === 'compare'
                        ? 'bg-[#0F5C4D] text-white'
                        : 'bg-[#EEF6F4] dark:bg-[#10211E] text-emerald-800 dark:text-emerald-300 border border-emerald-600/20'
                    }`}
                  >
                    <GitCompare className="w-3 h-3" />
                    <span>Avant / Après</span>
                  </button>
                )}
              </div>

              {analyses.length === 0 ? (
                <p className="text-xs text-[#5F6F6C] dark:text-[#8A9D99] py-4 text-center">
                  Vos rapports d’analyse vidéo apparaîtront ici.
                </p>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {analyses.map((item) => {
                    const isBefore = rightViewMode === 'compare' && item.id === beforeAnalysisId;
                    const isAfter = rightViewMode === 'compare' && item.id === afterAnalysisId;
                    return (
                      <div
                        key={item.id}
                        className={`p-3 rounded-xl bg-[#F4F8F7] dark:bg-[#0D1314] border flex items-center justify-between gap-2 ${
                          isAfter
                            ? 'border-emerald-500/60'
                            : isBefore
                            ? 'border-slate-400/60'
                            : 'border-black/6 dark:border-white/8'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => openSavedAnalysis(item)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center gap-2">
                            <span className="px-1.5 py-0.5 rounded bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 font-mono-tabular text-[10px] font-bold">
                              {item.overallScore}/100
                            </span>
                            <p className="text-xs font-semibold truncate">{item.title}</p>
                          </div>
                          <p className="text-[11px] text-[#5F6F6C] dark:text-[#8A9D99] truncate mt-0.5">
                            {item.sourceType === 'upload' ? 'Galerie' : 'Lien public'} ·{' '}
                            {formatRelativeDay(item.createdAt)}
                          </p>
                        </button>

                        {analyses.length >= 2 && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => assignForComparison('before', item.id)}
                              title="Définir comme version Avant (v1)"
                              className={`px-1.5 py-1 rounded text-[10px] font-bold transition-colors ${
                                item.id === beforeAnalysisId && rightViewMode === 'compare'
                                  ? 'bg-slate-700 text-white'
                                  : 'bg-black/6 dark:bg-white/10 text-[#5A6B68] dark:text-[#9CB0AC] hover:text-emerald-700'
                              }`}
                            >
                              v1
                            </button>
                            <button
                              type="button"
                              onClick={() => assignForComparison('after', item.id)}
                              title="Définir comme version Après (v2)"
                              className={`px-1.5 py-1 rounded text-[10px] font-bold transition-colors ${
                                item.id === afterAnalysisId && rightViewMode === 'compare'
                                  ? 'bg-[#0F5C4D] text-white'
                                  : 'bg-black/6 dark:bg-white/10 text-[#5A6B68] dark:text-[#9CB0AC] hover:text-emerald-700'
                              }`}
                            >
                              v2
                            </button>
                          </div>
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            deleteDoc(
                              doc(db, 'users', currentProfile.uid, 'visionAnalyses', item.id)
                            )
                          }
                          className="w-8 h-8 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 text-red-600 flex items-center justify-center shrink-0"
                          aria-label="Supprimer l’analyse"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Structured Report OR Avant/Après Visual Comparison */}
          <div className="lg:col-span-7 space-y-4">
            <div className="flex items-center justify-between gap-2 p-1 rounded-xl bg-[#EEF2F1] dark:bg-[#1A2223] w-fit">
              <button
                type="button"
                onClick={() => setRightViewMode('report')}
                className={`min-h-[34px] px-3.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                  rightViewMode === 'report'
                    ? 'bg-white dark:bg-[#0F1415] text-[#0F2421] dark:text-emerald-300 shadow-2xs'
                    : 'text-[#5A6B68] dark:text-[#8FA39F]'
                }`}
              >
                <Clapperboard className="w-3.5 h-3.5" />
                <span>Rapport d’analyse</span>
              </button>
              <button
                type="button"
                onClick={() => setRightViewMode('compare')}
                className={`min-h-[34px] px-3.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                  rightViewMode === 'compare'
                    ? 'bg-white dark:bg-[#0F1415] text-[#0F2421] dark:text-emerald-300 shadow-2xs'
                    : 'text-[#5A6B68] dark:text-[#8FA39F]'
                }`}
              >
                <GitCompare className="w-3.5 h-3.5" />
                <span>Avant / Après</span>
              </button>
            </div>

            {rightViewMode === 'compare' ? (
              <VisionBeforeAfterView
                analyses={analyses}
                beforeId={beforeAnalysisId}
                afterId={afterAnalysisId}
                onChangeBefore={setBeforeAnalysisId}
                onChangeAfter={setAfterAnalysisId}
                onSwapVersions={() => {
                  setBeforeAnalysisId(afterAnalysisId);
                  setAfterAnalysisId(beforeAnalysisId);
                }}
                onOpenSingleReport={(item) => openSavedAnalysis(item)}
              />
            ) : !activeReport ? (
              <div className="bg-white dark:bg-[#121819] border border-black/8 dark:border-white/10 rounded-2xl p-10 text-center space-y-3">
                <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 mx-auto flex items-center justify-center">
                  <Clapperboard className="w-7 h-7 text-emerald-700 dark:text-emerald-400" />
                </div>
                <h2 className="font-display text-base font-bold">
                  Prêt pour une analyse cinématographique & sociale
                </h2>
                <p className="text-xs sm:text-sm text-[#5F6F6C] dark:text-[#8A9D99] max-w-md mx-auto leading-relaxed">
                  Importez une vidéo de votre galerie pour obtenir un découpage scène par scène, une critique de rythme, la qualité d’image et des conseils concrets d’amélioration.
                </p>
              </div>
            ) : (
              <div className="bg-white dark:bg-[#121819] border border-black/8 dark:border-white/10 rounded-2xl p-5 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-black/6 dark:border-white/8">
                  <div className="space-y-1 min-w-0 flex-1">
                    <h2 className="font-display text-lg font-bold tracking-tight">
                      {activeReport.title}
                    </h2>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-xs text-[#5F6F6C] dark:text-[#8A9D99] truncate">
                        Source : {activeReport.sourceLabel}
                      </p>
                      {activeReport.analysisCoverage && (
                        <span className="px-2 py-0.5 rounded bg-emerald-600/15 text-emerald-800 dark:text-emerald-300 text-[10px] font-semibold">
                          {activeReport.analysisCoverage === 'full_video_audio'
                            ? 'Vidéo + Audio complets'
                            : activeReport.analysisCoverage === 'direct_video_stream'
                            ? 'Flux vidéo direct'
                            : 'Images clés extraites'}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <div className="px-3.5 py-2 rounded-xl bg-emerald-600/12 border border-emerald-600/25 text-center">
                      <span className="block text-[10px] uppercase font-semibold text-emerald-700 dark:text-emerald-300">
                        Score global
                      </span>
                      <span className="font-display text-lg font-bold font-mono-tabular text-emerald-800 dark:text-emerald-200">
                        {activeReport.overallScore}/100
                      </span>
                    </div>

                    {/* Export report dropdown (PDF / TXT) */}
                    <div className="relative" ref={exportMenuRef}>
                      <button
                        type="button"
                        onClick={() => setExportMenuOpen((v) => !v)}
                        className="min-h-[40px] px-3 rounded-xl border border-emerald-700/30 dark:border-emerald-400/30 bg-[#EEF6F4] dark:bg-[#10211E] hover:bg-emerald-100 dark:hover:bg-[#142C27] text-emerald-900 dark:text-emerald-200 text-xs font-semibold flex items-center gap-1.5 transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Exporter le rapport</span>
                        <ChevronDown className="w-3.5 h-3.5 opacity-75" />
                      </button>

                      {exportMenuOpen && (
                        <div className="absolute right-0 mt-1.5 w-52 rounded-xl bg-white dark:bg-[#151D1E] border border-black/10 dark:border-white/12 shadow-xl py-1.5 z-30">
                          <button
                            type="button"
                            onClick={() => triggerExport('pdf')}
                            className="w-full px-3.5 py-2 text-left text-xs font-medium hover:bg-[#F4F8F7] dark:hover:bg-white/5 flex items-center gap-2.5"
                          >
                            <FileDown className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                            <div>
                              <p className="font-semibold">Format PDF (.pdf)</p>
                              <p className="text-[10px] text-[#5F6F6C] dark:text-[#8A9D99]">
                                Mise en page prête à partager
                              </p>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => triggerExport('txt')}
                            className="w-full px-3.5 py-2 text-left text-xs font-medium hover:bg-[#F4F8F7] dark:hover:bg-white/5 flex items-center gap-2.5"
                          >
                            <FileText className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                            <div>
                              <p className="font-semibold">Texte brut (.txt)</p>
                              <p className="text-[10px] text-[#5F6F6C] dark:text-[#8A9D99]">
                                Portabilité universelle UTF-8
                              </p>
                            </div>
                          </button>
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => setShareText(formatReportForChat(activeReport))}
                      className="min-h-[40px] px-3.5 rounded-xl bg-[#0F5C4D] hover:bg-[#0C4A3E] text-white text-xs font-medium flex items-center gap-1.5"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      <span>Partager</span>
                    </button>
                  </div>
                </div>

                {exportNotice && (
                  <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{exportNotice}</span>
                  </div>
                )}

                {activeReport.limitationsNote && (
                  <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{activeReport.limitationsNote}</span>
                  </div>
                )}

                <div className="p-4 rounded-xl bg-[#F4F8F7] dark:bg-[#0D1314] space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                    Compréhension du contexte & résumé
                  </h3>
                  {activeReport.contextAndTopic && (
                    <p className="text-xs sm:text-sm font-medium text-[#1D2B28] dark:text-[#DDEAE7] leading-relaxed">
                      {activeReport.contextAndTopic}
                    </p>
                  )}
                  <p className="text-xs sm:text-sm leading-relaxed text-[#3B4A47] dark:text-[#B9C8C5]">
                    {activeReport.summary}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="p-4 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200/70 dark:border-emerald-900/40 space-y-2">
                    <h3 className="text-xs font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Points forts</span>
                    </h3>
                    <ul className="space-y-1.5 text-xs leading-relaxed">
                      {(activeReport.strengths || []).map((st, idx) => (
                        <li key={idx}>• {st}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="p-4 rounded-xl bg-rose-50/70 dark:bg-rose-950/20 border border-rose-200/70 dark:border-rose-900/40 space-y-2">
                    <h3 className="text-xs font-bold text-rose-800 dark:text-rose-300 flex items-center gap-1.5">
                      <AlertCircle className="w-4 h-4" />
                      <span>Points faibles à corriger</span>
                    </h3>
                    <ul className="space-y-1.5 text-xs leading-relaxed">
                      {(activeReport.weaknesses || []).map((wk, idx) => (
                        <li key={idx}>• {wk}</li>
                      ))}
                    </ul>
                  </div>
                </div>

                {/* Observable Technical / Editorial Errors */}
                {activeReport.observableErrors && activeReport.observableErrors.length > 0 && (
                  <div className="space-y-2.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                      <ShieldAlert className="w-3.5 h-3.5" />
                      <span>Erreurs observables détectées ({activeReport.observableErrors.length})</span>
                    </h3>
                    <div className="space-y-2">
                      {activeReport.observableErrors.map((errItem, idx) => (
                        <div
                          key={idx}
                          className="p-3.5 rounded-xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-900/40 space-y-1"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-bold text-amber-900 dark:text-amber-200">
                              {errItem.category}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                  errItem.severity === 'majeure'
                                    ? 'bg-red-600/15 text-red-700 dark:text-red-300'
                                    : errItem.severity === 'modérée'
                                    ? 'bg-amber-600/20 text-amber-800 dark:text-amber-300'
                                    : 'bg-slate-500/15 text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                {errItem.severity}
                              </span>
                              <span className="px-2 py-0.5 rounded bg-black/8 dark:bg-white/10 font-mono-tabular text-[11px] font-semibold">
                                {errItem.timestamp}
                              </span>
                            </div>
                          </div>
                          <p className="text-xs text-[#3C4A47] dark:text-[#D1DCDA]">
                            {errItem.description}
                          </p>
                          <p className="text-[11px] font-medium text-emerald-800 dark:text-emerald-300">
                            Solution : {errItem.fixSuggestion}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Scene Breakdown Timeline */}
                {activeReport.scenes?.length > 0 && (
                  <div className="space-y-2.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#5A6B68] dark:text-[#8FA39F] flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Scènes, mouvements & moments clés</span>
                    </h3>
                    <div className="space-y-2">
                      {activeReport.scenes.map((sc, idx) => (
                        <div
                          key={idx}
                          className="p-3.5 rounded-xl bg-[#F7F9F8] dark:bg-[#0D1314] border border-black/6 dark:border-white/8 space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold">{sc.title}</span>
                            <span className="px-2 py-0.5 rounded bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 font-mono-tabular text-[11px] font-semibold">
                              {sc.timestamp}
                            </span>
                          </div>
                          <p className="text-xs text-[#3C4A47] dark:text-[#C5D1CE]">
                            {sc.visualNotes}
                          </p>
                          {sc.movementNotes && (
                            <p className="text-[11px] text-[#455653] dark:text-[#A5B7B3]">
                              Mouvements : {sc.movementNotes}
                            </p>
                          )}
                          <p className="text-[11px] text-[#5F6F6C] dark:text-[#8A9D99]">
                            Transition : {sc.transitionNotes}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="p-3.5 rounded-xl bg-[#F4F8F7] dark:bg-[#0D1314] space-y-1">
                    <h4 className="text-[11px] font-bold uppercase text-emerald-700 dark:text-emerald-400">
                      Montage & Rythme
                    </h4>
                    <p className="text-xs leading-relaxed">{activeReport.pacingAndEditing}</p>
                  </div>
                  <div className="p-3.5 rounded-xl bg-[#F4F8F7] dark:bg-[#0D1314] space-y-1">
                    <h4 className="text-[11px] font-bold uppercase text-emerald-700 dark:text-emerald-400">
                      Qualité Visuelle
                    </h4>
                    <p className="text-xs leading-relaxed">{activeReport.visualQuality}</p>
                  </div>
                  <div className="p-3.5 rounded-xl bg-[#F4F8F7] dark:bg-[#0D1314] space-y-1">
                    <h4 className="text-[11px] font-bold uppercase text-emerald-700 dark:text-emerald-400">
                      Accroche (Hook)
                    </h4>
                    <p className="text-xs leading-relaxed">{activeReport.hookAnalysis}</p>
                  </div>
                </div>

                {/* Improvements & Hashtags */}
                <div className="p-4 rounded-xl bg-[#EEF6F4] dark:bg-[#10211E] border border-emerald-600/20 space-y-2.5">
                  <h3 className="text-xs font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                    <TrendingUp className="w-4 h-4" />
                    <span>Améliorations recommandées</span>
                  </h3>
                  <ul className="space-y-1.5 text-xs leading-relaxed">
                    {(activeReport.improvements || []).map((imp, idx) => (
                      <li key={idx}>• {imp}</li>
                    ))}
                  </ul>
                  {activeReport.suggestedHashtags?.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-2">
                      {activeReport.suggestedHashtags.map((tag, idx) => (
                        <span
                          key={idx}
                          className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-lg bg-white/80 dark:bg-black/30 text-[11px] font-medium text-emerald-800 dark:text-emerald-300"
                        >
                          <Hash className="w-3 h-3" />
                          <span>{tag.replace(/^#/, '')}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="pt-2 border-t border-black/6 dark:border-white/8 text-xs text-[#4B5855] dark:text-[#AFC0BC] flex items-start gap-2">
                  <Sparkles className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <p>{activeReport.conclusion}</p>
                </div>

                {/* Interactive Q&A with Bluw Up about this video */}
                <div className="pt-4 border-t border-black/8 dark:border-white/10 space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>Poser une question à Bluw Up sur cette vidéo</span>
                  </h3>
                  {qaTurns.length > 0 && (
                    <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                      {qaTurns.map((turn, idx) => (
                        <div
                          key={idx}
                          className={`p-3 rounded-xl text-xs leading-relaxed ${
                            turn.role === 'user'
                              ? 'bg-[#0F5C4D] text-white ml-6'
                              : 'bg-[#F4F8F7] dark:bg-[#0D1314] border border-black/6 dark:border-white/8 mr-6 flex items-start gap-2'
                          }`}
                        >
                          {turn.role === 'assistant' && (
                            <Bot className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                          )}
                          <span className="whitespace-pre-wrap">{turn.text}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  <form onSubmit={handleAskBluwUp} className="flex gap-2">
                    <input
                      type="text"
                      maxLength={800}
                      value={qaInput}
                      onChange={(e) => setQaInput(e.target.value)}
                      placeholder="Ex : Que se passe-t-il à 0:04 ? Quel cadrage corriger ?"
                      className="flex-1 min-h-[40px] px-3.5 rounded-xl bg-[#F4F8F7] dark:bg-[#0D1314] border border-black/10 dark:border-white/10 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-600/35"
                    />
                    <button
                      type="submit"
                      disabled={qaLoading || !qaInput.trim()}
                      className="min-h-[40px] px-4 rounded-xl bg-[#0F5C4D] hover:bg-[#0C4A3E] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                    >
                      {qaLoading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5" />
                      )}
                      <span>Demander</span>
                    </button>
                  </form>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Video Quality Evolution Dashboard (Recharts) */}
        <VisionScoreDashboard
          analyses={analyses}
          onSelectAnalysis={(item) => openSavedAnalysis(item)}
        />
      </div>

      {/* Share report modal */}
      {shareText && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#121819] border border-black/10 dark:border-white/10 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold">
                Envoyer l’analyse dans une discussion
              </h3>
              <button type="button" onClick={() => setShareText(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-60 overflow-y-auto divide-y divide-black/6 dark:divide-white/8">
              {conversations.length === 0 ? (
                <p className="text-xs text-[#6E6474] py-4 text-center">
                  Créez d’abord une discussion.
                </p>
              ) : (
                conversations.map((conv) => (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={async () => {
                      await onShareToConversation(conv.id, shareText);
                      setShareText(null);
                    }}
                    className="w-full py-3 px-2 text-left text-sm font-medium hover:bg-black/5 dark:hover:bg-white/5 flex items-center justify-between rounded-lg"
                  >
                    <span className="truncate">
                      {conv.title ||
                        Object.entries(conv.participantNames || {})
                          .filter(([id]) => id !== currentProfile.uid)
                          .map(([, name]) => name)
                          .join(', ') ||
                        'Discussion'}
                    </span>
                    <Send className="w-3.5 h-3.5 text-emerald-700" />
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
