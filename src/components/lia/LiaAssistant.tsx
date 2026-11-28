import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  AlertTriangle,
  BookOpen,
  Bot,
  Brain,
  Check,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Cpu,
  Download,
  FileText,
  Film,
  GraduationCap,
  HeartHandshake,
  Image as ImageIcon,
  Languages,
  LayoutGrid,
  Loader2,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  MoreVertical,
  Paperclip,
  Pause,
  Pencil,
  PenLine,
  PhoneCall,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Video,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  db,
  formatRelativeDay,
  generateSafeId,
  handleFirestoreError,
  isOfflineFirestoreError,
  OperationType,
} from '../../lib/firebase';
import { authFetch } from '../../lib/apiClient';
import { enqueueOfflineMutation } from '../../lib/offlineQueue';
import {
  blobToDataUrl,
  compressImageToDataUrl,
  extractVideoFrames,
  uploadMediaFile,
} from '../../lib/mediaUtils';
import {
  cacheLiaAudioBlob,
  getCachedLiaAudioUrl,
  readSwrCache,
  writeSwrCache,
} from '../../lib/mediaCache';
import {
  USER_MEMORY_CATEGORIES,
  addManualUserMemory,
  clearAllUserMemories,
  deleteUserMemory,
  extractUserMemoryContext,
  inferMemoryType,
  markUserMemoriesRecalled,
  readCachedUserMemories,
  saveExtractedUserMemories,
  subscribeToUserMemories,
  updateUserMemory,
  type UserMemoryCandidate,
} from '../../lib/userMemoryService';
import {
  BANTER_LEVEL_OPTIONS,
  LIA_PERSONAS,
  LIA_VOICES,
  broadcastLiaPrefsUpdated,
  detectConversationExpression,
  getDefaultVoiceForPersona,
  normalizeCompanionPrefs,
} from '../../lib/liaPersonas';
import {
  buildBoardCacheKey,
  compactBoardForFirestore,
  detectVisualBoardIntent,
  getCachedLiaBoard,
  setCachedLiaBoard,
} from '../../lib/liaBoardCache';
import {
  LIA_CHARACTER_STATE_LABELS,
  type LiaCharacterState,
} from '../../lib/liaAnimationController';
import { liaOfflineBridge } from '../../lib/liaOfflineBridge';
import { getOfflineModelSpec } from '../../lib/liaOfflineCatalog';
import {
  addOfflineEncryptedMemory,
  extractOfflineCandidateFacts,
  loadEncryptedOfflineMemories,
} from '../../lib/liaOfflineMemory';
import {
  listenOfflineSpeechOnce,
  speakOfflineReply,
  stopOfflineSpeech,
} from '../../lib/liaOfflineVoice';
import type {
  Conversation,
  LiaAvatarPersona,
  LiaBoardComplexity,
  LiaBoardHotspot,
  LiaBoardPayload,
  LiaCompanionPrefs,
  LiaCompanionTone,
  LiaEngineMode,
  LiaMessage,
  LiaOfflineEncryptedMemoryItem,
  LiaOfflineInferenceMetrics,
  LiaOfflineModelId,
  LiaOfflineModelLocalState,
  LiaVideoItem,
  LiaVideoScene,
  LiaVideoStoryboard,
  LiaVoiceName,
  UserMemoryItem,
  UserMemoryType,
  UserPublicProfile,
} from '../../types/prunelle';
import {
  LiaFocusParticles3D,
  type LiaFocusPhase,
  type VoiceTelemetryRef,
} from './LiaFocusParticles3D';
import { LiaLiveCallOverlay } from './LiaLiveCallOverlay';
import { LiaMessageBubble } from './LiaMessageBubble';
import { LiaPersonaSelectorModal } from './LiaPersonaSelectorModal';
import { LiaSmartBoard } from './LiaSmartBoard';
import { PrunelleRobotAvatar3D } from './PrunelleRobotAvatar3D';

const MEMORY_CATEGORIES = USER_MEMORY_CATEGORIES;

const MEMORY_TYPE_LABELS: Record<UserMemoryType, string> = {
  preference: 'Préférence',
  fact: 'Fait marquant',
  habit: 'Habitude',
  goal: 'Objectif',
  relationship: 'Relation',
};

const TONE_OPTIONS: Array<{ id: LiaCompanionTone; label: string; desc: string }> = [
  { id: 'auto', label: 'Naturel (Auto)', desc: 'S’adapte à ton humeur et ton style' },
  { id: 'pote', label: 'Meilleur pote', desc: 'Familier, spontané, proche et vrai' },
  { id: 'taquin', label: 'Taquin & drôle', desc: 'Blagues, piques gentilles et répartie' },
  { id: 'pose', label: 'Posé & attentif', desc: 'Chaleureux, direct, un peu plus calme' },
];

const DEFAULT_COMPANION_PREFS_BASE = normalizeCompanionPrefs(null, 'Kore');

function buildFriendGreeting(name: string, persona: LiaAvatarPersona = 'female'): string {
  const first = name.trim().split(/\s+/)[0] || 'toi';
  if (persona === 'male') {
    return `Salut ${first} ! C’est Léo (LIA). Quoi de neuf ? On parle de ce que tu veux.`;
  }
  return `Salut ${first} ! Quoi de neuf ? On discute de ce que tu veux.`;
}

const FRENCH_STOPWORDS = new Set([
  'avec', 'pour', 'dans', 'mais', 'donc', 'quoi', 'comment', 'pourquoi', 'quand',
  'vous', 'nous', 'elles', 'cette', 'cela', 'tout', 'tous', 'toutes', 'etre',
  'avoir', 'faire', 'dire', 'plus', 'moins', 'tres', 'bien', 'aussi', 'encore',
  'parce', 'comme', 'entre', 'sans', 'sous', 'chez', 'dont', 'quel', 'quelle',
  'suis', 'etais', 'serai', 'peux', 'veux', 'vais', 'fais', 'sais', 'salut',
]);

function normalizeSearchTokens(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !FRENCH_STOPWORDS.has(w));
}

function findRecalledHistory(
  allMessages: LiaMessage[],
  queryText: string,
  recentWindow = 14
): Array<{ role: 'user' | 'assistant'; text: string; createdAtLabel?: string }> {
  if (allMessages.length <= recentWindow) return [];
  const older = allMessages.slice(0, allMessages.length - recentWindow);
  const tokens = normalizeSearchTokens(queryText);
  if (tokens.length === 0) {
    // Fallback: pass a couple of substantive older user messages so LIA remembers prior threads
    return older
      .filter((m) => m.role === 'user' && m.text.length > 18 && m.text !== 'Message vocal')
      .slice(-3)
      .map((m) => ({
        role: m.role,
        text: m.text.slice(0, 260),
        createdAtLabel: formatRelativeDay(m.createdAt),
      }));
  }

  const scored = older
    .map((m, idx) => {
      const normalized = m.text
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
      let score = 0;
      for (const tok of tokens) {
        if (normalized.includes(tok)) score += 2;
      }
      if (score > 0 && m.role === 'user') score += 0.5;
      return { m, idx, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || b.idx - a.idx)
    .slice(0, 5)
    .sort((a, b) => a.idx - b.idx);

  return scored.map(({ m }) => ({
    role: m.role,
    text: m.text.slice(0, 260),
    createdAtLabel: formatRelativeDay(m.createdAt),
  }));
}


function formatVoiceSec(sec?: number): string {
  const s = Math.max(1, Math.round(sec || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? '0' : ''}${rem}`;
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const clean = base64.includes(',') ? base64.split(',')[1] : base64;
  const binStr = atob(clean);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

type LiaMode =
  | 'assistant'
  | 'companion'
  | 'translate'
  | 'homework'
  | 'draft'
  | 'explain'
  | 'summarize'
  | 'analyze';

interface LiaAssistantProps {
  currentProfile: UserPublicProfile;
  conversations: Conversation[];
  onSendDraftToConversation: (conversationId: string, text: string) => Promise<void>;
  onOpenLiaOfflineSettings?: () => void;
}

function drawSceneOnCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  scene: LiaVideoScene,
  img: HTMLImageElement | null,
  localProgress: number
) {
  const [c1, c2, c3] = scene.palette || ['#120F1A', '#6B2D5C', '#DFB5D5'];
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, c1 || '#120F1A');
  grad.addColorStop(1, c2 || '#6B2D5C');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  let scale = 1.0;
  let tx = 0;
  let ty = 0;
  const p = Math.max(0, Math.min(1, localProgress));

  if (scene.cameraMotion === 'zoom-in') {
    scale = 1 + p * 0.14;
  } else if (scene.cameraMotion === 'zoom-out') {
    scale = 1.14 - p * 0.14;
  } else if (scene.cameraMotion === 'pan-left') {
    scale = 1.12;
    tx = (0.5 - p) * w * 0.08;
  } else if (scene.cameraMotion === 'pan-right') {
    scale = 1.12;
    tx = (p - 0.5) * w * 0.08;
  } else {
    scale = 1.06 + Math.sin(p * Math.PI) * 0.06;
    ty = Math.sin(p * Math.PI * 2) * h * 0.025;
  }

  if (img && img.complete && img.naturalWidth > 0) {
    ctx.save();
    ctx.translate(w / 2 + tx, h / 2 + ty);
    ctx.scale(scale, scale);
    ctx.drawImage(img, -w / 2, -h / 2, w, h);
    ctx.restore();
  }

  // Subtle ambient vignette + cinematic subtitle bar
  const vignette = ctx.createLinearGradient(0, h * 0.65, 0, h);
  vignette.addColorStop(0, 'rgba(8,6,12,0)');
  vignette.addColorStop(1, 'rgba(8,6,12,0.88)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, h * 0.6, w, h * 0.4);

  // Scene pill
  ctx.fillStyle = 'rgba(18, 15, 26, 0.72)';
  ctx.beginPath();
  ctx.roundRect(22, 20, Math.min(w - 44, 300), 30, 8);
  ctx.fill();
  ctx.fillStyle = c3 || '#DFB5D5';
  ctx.font = '600 13px "Plus Jakarta Sans", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(`Scène ${scene.sceneNumber} · ${scene.title}`, 34, 35, 276);

  // Narration subtitle
  if (scene.narration) {
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `500 ${w > h ? 18 : 16}px "DM Sans", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const maxW = w - 64;
    const words = scene.narration.split(' ');
    const lines: string[] = [];
    let current = '';
    for (const word of words) {
      const next = current ? `${current} ${word}` : word;
      if (ctx.measureText(next).width > maxW) {
        if (current) lines.push(current);
        current = word;
      } else {
        current = next;
      }
    }
    if (current) lines.push(current);
    const startY = h - 22 - (lines.length - 1) * 24;
    lines.forEach((ln, idx) => {
      ctx.fillText(ln, w / 2, startY + idx * 24, maxW);
    });
  }
}

export function LiaAssistant({
  currentProfile,
  conversations,
  onSendDraftToConversation,
  onOpenLiaOfflineSettings,
}: LiaAssistantProps) {
  const [liaSection, setLiaSection] = useState<'chat' | 'video'>('chat');
  const [engineMode, setEngineMode] = useState<LiaEngineMode>(() =>
    liaOfflineBridge.getStoredEngineMode(currentProfile.uid)
  );
  const [isNetworkOnline, setIsNetworkOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [activeOfflineModelId, setActiveOfflineModelId] = useState<LiaOfflineModelId>(() =>
    liaOfflineBridge.getSelectedOfflineModelId(currentProfile.uid)
  );
  const [offlineModelStates, setOfflineModelStates] = useState<
    Record<LiaOfflineModelId, LiaOfflineModelLocalState>
  >(() => liaOfflineBridge.readModelStates());
  const [offlineMemories, setOfflineMemories] = useState<LiaOfflineEncryptedMemoryItem[]>([]);
  const [lastOfflineMetrics, setLastOfflineMetrics] =
    useState<LiaOfflineInferenceMetrics | null>(null);
  const [showReturnToOnlineBanner, setShowReturnToOnlineBanner] = useState(false);
  const usedOfflineDuringOutageRef = useRef(false);
  const [messages, setMessages] = useState<LiaMessage[]>(() => {
    const swr = readSwrCache<LiaMessage[]>(`prunelle_cached_lia_msgs_${currentProfile.uid}`, 120_000);
    return Array.isArray(swr?.data) ? swr.data : [];
  });
  const [memories, setMemories] = useState<UserMemoryItem[]>(() =>
    readCachedUserMemories(currentProfile.uid)
  );
  const [companionPrefs, setCompanionPrefs] = useState<Omit<LiaCompanionPrefs, 'ownerId' | 'updatedAt'>>(() => {
    const swr = readSwrCache<Omit<LiaCompanionPrefs, 'ownerId' | 'updatedAt'>>(
      `prunelle_swr_lia_prefs_${currentProfile.uid}`,
      86_400_000
    );
    return swr?.data ? normalizeCompanionPrefs(swr.data) : DEFAULT_COMPANION_PREFS_BASE;
  });
  const [showPersonaSelector, setShowPersonaSelector] = useState(false);
  const [liveCallOpen, setLiveCallOpen] = useState(false);
  const [showMemoryDrawer, setShowMemoryDrawer] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'memories' | 'personality'>('memories');
  const [memoryTypeFilter, setMemoryTypeFilter] = useState<'all' | 'preference' | 'fact' | 'habit'>('all');
  const [manualMemCategory, setManualMemCategory] = useState<string>('Préférence');
  const [manualMemFact, setManualMemFact] = useState('');
  const [editingMemId, setEditingMemId] = useState<string | null>(null);
  const [editingMemCategory, setEditingMemCategory] = useState<string>('Préférence');
  const [editingMemFact, setEditingMemFact] = useState('');
  const [memorySearchFilter, setMemorySearchFilter] = useState('');
  const [confirmClearAllMemories, setConfirmClearAllMemories] = useState(false);
  const [showTopicSearch, setShowTopicSearch] = useState(false);
  const [topicQuery, setTopicQuery] = useState('');

  const [mode, setMode] = useState<LiaMode>('companion');
  const [input, setInput] = useState('');
  const [pendingImage, setPendingImage] = useState<{
    dataUrl: string;
    mimeType: string;
  } | null>(null);
  const [pendingDocument, setPendingDocument] = useState<{
    name: string;
    mimeType: string;
    dataUrl?: string;
    textContent?: string;
  } | null>(null);
  const [pendingVideo, setPendingVideo] = useState<{
    name: string;
    frames: string[];
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [streamingReply, setStreamingReply] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [failedRetryText, setFailedRetryText] = useState<string | null>(null);
  const [shareText, setShareText] = useState<string | null>(null);
  const [focusMode, setFocusMode] = useState(false);
  const [focusEntered, setFocusEntered] = useState(false);
  const [focusVisualMode, setFocusVisualMode] = useState<'robot' | 'particles'>('robot');
  const [compactRobot, setCompactRobot] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );
  const chatAbortRef = useRef<AbortController | null>(null);
  const [happyUntilMs, setHappyUntilMs] = useState(0);
  const [greetingAutoplayBlocked, setGreetingAutoplayBlocked] = useState(false);
  const [geminiReady, setGeminiReady] = useState<boolean | null>(null);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [characterState, setCharacterState] = useState<LiaCharacterState>('idle');
  const [voiceOutputEnabled, setVoiceOutputEnabled] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem(`prunelle_lia_voice_out_${currentProfile.uid}`);
      if (saved === 'false') return false;
    } catch {
      // Ignore storage read error
    }
    return true;
  });
  const [voiceVolume, setVoiceVolume] = useState<number>(() => {
    try {
      const saved = window.localStorage.getItem(`prunelle_lia_voice_vol_${currentProfile.uid}`);
      const parsed = saved ? Number(saved) : NaN;
      if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 2) {
        return parsed;
      }
    } catch {
      // Ignore storage read error
    }
    return 1.2;
  });
  const [liveTranscript, setLiveTranscript] = useState('');

  // Multimodal AI Voice Selection, Voice Recording & Playback state
  const [selectedVoice, setSelectedVoice] = useState<LiaVoiceName>(() => {
    try {
      const saved = window.localStorage.getItem(`prunelle_lia_voice_${currentProfile.uid}`);
      if (saved === 'Kore' || saved === 'Zephyr' || saved === 'Puck' || saved === 'Charon' || saved === 'Fenrir') {
        return saved;
      }
    } catch {
      // Ignore storage read error
    }
    return companionPrefs.voiceName || getDefaultVoiceForPersona(companionPrefs.avatarGender || 'female');
  });
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [processingVoice, setProcessingVoice] = useState(false);
  const [previewingVoice, setPreviewingVoice] = useState(false);
  const [playingMsgId, setPlayingMsgId] = useState<string | null>(null);
  const [loadingAudioMsgId, setLoadingAudioMsgId] = useState<string | null>(null);
  const [audioProgress, setAudioProgress] = useState<Record<string, number>>({});
  const [localAudioUrls, setLocalAudioUrls] = useState<Record<string, string>>({});
  const [expandedTranscripts, setExpandedTranscripts] = useState<Record<string, boolean>>({});

  // Studio Vidéo LIA state
  const [videoPrompt, setVideoPrompt] = useState('');
  const [videoRatio, setVideoRatio] = useState<'16:9' | '9:16'>('16:9');
  const [videoDuration, setVideoDuration] = useState<60 | 90 | 120>(60);
  const [refImage, setRefImage] = useState<{ dataUrl: string; mimeType: string } | null>(null);
  const [generatingVideo, setGeneratingVideo] = useState(false);
  const [activeStoryboard, setActiveStoryboard] = useState<LiaVideoStoryboard | null>(null);
  const [savedVideos, setSavedVideos] = useState<LiaVideoItem[]>([]);
  const [isPlayingPreview, setIsPlayingPreview] = useState(true);
  const [previewTimeSec, setPreviewTimeSec] = useState(0);
  const [exportingWebm, setExportingWebm] = useState(false);
  const [exportPct, setExportPct] = useState(0);

  // Smart Visual Whiteboard state ("Tableau Intelligent")
  const [activeBoard, setActiveBoard] = useState<LiaBoardPayload | null>(null);
  const [boardOpen, setBoardOpen] = useState(false);
  const [boardLoading, setBoardLoading] = useState(false);
  const [boardRefining, setBoardRefining] = useState(false);
  const [activeStepIndex, setActiveStepIndex] = useState(0);
  const [selectedHotspotId, setSelectedHotspotId] = useState<string | null>(null);
  const [isNarratingBoard, setIsNarratingBoard] = useState(false);
  const [showLiaOverflowMenu, setShowLiaOverflowMenu] = useState(false);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const liaMenuRef = useRef<HTMLDivElement | null>(null);
  const boardPanelRef = useRef<HTMLDivElement | null>(null);
  const narrateCancelRef = useRef(false);
  const ttsTurnTokenRef = useRef(0);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const msgRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const focusContainerRef = useRef<HTMLDivElement | null>(null);
  const sceneImagesRef = useRef<HTMLImageElement[]>([]);
  const voiceRef = useRef<VoiceTelemetryRef>({ level: 0, bass: 0, mid: 0, high: 0 });
  const micStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRafRef = useRef<number | null>(null);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);
  const speakCadenceTimerRef = useRef<number | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordStartedAtRef = useRef<number>(0);
  const cancelRecordRef = useRef(false);
  const voiceAudioElRef = useRef<HTMLAudioElement | null>(null);
  const playAnalyserRafRef = useRef<number | null>(null);
  const playAudioCtxRef = useRef<AudioContext | null>(null);
  const playGainNodeRef = useRef<GainNode | null>(null);
  const playAnalyserRef = useRef<AnalyserNode | null>(null);
  const playBufferSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const pendingAutoplayRef = useRef<{ msgId: string; srcUrl: string } | null>(null);
  const voiceVolumeRef = useRef(voiceVolume);
  const voiceOutputEnabledRef = useRef(voiceOutputEnabled);
  voiceVolumeRef.current = voiceVolume;
  voiceOutputEnabledRef.current = voiceOutputEnabled;
  const hasAutoGreetedRef = useRef(false);
  const personaPromptCheckedRef = useRef(false);
  const lastScrubberUiSyncRef = useRef(0);
  const livePreviewSecRef = useRef(0);

  useEffect(() => {
    if (!showLiaOverflowMenu) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (liaMenuRef.current && !liaMenuRef.current.contains(ev.target as Node)) {
        setShowLiaOverflowMenu(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setShowLiaOverflowMenu(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showLiaOverflowMenu]);

  // Sync messages with instant SWR local cache + offline-safe error handling
  useEffect(() => {
    const cacheKey = `prunelle_cached_lia_msgs_${currentProfile.uid}`;
    const swr = readSwrCache<LiaMessage[]>(cacheKey, 120_000);
    if (Array.isArray(swr?.data) && swr.data.length > 0) {
      setMessages(swr.data);
    }

    const q = query(
      collection(db, 'users', currentProfile.uid, 'liaMessages'),
      where('ownerId', '==', currentProfile.uid),
      orderBy('createdAt', 'desc'),
      limit(100)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as LiaMessage).reverse();
        setMessages(list);
        writeSwrCache(cacheKey, list.slice(-80));
      },
      (err) => {
        if (!isOfflineFirestoreError(err)) {
          handleFirestoreError(err, OperationType.LIST, `users/${currentProfile.uid}/liaMessages`);
        }
      }
    );
    return () => unsub();
  }, [currentProfile.uid]);

  // Sync Companion User Memories (`userMemories` collection + legacy migration + SWR cache)
  useEffect(() => {
    return subscribeToUserMemories(
      currentProfile.uid,
      (list) => setMemories(list),
      (err) => handleFirestoreError(err, OperationType.LIST, 'userMemories')
    );
  }, [currentProfile.uid]);

  // Sync LIA Offline model states, encrypted local memories & online/offline transitions
  useEffect(() => {
    const unsubModels = liaOfflineBridge.subscribeModelStates((next) => {
      setOfflineModelStates(next);
    });
    void liaOfflineBridge.syncCachedModelsWithStorage();
    void loadEncryptedOfflineMemories(currentProfile.uid).then(setOfflineMemories);

    const handleOnline = () => {
      setIsNetworkOnline(true);
      if (
        liaOfflineBridge.getStoredEngineMode(currentProfile.uid) === 'auto' &&
        usedOfflineDuringOutageRef.current
      ) {
        setShowReturnToOnlineBanner(true);
      }
    };
    const handleOffline = () => {
      setIsNetworkOnline(false);
      setShowReturnToOnlineBanner(false);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      unsubModels();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      void liaOfflineBridge.unloadActiveModel();
    };
  }, [currentProfile.uid]);

  // Sync Companion Personality, Persona (Fille/Garçon) & Memory Consent Preferences
  useEffect(() => {
    const prefsCacheKey = `prunelle_swr_lia_prefs_${currentProfile.uid}`;
    let fallbackPromptTimer: number | null = window.setTimeout(() => {
      if (!personaPromptCheckedRef.current && !companionPrefs.personaChosen) {
        personaPromptCheckedRef.current = true;
        setShowPersonaSelector(true);
      }
    }, 650);

    const unsub = onSnapshot(
      doc(db, 'users', currentProfile.uid, 'liaPrefs', 'companion'),
      (snap) => {
        if (fallbackPromptTimer) {
          window.clearTimeout(fallbackPromptTimer);
          fallbackPromptTimer = null;
        }
        if (snap.exists()) {
          const data = snap.data() as LiaCompanionPrefs;
          const normalized = normalizeCompanionPrefs(data);
          setCompanionPrefs(normalized);
          writeSwrCache(prefsCacheKey, normalized);
          if (normalized.voiceName) {
            setSelectedVoice(normalized.voiceName);
            try {
              window.localStorage.setItem(`prunelle_lia_voice_${currentProfile.uid}`, normalized.voiceName);
            } catch {
              // Ignore
            }
          }
          if (!normalized.personaChosen && !personaPromptCheckedRef.current) {
            personaPromptCheckedRef.current = true;
            setShowPersonaSelector(true);
          }
        } else if (!personaPromptCheckedRef.current) {
          personaPromptCheckedRef.current = true;
          setShowPersonaSelector(true);
        }
      },
      (err) => {
        if (!isOfflineFirestoreError(err)) {
          handleFirestoreError(err, OperationType.GET, `users/${currentProfile.uid}/liaPrefs/companion`);
        }
      }
    );

    const onExternalPrefsUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ uid: string; prefs: Omit<LiaCompanionPrefs, 'ownerId' | 'updatedAt'> }>).detail;
      if (!detail || detail.uid !== currentProfile.uid) return;
      const normalized = normalizeCompanionPrefs(detail.prefs);
      setCompanionPrefs(normalized);
      writeSwrCache(prefsCacheKey, normalized);
      if (normalized.voiceName) {
        setSelectedVoice(normalized.voiceName);
      }
    };
    window.addEventListener('prunelle:lia-prefs-updated', onExternalPrefsUpdated);

    return () => {
      if (fallbackPromptTimer) window.clearTimeout(fallbackPromptTimer);
      window.removeEventListener('prunelle:lia-prefs-updated', onExternalPrefsUpdated);
      unsub();
    };
  }, [currentProfile.uid]);

  const activeCallName = useMemo(() => {
    return (
      companionPrefs.preferredNickname.trim() ||
      currentProfile.displayName.trim().split(/\s+/)[0] ||
      currentProfile.displayName
    );
  }, [companionPrefs.preferredNickname, currentProfile.displayName]);

  const activePersona: LiaAvatarPersona = companionPrefs.avatarGender || 'female';

  const greetingText = useMemo(
    () => buildFriendGreeting(activeCallName, activePersona),
    [activeCallName, activePersona]
  );

  const updateCompanionPrefs = async (
    patch: Partial<Omit<LiaCompanionPrefs, 'ownerId' | 'updatedAt'>>
  ) => {
    const merged = normalizeCompanionPrefs(
      {
        ...companionPrefs,
        ...patch,
        preferredNickname: (patch.preferredNickname ?? companionPrefs.preferredNickname).slice(0, 40),
      },
      patch.voiceName || selectedVoice
    );
    setCompanionPrefs(merged);
    if (merged.voiceName) {
      setSelectedVoice(merged.voiceName);
    }
    writeSwrCache(`prunelle_swr_lia_prefs_${currentProfile.uid}`, merged);
    broadcastLiaPrefsUpdated(currentProfile.uid, merged);

    try {
      await setDoc(doc(db, 'users', currentProfile.uid, 'liaPrefs', 'companion'), {
        ownerId: currentProfile.uid,
        memoryConsent: merged.memoryConsent,
        consentAsked: merged.consentAsked,
        preferredNickname: merged.preferredNickname,
        toneStyle: merged.toneStyle,
        allowPlayfulTeasing: merged.allowPlayfulTeasing,
        banterLevel: merged.banterLevel || 'taquin',
        honestAdvice: merged.honestAdvice,
        avatarGender: merged.avatarGender,
        personaChosen: merged.personaChosen,
        voiceName: merged.voiceName,
        lowRamMode: merged.lowRamMode,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      if (isOfflineFirestoreError(err) || !navigator.onLine) {
        enqueueOfflineMutation({
          uid: currentProfile.uid,
          kind: 'lia_companion_prefs',
          payload: merged,
        });
      } else {
        handleFirestoreError(err, OperationType.WRITE, `users/${currentProfile.uid}/liaPrefs/companion`);
      }
    }
  };

  // Sync Studio Vidéo history
  useEffect(() => {
    const q = query(
      collection(db, 'users', currentProfile.uid, 'liaVideos'),
      where('ownerId', '==', currentProfile.uid),
      orderBy('createdAt', 'desc'),
      limit(15)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setSavedVideos(snap.docs.map((d) => d.data() as LiaVideoItem));
      },
      (err) => {
        if (!isOfflineFirestoreError(err)) {
          handleFirestoreError(err, OperationType.LIST, `users/${currentProfile.uid}/liaVideos`);
        }
      }
    );
    return () => unsub();
  }, [currentProfile.uid]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, loading]);

  // Preload SVG scene frames whenever activeStoryboard changes
  useEffect(() => {
    if (!activeStoryboard) {
      sceneImagesRef.current = [];
      return;
    }
    const imgs = activeStoryboard.scenes.map((sc) => {
      const img = new Image();
      const blob = new Blob([sc.svgScene], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      img.onload = () => URL.revokeObjectURL(url);
      img.onerror = () => URL.revokeObjectURL(url);
      img.src = url;
      return img;
    });
    sceneImagesRef.current = imgs;
    setPreviewTimeSec(0);
    setIsPlayingPreview(true);
  }, [activeStoryboard]);

  const totalPreviewSec = useMemo(
    () =>
      activeStoryboard
        ? activeStoryboard.scenes.reduce((sum, s) => sum + (s.durationSec || 8), 0)
        : 60,
    [activeStoryboard]
  );

  // Storyboard Canvas Preview Loop (throttled scrubber state to avoid 60Hz React re-renders)
  useEffect(() => {
    if (liaSection !== 'video' || !activeStoryboard) return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = activeStoryboard.aspectRatio === '9:16' ? 540 : 960;
    const h = activeStoryboard.aspectRatio === '9:16' ? 960 : 540;
    canvas.width = w;
    canvas.height = h;

    let rafId = 0;
    let lastTs = performance.now();
    livePreviewSecRef.current = previewTimeSec;

    const renderFrame = (sec: number) => {
      let acc = 0;
      let targetIdx = 0;
      let localProgress = 0;
      for (let i = 0; i < activeStoryboard.scenes.length; i++) {
        const d = activeStoryboard.scenes[i].durationSec || 8;
        if (sec <= acc + d || i === activeStoryboard.scenes.length - 1) {
          targetIdx = i;
          localProgress = Math.max(0, Math.min(1, (sec - acc) / Math.max(1, d)));
          break;
        }
        acc += d;
      }
      const sc = activeStoryboard.scenes[targetIdx];
      if (sc) {
        drawSceneOnCanvas(ctx, w, h, sc, sceneImagesRef.current[targetIdx] || null, localProgress);
      }
    };

    const tick = (now: number) => {
      if (document.visibilityState === 'hidden') {
        lastTs = now;
        rafId = requestAnimationFrame(tick);
        return;
      }
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      if (isPlayingPreview && !exportingWebm) {
        livePreviewSecRef.current =
          (livePreviewSecRef.current + dt) % Math.max(1, totalPreviewSec);
        if (now - lastScrubberUiSyncRef.current >= 160) {
          lastScrubberUiSyncRef.current = now;
          setPreviewTimeSec(livePreviewSecRef.current);
        }
      } else {
        livePreviewSecRef.current = previewTimeSec;
      }
      renderFrame(livePreviewSecRef.current);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [liaSection, activeStoryboard, isPlayingPreview, exportingWebm, totalPreviewSec]);

  const getEffectiveVolume = () =>
    voiceOutputEnabledRef.current ? Math.max(0, Math.min(2, voiceVolumeRef.current)) : 0;

  const ensurePlaybackPipeline = (): AudioContext | null => {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    if (!playAudioCtxRef.current || playAudioCtxRef.current.state === 'closed') {
      const ctx = new AudioCtx();
      const gain = ctx.createGain();
      gain.gain.value = getEffectiveVolume();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      gain.connect(analyser);
      analyser.connect(ctx.destination);
      playAudioCtxRef.current = ctx;
      playGainNodeRef.current = gain;
      playAnalyserRef.current = analyser;
    } else if (playGainNodeRef.current) {
      try {
        playGainNodeRef.current.gain.setValueAtTime(
          getEffectiveVolume(),
          playAudioCtxRef.current.currentTime
        );
      } catch {
        playGainNodeRef.current.gain.value = getEffectiveVolume();
      }
    }
    return playAudioCtxRef.current;
  };

  const unlockLiaAudio = async (): Promise<boolean> => {
    const ctx = ensurePlaybackPipeline();
    if (!ctx) return false;
    try {
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      const silent = ctx.createBuffer(1, 128, ctx.sampleRate || 24000);
      const src = ctx.createBufferSource();
      src.buffer = silent;
      src.connect(ctx.destination);
      src.start();
      const unlocked = ctx.state === 'running';
      if (unlocked) {
        setGreetingAutoplayBlocked(false);
      }
      return unlocked;
    } catch {
      return false;
    }
  };

  const handleSelectVoice = (voice: LiaVoiceName) => {
    setSelectedVoice(voice);
    try {
      window.localStorage.setItem(`prunelle_lia_voice_${currentProfile.uid}`, voice);
    } catch {
      // Ignore quota errors
    }
  };

  const handleChangeVoiceVolume = (nextRaw: number) => {
    const nextVol = Math.max(0, Math.min(2, Number(nextRaw) || 0));
    setVoiceVolume(nextVol);
    voiceVolumeRef.current = nextVol;
    if (nextVol > 0 && !voiceOutputEnabledRef.current) {
      setVoiceOutputEnabled(true);
      voiceOutputEnabledRef.current = true;
      try {
        window.localStorage.setItem(`prunelle_lia_voice_out_${currentProfile.uid}`, 'true');
      } catch {
        // Ignore
      }
    }
    try {
      window.localStorage.setItem(`prunelle_lia_voice_vol_${currentProfile.uid}`, String(nextVol));
    } catch {
      // Ignore quota errors
    }

    const effective = voiceOutputEnabledRef.current ? nextVol : 0;
    if (playGainNodeRef.current && playAudioCtxRef.current) {
      try {
        playGainNodeRef.current.gain.setValueAtTime(
          effective,
          playAudioCtxRef.current.currentTime
        );
      } catch {
        playGainNodeRef.current.gain.value = effective;
      }
    }
    if (voiceAudioElRef.current) {
      voiceAudioElRef.current.volume = Math.min(1, effective);
      voiceAudioElRef.current.muted = effective <= 0;
    }
    void unlockLiaAudio();
  };

  const handleToggleVoiceOutput = () => {
    void unlockLiaAudio();
    setVoiceOutputEnabled((prev) => {
      const next = !prev;
      voiceOutputEnabledRef.current = next;
      if (!next && speaking) {
        stopSpeechOutput();
      }
      if (playGainNodeRef.current && playAudioCtxRef.current) {
        const effective = next ? voiceVolumeRef.current : 0;
        try {
          playGainNodeRef.current.gain.setValueAtTime(
            effective,
            playAudioCtxRef.current.currentTime
          );
        } catch {
          playGainNodeRef.current.gain.value = effective;
        }
      }
      try {
        window.localStorage.setItem(
          `prunelle_lia_voice_out_${currentProfile.uid}`,
          String(next)
        );
      } catch {
        // Ignore quota errors
      }
      return next;
    });
  };

  const stopMicCapture = () => {
    if (analyserRafRef.current) {
      cancelAnimationFrame(analyserRafRef.current);
      analyserRafRef.current = null;
    }
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore
    }
    recognitionRef.current = null;
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      audioCtxRef.current.close().catch(() => {});
    }
    audioCtxRef.current = null;
    setListening(false);
    setRecordingVoice(false);
    setRecordingSeconds(0);
    voiceRef.current = { level: 0, bass: 0, mid: 0, high: 0 };
  };

  const stopSpeechOutput = () => {
    ttsTurnTokenRef.current += 1;
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    narrateCancelRef.current = true;
    setIsNarratingBoard(false);
    if (speakCadenceTimerRef.current) {
      clearInterval(speakCadenceTimerRef.current);
      speakCadenceTimerRef.current = null;
    }
    if (playAnalyserRafRef.current) {
      cancelAnimationFrame(playAnalyserRafRef.current);
      playAnalyserRafRef.current = null;
    }
    if (playBufferSourceRef.current) {
      try {
        playBufferSourceRef.current.onended = null;
        playBufferSourceRef.current.stop();
        playBufferSourceRef.current.disconnect();
      } catch {
        // Ignore already stopped source
      }
      playBufferSourceRef.current = null;
    }
    if (voiceAudioElRef.current) {
      try {
        voiceAudioElRef.current.pause();
        voiceAudioElRef.current.currentTime = 0;
        voiceAudioElRef.current.src = '';
      } catch {
        // Ignore
      }
      voiceAudioElRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    void stopOfflineSpeech();
    setPlayingMsgId(null);
    setSpeaking(false);
    voiceRef.current = { level: 0, bass: 0, mid: 0, high: 0, playbackStartPerfMs: undefined };
  };

  useEffect(() => {
    const onWebRtcCallActive = () => {
      cancelRecordRef.current = true;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore
        }
      }
      stopMicCapture();
      stopSpeechOutput();
    };
    window.addEventListener('prunelle:call-active', onWebRtcCallActive);

    const onFirstGesture = () => {
      void unlockLiaAudio().then((ok) => {
        if (ok && pendingAutoplayRef.current && voiceOutputEnabledRef.current) {
          const pending = pendingAutoplayRef.current;
          pendingAutoplayRef.current = null;
          void playAudioUrl(pending.msgId, pending.srcUrl);
        }
      });
    };
    window.addEventListener('pointerdown', onFirstGesture, { passive: true });
    window.addEventListener('keydown', onFirstGesture, { passive: true });

    return () => {
      window.removeEventListener('prunelle:call-active', onWebRtcCallActive);
      window.removeEventListener('pointerdown', onFirstGesture);
      window.removeEventListener('keydown', onFirstGesture);
      cancelRecordRef.current = true;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore
        }
      }
      if (chatAbortRef.current) {
        chatAbortRef.current.abort();
        chatAbortRef.current = null;
      }
      stopMicCapture();
      stopSpeechOutput();
      if (playAudioCtxRef.current && playAudioCtxRef.current.state !== 'closed') {
        playAudioCtxRef.current.close().catch(() => {});
        playAudioCtxRef.current = null;
      }
      playGainNodeRef.current = null;
      playAnalyserRef.current = null;
    };
  }, []);

  const openFocusMode = () => {
    void unlockLiaAudio();
    setFocusMode(true);
    requestAnimationFrame(() => {
      setFocusEntered(true);
    });
  };

  const closeFocusMode = () => {
    cancelRecordRef.current = true;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
    stopMicCapture();
    stopSpeechOutput();
    setFocusEntered(false);
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
    window.setTimeout(() => {
      setFocusMode(false);
    }, 260);
  };

  useEffect(() => {
    if (!focusMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeFocusMode();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [focusMode]);

  const playAudioUrl = async (
    msgId: string,
    srcUrl: string,
    waitUntilEnded = false
  ): Promise<boolean> => {
    const keepBoardNarrating = narrateCancelRef.current === false && msgId.startsWith('board_step_');
    const prevCancel = narrateCancelRef.current;
    stopSpeechOutput();
    if (keepBoardNarrating) {
      narrateCancelRef.current = prevCancel;
      setIsNarratingBoard(true);
    }

    pendingAutoplayRef.current = null;
    setPlayingMsgId(msgId);
    setSpeaking(true);

    // Path 1: Reliable WebAudio decodeAudioData + GainNode (0%-200% volume) + AnalyserNode
    const ctx = ensurePlaybackPipeline();
    if (ctx && playGainNodeRef.current && playAnalyserRef.current) {
      try {
        if (ctx.state === 'suspended') {
          await ctx.resume().catch(() => {});
        }
        if (ctx.state === 'suspended') {
          // Autoplay blocked by browser before user gesture — store for 1-tap activation
          pendingAutoplayRef.current = { msgId, srcUrl };
          setGreetingAutoplayBlocked(true);
          stopSpeechOutput();
          return false;
        }

        const resp = await fetch(srcUrl);
        const arrayBuf = await resp.arrayBuffer();
        const audioBuffer = await ctx.decodeAudioData(arrayBuf.slice(0));

        if (playGainNodeRef.current) {
          playGainNodeRef.current.gain.setValueAtTime(getEffectiveVolume(), ctx.currentTime);
        }

        const source = ctx.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(playGainNodeRef.current);
        playBufferSourceRef.current = source;

        const analyser = playAnalyserRef.current;
        const bins = new Uint8Array(analyser.frequencyBinCount);
        const startedAt = ctx.currentTime;
        const totalDuration = Math.max(0.1, audioBuffer.duration);
        let lastUiProgressAt = 0;
        let playbackSyncStartMs = performance.now();

        const sampleDecodedOutput = (now: number) => {
          if (playBufferSourceRef.current !== source) return;
          analyser.getByteFrequencyData(bins);
          let bassSum = 0;
          let midSum = 0;
          let highSum = 0;
          const len = bins.length;
          for (let i = 0; i < len; i++) {
            const val = bins[i] / 255;
            if (i < len * 0.25) bassSum += val;
            else if (i < len * 0.65) midSum += val;
            else highSum += val;
          }
          const bass = Math.min(1, (bassSum / Math.max(1, Math.floor(len * 0.25))) * 1.5);
          const mid = Math.min(1, (midSum / Math.max(1, Math.floor(len * 0.4))) * 1.65);
          const high = Math.min(1, (highSum / Math.max(1, Math.floor(len * 0.35))) * 1.85);
          voiceRef.current = {
            level: Math.min(1, Math.max(bass, mid) * 1.08),
            bass,
            mid,
            high,
            playbackStartPerfMs: playbackSyncStartMs,
          };

          if (now - lastUiProgressAt > 85) {
            lastUiProgressAt = now;
            const elapsed = Math.max(0, ctx.currentTime - startedAt);
            setAudioProgress((prev) => ({
              ...prev,
              [msgId]: Math.min(1, elapsed / totalDuration),
            }));
          }
          playAnalyserRafRef.current = requestAnimationFrame(sampleDecodedOutput);
        };

        const endedPromise = new Promise<void>((resolve) => {
          source.onended = () => {
            if (playBufferSourceRef.current === source) {
              playBufferSourceRef.current = null;
              if (playAnalyserRafRef.current) {
                cancelAnimationFrame(playAnalyserRafRef.current);
                playAnalyserRafRef.current = null;
              }
              setAudioProgress((prev) => ({ ...prev, [msgId]: 0 }));
              setPlayingMsgId(null);
              setSpeaking(false);
              voiceRef.current = { level: 0, bass: 0, mid: 0, high: 0, playbackStartPerfMs: undefined };
            }
            resolve();
          };
        });

        playbackSyncStartMs = performance.now();
        voiceRef.current = {
          level: 0.35,
          bass: 0.28,
          mid: 0.38,
          high: 0.24,
          playbackStartPerfMs: playbackSyncStartMs,
        };
        source.start(0);
        setGreetingAutoplayBlocked(false);
        playAnalyserRafRef.current = requestAnimationFrame(sampleDecodedOutput);

        if (waitUntilEnded) {
          await endedPromise;
        }
        return true;
      } catch {
        // Fall through to direct HTMLAudioElement playback (without createMediaElementSource hijack)
        if (playBufferSourceRef.current) {
          playBufferSourceRef.current = null;
        }
      }
    }

    // Path 2: Direct HTMLAudioElement fallback (never hijacked by createMediaElementSource)
    const audio = new Audio(srcUrl);
    if (srcUrl.startsWith('http')) {
      audio.crossOrigin = 'anonymous';
    }
    audio.volume = Math.min(1, getEffectiveVolume());
    audio.muted = getEffectiveVolume() <= 0;
    voiceAudioElRef.current = audio;

    let pulsePhase = 0;
    audio.onplay = () => {
      const htmlSyncStartMs = performance.now();
      voiceRef.current = {
        level: 0.42,
        bass: 0.3,
        mid: 0.45,
        high: 0.28,
        playbackStartPerfMs: htmlSyncStartMs,
      };
      speakCadenceTimerRef.current = window.setInterval(() => {
        pulsePhase += 0.38;
        const env = 0.42 + 0.36 * Math.abs(Math.sin(pulsePhase));
        voiceRef.current = {
          level: env,
          bass: env * 0.72,
          mid: env * 1.1,
          high: 0.28 + 0.3 * Math.abs(Math.cos(pulsePhase * 1.5)),
          playbackStartPerfMs: htmlSyncStartMs,
        };
        if (audio.duration > 0) {
          setAudioProgress((prev) => ({
            ...prev,
            [msgId]: Math.min(1, audio.currentTime / audio.duration),
          }));
        }
      }, 45);
    };

    const endedPromise = waitUntilEnded
      ? new Promise<void>((resolve) => {
          const finish = () => {
            setAudioProgress((prev) => ({ ...prev, [msgId]: 0 }));
            setPlayingMsgId(null);
            setSpeaking(false);
            voiceRef.current = { level: 0, bass: 0, mid: 0, high: 0, playbackStartPerfMs: undefined };
            if (speakCadenceTimerRef.current) {
              clearInterval(speakCadenceTimerRef.current);
              speakCadenceTimerRef.current = null;
            }
            resolve();
          };
          audio.onended = finish;
          audio.onerror = finish;
        })
      : null;

    if (!waitUntilEnded) {
      audio.onended = () => {
        setAudioProgress((prev) => ({ ...prev, [msgId]: 0 }));
        stopSpeechOutput();
      };
      audio.onerror = () => {
        stopSpeechOutput();
      };
    }

    try {
      await audio.play();
      setGreetingAutoplayBlocked(false);
      if (endedPromise) {
        await endedPromise;
      }
      return true;
    } catch {
      pendingAutoplayRef.current = { msgId, srcUrl };
      setGreetingAutoplayBlocked(true);
      stopSpeechOutput();
      return false;
    }
  };

  const speakWithBrowserSynthesis = (text: string): boolean => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
    const clean = text.replace(/[*#_`>]/g, '').trim().slice(0, 900);
    if (!clean) return false;
    stopSpeechOutput();
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = 'fr-FR';
    utterance.rate = 1.02;
    utterance.pitch = 1.04;
    utterance.volume = Math.min(1, getEffectiveVolume());
    try {
      const voices = window.speechSynthesis.getVoices();
      const frVoice = voices.find((v) => /fr[-_]/i.test(v.lang));
      if (frVoice) utterance.voice = frVoice;
    } catch {
      // Ignore voice enumeration errors
    }
    let pulsePhase = 0;
    utterance.onstart = () => {
      const synthStartMs = performance.now();
      setSpeaking(true);
      setGreetingAutoplayBlocked(false);
      voiceRef.current = {
        level: 0.4,
        bass: 0.3,
        mid: 0.45,
        high: 0.25,
        playbackStartPerfMs: synthStartMs,
      };
      speakCadenceTimerRef.current = window.setInterval(() => {
        pulsePhase += 0.35;
        const env = 0.4 + 0.35 * Math.abs(Math.sin(pulsePhase));
        voiceRef.current = {
          level: env,
          bass: env * 0.72,
          mid: env * 1.12,
          high: 0.25 + 0.3 * Math.abs(Math.cos(pulsePhase * 1.6)),
          playbackStartPerfMs: synthStartMs,
        };
      }, 45);
    };
    utterance.onend = () => stopSpeechOutput();
    utterance.onerror = () => stopSpeechOutput();
    window.speechSynthesis.speak(utterance);
    return true;
  };

  const handleTogglePlayVoiceMessage = async (msg: LiaMessage) => {
    void unlockLiaAudio();
    if (playingMsgId === msg.id) {
      stopSpeechOutput();
      return;
    }

    let targetUrl = localAudioUrls[msg.id] || msg.audioUrl || '';
    if (!targetUrl) {
      const cached = await getCachedLiaAudioUrl(msg.id);
      if (cached) {
        targetUrl = cached;
        setLocalAudioUrls((prev) => ({ ...prev, [msg.id]: cached }));
      }
    }

    if (!targetUrl && msg.role === 'assistant' && msg.text) {
      setLoadingAudioMsgId(msg.id);
      try {
        const res = await authFetch('/api/lia/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: msg.text,
            voiceName: msg.voiceName || selectedVoice,
            speechStyle: msg.speechStyle,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.audioBase64) {
          throw new Error(data.error || 'Synthèse audio indisponible.');
        }
        const wavBlob = base64ToBlob(data.audioBase64, data.audioMimeType || 'audio/wav');
        const cachedUrl = await cacheLiaAudioBlob(msg.id, wavBlob);
        setLocalAudioUrls((prev) => ({ ...prev, [msg.id]: cachedUrl }));
        targetUrl = cachedUrl;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Lecture vocale indisponible.');
        return;
      } finally {
        setLoadingAudioMsgId(null);
      }
    }

    if (targetUrl) {
      await playAudioUrl(msg.id, targetUrl);
    }
  };

  const handlePreviewSelectedVoice = async () => {
    void unlockLiaAudio();
    if (previewingVoice) return;
    setError(null);
    setPreviewingVoice(true);
    try {
      const voiceInfo = LIA_VOICES.find((v) => v.id === selectedVoice) || LIA_VOICES[0];
      const res = await authFetch('/api/lia/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: `Salut ${activeCallName}, c'est LIA ! Avec la voix de ${voiceInfo.label.split(' ')[0]}. Parle-moi quand tu veux.`,
          voiceName: selectedVoice,
          speechStyle: 'Warm, smiling, natural best-friend French conversational voice',
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.audioBase64) {
        throw new Error(data.error || 'Préécoute vocale indisponible.');
      }
      const wavBlob = base64ToBlob(data.audioBase64, data.audioMimeType || 'audio/wav');
      const previewId = `preview_${selectedVoice}`;
      const localUrl = await cacheLiaAudioBlob(previewId, wavBlob);
      await playAudioUrl(previewId, localUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de préécouter cette voix.');
    } finally {
      setPreviewingVoice(false);
    }
  };

  const playWelcomeGreeting = async (manualTrigger = false) => {
    if (manualTrigger) {
      await unlockLiaAudio();
    }
    if (!voiceOutputEnabledRef.current && !manualTrigger) return;
    if (manualTrigger && pendingAutoplayRef.current) {
      const pending = pendingAutoplayRef.current;
      pendingAutoplayRef.current = null;
      const played = await playAudioUrl(pending.msgId, pending.srcUrl);
      if (played) return;
    }
    const greetingKey = `greeting_v2_${selectedVoice}_${activeCallName.toLowerCase().slice(0, 16)}`;
    try {
      setHappyUntilMs(Date.now() + 2600);
      let url = await getCachedLiaAudioUrl(greetingKey);
      if (!url) {
        const res = await authFetch('/api/lia/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: greetingText,
            voiceName: selectedVoice,
            speechStyle: 'Warm, relaxed, smiling best-friend French greeting, natural pace',
          }),
        });
        const data = await res.json();
        if (res.ok && data.audioBase64) {
          const wavBlob = base64ToBlob(data.audioBase64, data.audioMimeType || 'audio/wav');
          url = await cacheLiaAudioBlob(greetingKey, wavBlob);
        }
      }
      if (url) {
        const played = await playAudioUrl(greetingKey, url);
        if (!played) {
          setGreetingAutoplayBlocked(true);
        }
        return;
      }
    } catch {
      // Fallback below if TTS route offline
    }

    if (manualTrigger) {
      speakWithBrowserSynthesis(greetingText);
    }
  };

  // Health & automatic welcome greeting when entering LIA PRUNELLE
  useEffect(() => {
    let active = true;
    fetch('/api/health')
      .then((r) => r.json())
      .then((d: { geminiConfigured?: boolean }) => {
        if (active && typeof d?.geminiConfigured === 'boolean') {
          setGeminiReady(d.geminiConfigured);
        }
      })
      .catch(() => {
        if (active) setGeminiReady(null);
      });

    if (!hasAutoGreetedRef.current && companionPrefs.personaChosen) {
      hasAutoGreetedRef.current = true;
      void playWelcomeGreeting(false);
    }

    return () => {
      active = false;
    };
  }, []);

  const speakLiaReply = async (replyText: string, msgId: string) => {
    if (!voiceOutputEnabledRef.current || voiceVolumeRef.current <= 0) return;
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
    }

    const useOfflineTts =
      engineMode === 'offline' ||
      (typeof navigator !== 'undefined' && !navigator.onLine);

    if (useOfflineTts) {
      setHappyUntilMs(Date.now() + 2000);
      const ok = await speakOfflineReply({
        text: replyText,
        volume: getEffectiveVolume(),
        voiceRef,
        onStart: () => {
          setPlayingMsgId(msgId);
          setSpeaking(true);
        },
        onEnd: () => {
          setPlayingMsgId(null);
          setSpeaking(false);
        },
      });
      if (!ok) {
        speakWithBrowserSynthesis(replyText);
      }
      return;
    }

    const ttsController = new AbortController();
    ttsAbortRef.current = ttsController;
    const myTurnToken = ++ttsTurnTokenRef.current;

    setHappyUntilMs(Date.now() + 2000);
    const styleByTone: Record<LiaCompanionTone, string> = {
      auto: 'Warm, natural, expressive best-friend conversational voice',
      pote: 'Friendly, relaxed, spontaneous French best-friend voice, lively pace',
      taquin: 'Playful, witty, smiling best-friend French voice with light teasing warmth',
      pose: 'Calm, grounded, attentive, caring French companion voice',
    };
    try {
      const res = await authFetch('/api/lia/tts', {
        method: 'POST',
        signal: ttsController.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: replyText.slice(0, 1400),
          voiceName: selectedVoice,
          speechStyle: styleByTone[companionPrefs.toneStyle] || styleByTone.auto,
        }),
      });
      if (myTurnToken !== ttsTurnTokenRef.current) return;
      const data = await res.json();
      if (myTurnToken !== ttsTurnTokenRef.current) return;
      if (res.ok && data.audioBase64) {
        const wavBlob = base64ToBlob(data.audioBase64, data.audioMimeType || 'audio/wav');
        const localUrl = await cacheLiaAudioBlob(msgId, wavBlob);
        if (myTurnToken !== ttsTurnTokenRef.current) return;
        setLocalAudioUrls((prev) => ({ ...prev, [msgId]: localUrl }));
        await playAudioUrl(msgId, localUrl);
        return;
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      // Fallback safely below if TTS route unavailable
    }

    if (myTurnToken !== ttsTurnTokenRef.current) return;
    speakWithBrowserSynthesis(replyText);
  };

  // Smart Whiteboard Orchestration: Fetch/Cache + Pre-fetched Voice-Synced Step Narration
  const fetchOrCreateBoard = async (
    topic: string,
    complexity: LiaBoardComplexity = 'standard',
    recentHistoryOverride?: Array<{ role: 'user' | 'assistant'; text: string }>
  ): Promise<LiaBoardPayload | null> => {
    const cleanTopic = topic.trim();
    if (!cleanTopic) return null;
    const cacheKey = buildBoardCacheKey(cleanTopic, complexity);
    const cached = await getCachedLiaBoard(cacheKey);
    if (cached) return cached;

    const historySlice = (
      recentHistoryOverride || messages.slice(-6).map((m) => ({ role: m.role, text: m.text }))
    ).map((m) => ({ role: m.role, text: m.text.slice(0, 320) }));

    try {
      const res = await authFetch('/api/lia/board', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic: cleanTopic,
          complexity,
          includeRaster: true,
          recentHistory: historySlice,
        }),
      });
      const data = await res.json();
      if (res.ok && data.board) {
        const board = data.board as LiaBoardPayload;
        void setCachedLiaBoard(board);
        return board;
      }
    } catch {
      // Non-fatal fallback to text explanation
    }
    return null;
  };

  const fetchBoardStepAudioUrl = async (board: LiaBoardPayload, stepIdx: number): Promise<string | null> => {
    const step = board.steps[stepIdx];
    if (!step || !step.spokenText) return null;
    const cacheId = `board_step_${board.cacheKey}_${stepIdx}_${selectedVoice}`;
    const existing = await getCachedLiaAudioUrl(cacheId);
    if (existing) return existing;
    try {
      const res = await authFetch('/api/lia/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: step.spokenText,
          voiceName: selectedVoice,
          speechStyle: 'Clear, enthusiastic, friendly French teacher explaining visually',
        }),
      });
      const data = await res.json();
      if (res.ok && data.audioBase64) {
        const wavBlob = base64ToBlob(data.audioBase64, data.audioMimeType || 'audio/wav');
        return await cacheLiaAudioBlob(cacheId, wavBlob);
      }
    } catch {
      // Non-fatal
    }
    return null;
  };

  const playBoardStepQueue = async (board: LiaBoardPayload, startStep = 0) => {
    if (!board || board.steps.length === 0) return;
    stopSpeechOutput();
    narrateCancelRef.current = false;
    setIsNarratingBoard(true);
    setSelectedHotspotId(null);

    let nextAudioPromise: Promise<string | null> | null = fetchBoardStepAudioUrl(board, startStep);

    for (let i = startStep; i < board.steps.length; i++) {
      if (narrateCancelRef.current) break;
      setActiveStepIndex(i);
      const step = board.steps[i];
      const audioUrl = nextAudioPromise ? await nextAudioPromise : null;
      if (narrateCancelRef.current) break;

      // Pre-fetch next step while current step speaks so progression is zero-gap
      nextAudioPromise =
        i + 1 < board.steps.length ? fetchBoardStepAudioUrl(board, i + 1) : null;

      if (audioUrl) {
        await playAudioUrl(`board_step_${board.boardId}_${i}`, audioUrl, true);
      } else if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        await new Promise<void>((resolve) => {
          const utt = new SpeechSynthesisUtterance(step.spokenText);
          utt.lang = 'fr-FR';
          utt.rate = 1.02;
          utt.onend = () => resolve();
          utt.onerror = () => resolve();
          window.speechSynthesis.speak(utt);
        });
      }
    }

    setIsNarratingBoard(false);
    setSpeaking(false);
  };

  const handleOpenBoardFromMessage = useCallback(
    async (msgBoard: LiaBoardPayload, autoNarrate = false) => {
      const hydrated = (await getCachedLiaBoard(msgBoard.cacheKey)) || msgBoard;
      setActiveBoard(hydrated);
      setBoardOpen(true);
      setActiveStepIndex(0);
      setSelectedHotspotId(null);
      window.setTimeout(() => {
        boardPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 60);
      if (autoNarrate) {
        void playBoardStepQueue(hydrated, 0);
      }
    },
    [selectedVoice]
  );

  const handleRefineActiveBoard = async (
    instruction: string,
    complexity?: LiaBoardComplexity
  ) => {
    if (!activeBoard || boardRefining) return;
    stopSpeechOutput();
    setBoardRefining(true);
    try {
      const res = await authFetch('/api/lia/board/refine', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentBoard: activeBoard,
          instruction,
          complexity,
          recentHistory: messages.slice(-6).map((m) => ({
            role: m.role,
            text: m.text.slice(0, 320),
          })),
        }),
      });
      const data = await res.json();
      if (res.ok && data.board) {
        const refined = data.board as LiaBoardPayload;
        setActiveBoard(refined);
        setActiveStepIndex(0);
        setSelectedHotspotId(null);
        void setCachedLiaBoard(refined);
        if (voiceOutputEnabled) {
          void playBoardStepQueue(refined, 0);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible d’ajuster ce schéma.');
    } finally {
      setBoardRefining(false);
    }
  };

  const handleGenerateBoardForMessage = useCallback(
    async (msg: LiaMessage) => {
      stopSpeechOutput();
      setBoardOpen(true);
      setBoardLoading(true);
      setSelectedHotspotId(null);
      window.setTimeout(() => {
        boardPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 60);
      try {
        const idx = messages.findIndex((m) => m.id === msg.id);
        const prevUserMsg =
          msg.role === 'assistant' && idx > 0
            ? [...messages.slice(0, idx)].reverse().find((m) => m.role === 'user')
            : null;
        const contextualTopic = prevUserMsg?.text
          ? `${prevUserMsg.text.slice(0, 120)} — ${msg.text.slice(0, 160)}`
          : msg.text.slice(0, 240);
        const board = await fetchOrCreateBoard(contextualTopic, 'standard');
        if (board) {
          setActiveBoard(board);
          setActiveStepIndex(0);
          if (currentProfile?.uid) {
            void setDoc(
              doc(db, 'users', currentProfile.uid, 'liaMessages', msg.id),
              { board: compactBoardForFirestore(board) },
              { merge: true }
            ).catch(() => {});
          }
          if (voiceOutputEnabled) {
            void playBoardStepQueue(board, 0);
          }
        } else {
          setBoardOpen(false);
        }
      } finally {
        setBoardLoading(false);
      }
    },
    [messages, currentProfile?.uid, voiceOutputEnabled, selectedVoice]
  );

  const sendTextPromptDirectly = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || loading) return;
    stopSpeechOutput();
    setError(null);
    setStreamingReply('');
    setLoading(true);

    const recalledHistory = findRecalledHistory(messages, trimmed, 14);
    const recentHistoryPayload = messages.slice(-14).map((m) => ({ role: m.role, text: m.text }));
    const memoryContextData = extractUserMemoryContext(memories, trimmed, recentHistoryPayload);
    const memoryStrings = memoryContextData.promptMemories;
    markUserMemoriesRecalled(memoryContextData.matchedMemoryIds);

    const userMsgId = generateSafeId('liau');
    void setDoc(doc(db, 'users', currentProfile.uid, 'liaMessages', userMsgId), {
      id: userMsgId,
      ownerId: currentProfile.uid,
      role: 'user',
      text: trimmed,
      createdAt: serverTimestamp(),
    }).catch(() => {});

    try {
      const response = await authFetch('/api/lia/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: trimmed,
          mode: 'explain',
          userName: currentProfile.displayName,
          memories: memoryStrings,
          memoryContext: memoryContextData.contextSummary,
          recalledHistory,
          companionPrefs,
          history: recentHistoryPayload,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'LIA PRUNELLE est momentanément indisponible.');
      }
      const replyStr = String(data.reply || '').trim().slice(0, 12000);
      if (replyStr) {
        const aiMsgId = generateSafeId('liaa');
        void setDoc(doc(db, 'users', currentProfile.uid, 'liaMessages', aiMsgId), {
          id: aiMsgId,
          ownerId: currentProfile.uid,
          role: 'assistant',
          messageType: 'text',
          text: replyStr,
          createdAt: serverTimestamp(),
        }).catch(() => {});
        setLoading(false);
        void speakLiaReply(replyStr, aiMsgId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur de connexion à LIA PRUNELLE.');
      setLoading(false);
    }
  };

  const handleAskAboutHotspot = (hotspot: LiaBoardHotspot) => {
    if (!activeBoard) return;
    stopSpeechOutput();
    const q = `Sur le schéma « ${activeBoard.title} », explique-moi plus en détail « ${hotspot.label} » (${hotspot.shortRole}) et comment ça s’articule avec la suite.`;
    void sendTextPromptDirectly(q);
  };

  const handleSendVoiceMessage = async (audioBlob: Blob, durationSec: number) => {
    if (audioBlob.size < 300) {
      setError('Message vocal trop court, réessayez en parlant au moins une seconde.');
      return;
    }

    setError(null);
    setProcessingVoice(true);
    setLoading(true);
    setStreamingReply('');

    const userMsgId = generateSafeId('liau');
    const aiMsgId = generateSafeId('liaa');

    try {
      const userDataUrl = await blobToDataUrl(audioBlob);
      const userMime = audioBlob.type || 'audio/webm';
      const userLocalUrl = await cacheLiaAudioBlob(userMsgId, audioBlob);
      setLocalAudioUrls((prev) => ({ ...prev, [userMsgId]: userLocalUrl }));

      const recalledHistory = findRecalledHistory(messages, liveTranscript, 12);
      const recentHistoryPayload = messages.slice(-12).map((m) => ({ role: m.role, text: m.text }));
      const memoryContextData = extractUserMemoryContext(
        memories,
        liveTranscript || '',
        recentHistoryPayload
      );
      markUserMemoriesRecalled(memoryContextData.matchedMemoryIds);

      const res = await authFetch('/api/lia/voice-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: userDataUrl,
          audioMimeType: userMime,
          voiceName: selectedVoice,
          mode,
          userName: currentProfile.displayName,
          memories: memoryContextData.promptMemories,
          memoryContext: memoryContextData.contextSummary,
          recalledHistory,
          companionPrefs,
          history: recentHistoryPayload,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'LIA PRUNELLE est momentanément indisponible.');
      }

      const transcribedUserText = String(data.userTranscript || liveTranscript || 'Message vocal')
        .trim()
        .slice(0, 12000);
      const replyText = String(data.replyText || '').trim().slice(0, 12000);
      const speechStyle = String(data.speechStyle || '').trim().slice(0, 220);
      const usedVoice: LiaVoiceName =
        data.voiceName === 'Kore' ||
        data.voiceName === 'Zephyr' ||
        data.voiceName === 'Puck' ||
        data.voiceName === 'Charon' ||
        data.voiceName === 'Fenrir'
          ? data.voiceName
          : selectedVoice;

      if (!replyText) {
        throw new Error("LIA PRUNELLE n'a pas pu générer la réponse vocale.");
      }

      let uploadedUserAudioUrl: string | undefined;
      try {
        const up = await uploadMediaFile(
          audioBlob,
          `liaAudio/${currentProfile.uid}/${userMsgId}.webm`,
          userMime
        );
        uploadedUserAudioUrl = up.url;
      } catch {
        // Non-fatal if Storage disabled & > 340KB: local Cache API holds full audio
      }

      const safeUserDuration = Math.max(1, Math.min(590, Math.round(durationSec || 2)));
      const userDoc: Record<string, unknown> = {
        id: userMsgId,
        ownerId: currentProfile.uid,
        role: 'user',
        messageType: 'voice',
        text: transcribedUserText || 'Message vocal',
        audioMimeType: userMime.split(';')[0].slice(0, 100),
        voiceDuration: safeUserDuration,
        createdAt: serverTimestamp(),
      };
      if (uploadedUserAudioUrl && uploadedUserAudioUrl.length <= 345000) {
        userDoc.audioUrl = uploadedUserAudioUrl;
      }
      await setDoc(doc(db, 'users', currentProfile.uid, 'liaMessages', userMsgId), userDoc);

      let aiLocalUrl = '';
      let approxDuration = Math.max(2, Math.round(replyText.length / 15));
      let uploadedAiAudioUrl: string | undefined;

      if (data.audioBase64) {
        const wavBlob = base64ToBlob(data.audioBase64, data.audioMimeType || 'audio/wav');
        aiLocalUrl = await cacheLiaAudioBlob(aiMsgId, wavBlob);
        setLocalAudioUrls((prev) => ({ ...prev, [aiMsgId]: aiLocalUrl }));

        // 24kHz mono 16-bit WAV = 48,000 bytes/sec
        approxDuration = Math.max(
          1,
          Math.min(590, Math.round(Math.max(1, wavBlob.size - 44) / 48000))
        );

        try {
          const upAi = await uploadMediaFile(
            wavBlob,
            `liaAudio/${currentProfile.uid}/${aiMsgId}.wav`,
            data.audioMimeType || 'audio/wav'
          );
          if (upAi.viaStorage || upAi.url.length <= 345000) {
            uploadedAiAudioUrl = upAi.url;
          }
        } catch {
          // Local Cache API & on-demand /api/lia/tts replay remain available
        }
      }

      const aiDoc: Record<string, unknown> = {
        id: aiMsgId,
        ownerId: currentProfile.uid,
        role: 'assistant',
        messageType: 'voice',
        text: replyText,
        voiceName: usedVoice,
        speechStyle: speechStyle || 'Naturel',
        audioMimeType: data.audioMimeType || 'audio/wav',
        voiceDuration: approxDuration,
        createdAt: serverTimestamp(),
      };
      if (uploadedAiAudioUrl) {
        aiDoc.audioUrl = uploadedAiAudioUrl;
      }

      // Check if spoken question requests a visual explanation or board refinement
      const voiceBoardIntent = detectVisualBoardIntent(
        transcribedUserText,
        mode,
        Boolean(activeBoard)
      );
      let generatedVoiceBoard: LiaBoardPayload | null = null;
      if (voiceBoardIntent.trigger) {
        setBoardOpen(true);
        if (voiceBoardIntent.isRefinement && activeBoard) {
          setBoardRefining(true);
          try {
            const refRes = await authFetch('/api/lia/board/refine', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                currentBoard: activeBoard,
                instruction: transcribedUserText,
                complexity: voiceBoardIntent.complexity,
              }),
            });
            const refData = await refRes.json();
            if (refRes.ok && refData.board) {
              generatedVoiceBoard = refData.board as LiaBoardPayload;
            }
          } finally {
            setBoardRefining(false);
          }
        } else {
          setBoardLoading(true);
          try {
            generatedVoiceBoard = await fetchOrCreateBoard(
              voiceBoardIntent.topicHint,
              voiceBoardIntent.complexity,
              recentHistoryPayload
            );
          } finally {
            setBoardLoading(false);
          }
        }
        if (generatedVoiceBoard) {
          setActiveBoard(generatedVoiceBoard);
          setActiveStepIndex(0);
          setSelectedHotspotId(null);
          void setCachedLiaBoard(generatedVoiceBoard);
          aiDoc.board = compactBoardForFirestore(generatedVoiceBoard);
        } else {
          setBoardOpen(false);
        }
      }

      await setDoc(doc(db, 'users', currentProfile.uid, 'liaMessages', aiMsgId), aiDoc);

      if (companionPrefs.memoryConsent && Array.isArray(data.newMemories) && data.newMemories.length > 0) {
        await saveNewMemories(data.newMemories, 'voice');
      }

      if (voiceOutputEnabledRef.current && voiceVolumeRef.current > 0) {
        if (aiLocalUrl) {
          await playAudioUrl(aiMsgId, aiLocalUrl);
        } else {
          await speakLiaReply(replyText, aiMsgId);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la réponse vocale de LIA.');
    } finally {
      setProcessingVoice(false);
      setLoading(false);
    }
  };

  const startVoiceRecording = async () => {
    void unlockLiaAudio();
    if (recordingVoice || loading || processingVoice) return;
    stopSpeechOutput();
    setError(null);
    setLiveTranscript('');
    cancelRecordRef.current = false;

    const useOfflineStt =
      engineMode === 'offline' ||
      (typeof navigator !== 'undefined' && !navigator.onLine);
    if (useOfflineStt) {
      setListening(true);
      try {
        const res = await listenOfflineSpeechOnce('fr-FR');
        setListening(false);
        if (res.transcript) {
          setInput((prev) => (prev ? `${prev} ${res.transcript}` : res.transcript));
        } else {
          setError('Aucune parole détectée. Parlez plus près du micro ou tapez votre message.');
        }
      } catch (err) {
        setListening(false);
        setError(
          err instanceof Error
            ? err.message
            : 'Dictée hors ligne indisponible : tapez votre message ou installez le pack FR dans Paramètres → LIA Offline.'
        );
      }
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      source.connect(analyser);

      const bins = new Uint8Array(analyser.frequencyBinCount);
      const sample = () => {
        if (!micStreamRef.current) return;
        analyser.getByteFrequencyData(bins);
        let bassSum = 0;
        let midSum = 0;
        let highSum = 0;
        const len = bins.length;
        for (let i = 0; i < len; i++) {
          const val = bins[i] / 255;
          if (i < len * 0.25) bassSum += val;
          else if (i < len * 0.65) midSum += val;
          else highSum += val;
        }
        const bass = Math.min(1, (bassSum / Math.max(1, Math.floor(len * 0.25))) * 1.5);
        const mid = Math.min(1, (midSum / Math.max(1, Math.floor(len * 0.4))) * 1.6);
        const high = Math.min(1, (highSum / Math.max(1, Math.floor(len * 0.35))) * 1.8);
        voiceRef.current = {
          level: Math.min(1, Math.max(bass, mid) * 1.05),
          bass,
          mid,
          high,
        };
        analyserRafRef.current = requestAnimationFrame(sample);
      };
      analyserRafRef.current = requestAnimationFrame(sample);

      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : 'audio/webm';

      const recorder = new MediaRecorder(stream, { mimeType: preferredMime });
      mediaRecorderRef.current = recorder;
      recordedChunksRef.current = [];
      recordStartedAtRef.current = Date.now();

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        const elapsed = Math.max(1, Math.round((Date.now() - recordStartedAtRef.current) / 1000));
        const blob = new Blob(recordedChunksRef.current, { type: recorder.mimeType || preferredMime });
        const wasCancelled = cancelRecordRef.current;
        recordedChunksRef.current = [];
        stopMicCapture();
        if (!wasCancelled) {
          void handleSendVoiceMessage(blob, elapsed);
        }
      };

      recorder.start(180);
      setRecordingVoice(true);
      setListening(true);
      setRecordingSeconds(0);
      recordTimerRef.current = window.setInterval(() => {
        setRecordingSeconds(Math.round((Date.now() - recordStartedAtRef.current) / 1000));
      }, 400);

      // Optional live captioning during Focus voice capture (avoid mic contention on Android WebView)
      const isAndroidDevice =
        typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '');
      const SpeechRec =
        isAndroidDevice
          ? undefined
          : (
              window as unknown as {
                SpeechRecognition?: new () => {
                  lang: string;
                  continuous: boolean;
                  interimResults: boolean;
                  onresult: (ev: {
                    results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
                  }) => void;
                  onerror: () => void;
                  onend: () => void;
                  start: () => void;
                  stop: () => void;
                };
                webkitSpeechRecognition?: new () => {
                  lang: string;
                  continuous: boolean;
                  interimResults: boolean;
                  onresult: (ev: {
                    results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
                  }) => void;
                  onerror: () => void;
                  onend: () => void;
                  start: () => void;
                  stop: () => void;
                };
              }
            ).SpeechRecognition ||
            (
              window as unknown as {
                webkitSpeechRecognition?: new () => {
                  lang: string;
                  continuous: boolean;
                  interimResults: boolean;
                  onresult: (ev: {
                    results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
                  }) => void;
                  onerror: () => void;
                  onend: () => void;
                  start: () => void;
                  stop: () => void;
                };
              }
            ).webkitSpeechRecognition;

      if (SpeechRec) {
        try {
          const rec = new SpeechRec();
          rec.lang = 'fr-FR';
          rec.continuous = true;
          rec.interimResults = true;
          rec.onresult = (ev) => {
            let assembled = '';
            for (let i = 0; i < ev.results.length; i++) {
              assembled += ev.results[i][0].transcript + ' ';
            }
            setLiveTranscript(assembled.trim());
          };
          rec.onerror = () => {};
          rec.onend = () => {};
          rec.start();
          recognitionRef.current = rec;
        } catch {
          // Live transcript optional
        }
      }
    } catch {
      setError("Veuillez autoriser l'accès au microphone pour envoyer un message vocal à LIA PRUNELLE.");
      stopMicCapture();
    }
  };

  const stopAndSendVoiceRecording = () => {
    void unlockLiaAudio();
    cancelRecordRef.current = false;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      stopMicCapture();
    }
  };

  const cancelVoiceRecording = () => {
    cancelRecordRef.current = true;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      stopMicCapture();
    }
    setLiveTranscript('');
  };

  const toggleVoiceCapture = () => {
    if (recordingVoice || listening) {
      stopAndSendVoiceRecording();
    } else {
      void startVoiceRecording();
    }
  };

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const compressed = await compressImageToDataUrl(file, 960, 0.8);
      setPendingImage({
        dataUrl: compressed,
        mimeType: 'image/webp',
      });
      setMode('analyze');
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de lire l'image.");
    }
  };

  const handleDocumentPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    if (file.size > 4 * 1024 * 1024) {
      setError('Document trop volumineux (max 4 Mo).');
      return;
    }
    try {
      const lower = file.name.toLowerCase();
      if (
        file.type.startsWith('text/') ||
        lower.endsWith('.txt') ||
        lower.endsWith('.md') ||
        lower.endsWith('.csv') ||
        lower.endsWith('.json')
      ) {
        const textContent = (await file.text()).slice(0, 35000);
        setPendingDocument({
          name: file.name,
          mimeType: file.type || 'text/plain',
          textContent,
        });
      } else {
        const dataUrl = await blobToDataUrl(file);
        setPendingDocument({
          name: file.name,
          mimeType: file.type || 'application/pdf',
          dataUrl,
        });
      }
      setMode('analyze');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de lire le document.');
    }
  };

  const handleVideoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    try {
      const extracted = await extractVideoFrames(file, 4);
      const frames = extracted.map((f) => f.dataUrl);
      if (frames.length === 0) {
        throw new Error('Impossible d’extraire des images de cette vidéo.');
      }
      setPendingVideo({ name: file.name, frames });
      setMode('analyze');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de charger la vidéo.');
    }
  };

  const saveNewMemories = async (
    incoming: UserMemoryCandidate[],
    source: 'text' | 'voice' = 'text'
  ) => {
    if (!companionPrefs.memoryConsent) return;
    await saveExtractedUserMemories(currentProfile.uid, incoming, memories, source);
  };

  const handleAddManualMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualMemFact.trim()) return;
    await addManualUserMemory(currentProfile.uid, {
      category: manualMemCategory,
      fact: manualMemFact,
    });
    setManualMemFact('');
  };

  const handleSaveEditedMemory = async (memId: string) => {
    const trimmed = editingMemFact.trim().slice(0, 270);
    if (!trimmed) return;
    await updateUserMemory(memId, {
      category: editingMemCategory,
      fact: trimmed,
    });
    setEditingMemId(null);
    setEditingMemFact('');
  };

  const handleClearAllMemories = async () => {
    if (memories.length === 0) {
      setConfirmClearAllMemories(false);
      return;
    }
    await clearAllUserMemories(currentProfile.uid, memories);
    setConfirmClearAllMemories(false);
    setEditingMemId(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    void unlockLiaAudio();
    if ((!input.trim() && !pendingImage && !pendingDocument && !pendingVideo) || loading) return;

    const attachedImage = pendingImage;
    const attachedDoc = pendingDocument;
    const attachedVideo = pendingVideo;
    const userText =
      input.trim() ||
      (attachedDoc
        ? `Analyse et résume ce document (${attachedDoc.name}).`
        : attachedVideo
        ? `Analyse cette vidéo (${attachedVideo.name}).`
        : 'Analyse cette image en détail.');
    if (listening) stopMicCapture();
    stopSpeechOutput();
    if (chatAbortRef.current) {
      chatAbortRef.current.abort();
    }
    const controller = new AbortController();
    chatAbortRef.current = controller;

    setLiveTranscript('');
    setInput('');
    setPendingImage(null);
    setPendingDocument(null);
    setPendingVideo(null);
    setError(null);
    setFailedRetryText(null);
    setStreamingReply('');
    setLoading(true);

    const recalledHistory = findRecalledHistory(messages, userText, 14);
    const recentHistoryPayload = messages.slice(-14).map((m) => ({ role: m.role, text: m.text }));
    const memoryContextData = extractUserMemoryContext(memories, userText, recentHistoryPayload);
    const memoryStrings = memoryContextData.promptMemories;
    markUserMemoriesRecalled(memoryContextData.matchedMemoryIds);

    const userMsgId = generateSafeId('liau');
    const shouldStartOffline =
      engineMode === 'offline' ||
      (engineMode === 'auto' && !isNetworkOnline);
    const activeOfflineState = offlineModelStates[activeOfflineModelId];
    const hasLocalModelReady =
      activeOfflineState?.status === 'downloaded' || activeOfflineState?.status === 'ready';

    const boardIntent =
      !shouldStartOffline && !attachedDoc && !attachedVideo
        ? detectVisualBoardIntent(userText, mode, Boolean(activeBoard), Boolean(attachedImage))
        : { trigger: false, isRefinement: false, complexity: 'standard' as LiaBoardComplexity, topicHint: '' };

    let parallelBoardPromise: Promise<LiaBoardPayload | null> | null = null;
    if (boardIntent.trigger) {
      setBoardOpen(true);
      setSelectedHotspotId(null);
      if (boardIntent.isRefinement && activeBoard) {
        setBoardRefining(true);
        parallelBoardPromise = authFetch('/api/lia/board/refine', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            currentBoard: activeBoard,
            instruction: userText,
            complexity: boardIntent.complexity,
            recentHistory: recentHistoryPayload.slice(-6),
          }),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((d: { board?: LiaBoardPayload } | null) => d?.board || null)
          .catch(() => null)
          .finally(() => setBoardRefining(false));
      } else {
        setBoardLoading(true);
        parallelBoardPromise = fetchOrCreateBoard(
          boardIntent.topicHint,
          boardIntent.complexity,
          recentHistoryPayload
        ).finally(() => setBoardLoading(false));
      }
    }

    try {
      const displayUserText = attachedDoc
        ? `📄 ${attachedDoc.name}\n${userText}`
        : attachedVideo
        ? `🎬 ${attachedVideo.name}\n${userText}`
        : userText;

      const localUserMsg: LiaMessage = {
        id: userMsgId,
        ownerId: currentProfile.uid,
        role: 'user',
        text: displayUserText,
        ...(attachedImage ? { imageUrl: attachedImage.dataUrl } : {}),
        createdAt: new Date(),
      };
      setMessages((prev) => {
        const next = prev.some((m) => m.id === userMsgId) ? prev : [...prev, localUserMsg];
        writeSwrCache(`prunelle_cached_lia_msgs_${currentProfile.uid}`, next.slice(-80));
        return next;
      });

      const userDoc: Record<string, unknown> = {
        id: userMsgId,
        ownerId: currentProfile.uid,
        role: 'user',
        text: displayUserText,
        createdAt: serverTimestamp(),
      };
      if (attachedImage) userDoc.imageUrl = attachedImage.dataUrl;
      else if (attachedVideo?.frames[0]) userDoc.imageUrl = attachedVideo.frames[0];
      // Non-blocking Firestore persistence so streaming starts at 0ms
      void setDoc(doc(db, 'users', currentProfile.uid, 'liaMessages', userMsgId), userDoc).catch((err) => {
        if (!isOfflineFirestoreError(err)) {
          handleFirestoreError(err, OperationType.WRITE, `users/${currentProfile.uid}/liaMessages/${userMsgId}`);
        }
      });

      let replyStr = '';
      let parsedMemories: UserMemoryCandidate[] = [];
      let shouldDeferMemoryExtraction = false;
      let servedOffline = false;

      const runLocalGgufTurn = async () => {
        if (attachedImage || attachedVideo || (attachedDoc && !attachedDoc.textContent)) {
          throw new Error(
            "L'analyse visuelle (images, vidéos, PDF scannés) nécessite LIA Online. En mode Offline, envoyez du texte ou un fichier .txt/.md."
          );
        }
        const promptInput = attachedDoc?.textContent
          ? `${userText}\n\n[Document joint : ${attachedDoc.name}]\n${attachedDoc.textContent.slice(0, 2200)}`
          : userText;

        const offlineResult = await liaOfflineBridge.generateReplyStream({
          uid: currentProfile.uid,
          userName: activeCallName,
          userText: promptInput,
          history: recentHistoryPayload,
          mode,
          companionPrefs,
          modelId: activeOfflineModelId,
          signal: controller.signal,
          onToken: (partial) => {
            setStreamingReply(partial);
          },
        });
        setLastOfflineMetrics(offlineResult.metrics);
        servedOffline = true;
        if (engineMode === 'auto') {
          usedOfflineDuringOutageRef.current = true;
        }
        return offlineResult.reply.slice(0, 12000);
      };

      const hasRichAttachments = Boolean(attachedDoc || attachedVideo);

      if (shouldStartOffline) {
        replyStr = await runLocalGgufTurn();
      } else {
        try {
          if (!hasRichAttachments) {
            const streamRes = await authFetch('/api/lia/chat/stream', {
              method: 'POST',
              signal: controller.signal,
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                message: userText,
                mode,
                userName: currentProfile.displayName,
                memories: memoryStrings,
                memoryContext: memoryContextData.contextSummary,
                recalledHistory,
                companionPrefs,
                history: recentHistoryPayload,
                imageBase64: attachedImage?.dataUrl,
                imageMimeType: attachedImage?.mimeType,
              }),
            });

            const ctype = streamRes.headers.get('content-type') || '';
            if (streamRes.ok && ctype.includes('text/event-stream') && streamRes.body) {
              const reader = streamRes.body.getReader();
              const decoder = new TextDecoder();
              let buffer = '';
              let assembled = '';

              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });
                const lines = buffer.split('\n');
                buffer = lines.pop() || '';
                for (const line of lines) {
                  if (!line.startsWith('data: ')) continue;
                  const raw = line.slice(6).trim();
                  if (!raw) continue;
                  try {
                    const evt = JSON.parse(raw) as {
                      chunk?: string;
                      done?: boolean;
                      reply?: string;
                      newMemories?: Array<{ category: string; fact: string }>;
                      deferMemoryExtraction?: boolean;
                      error?: string;
                    };
                    if (evt.error) throw new Error(evt.error);
                    if (evt.chunk) {
                      assembled += evt.chunk;
                      setStreamingReply(assembled);
                    }
                    if (evt.done) {
                      if (evt.reply) assembled = evt.reply;
                      if (Array.isArray(evt.newMemories)) parsedMemories = evt.newMemories;
                      if (evt.deferMemoryExtraction) shouldDeferMemoryExtraction = true;
                    }
                  } catch (parseErr) {
                    if (parseErr instanceof Error && !parseErr.message.includes('JSON')) {
                      throw parseErr;
                    }
                  }
                }
              }
              replyStr = assembled.trim().slice(0, 12000);
            }
          }

          if (!replyStr) {
            const response = await authFetch('/api/lia/chat', {
              method: 'POST',
              signal: controller.signal,
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                message: userText,
                mode,
                userName: currentProfile.displayName,
                memories: memoryStrings,
                memoryContext: memoryContextData.contextSummary,
                recalledHistory,
                companionPrefs,
                history: recentHistoryPayload,
                imageBase64: attachedImage?.dataUrl,
                imageMimeType: attachedImage?.mimeType,
                documentBase64: attachedDoc?.dataUrl,
                documentMimeType: attachedDoc?.mimeType,
                documentName: attachedDoc?.name,
                documentText: attachedDoc?.textContent,
                videoFrames: attachedVideo?.frames,
              }),
            });
            const data = await response.json();
            if (!response.ok) {
              throw new Error(data.error || 'LIA PRUNELLE est momentanément indisponible.');
            }
            replyStr = String(data.reply).slice(0, 12000);
            if (Array.isArray(data.newMemories)) parsedMemories = data.newMemories;
          }
        } catch (onlineErr) {
          if (onlineErr instanceof DOMException && onlineErr.name === 'AbortError') {
            throw onlineErr;
          }
          if (engineMode === 'auto' && hasLocalModelReady && !attachedImage && !attachedVideo) {
            setStreamingReply('');
            replyStr = await runLocalGgufTurn();
          } else {
            throw onlineErr;
          }
        }
      }

      if (!replyStr) {
        throw new Error("LIA PRUNELLE n'a pas retourné de réponse exploitable.");
      }

      const aiMsgId = generateSafeId('liaa');

      const localAiMsg: LiaMessage = {
        id: aiMsgId,
        ownerId: currentProfile.uid,
        role: 'assistant',
        messageType: 'text',
        text: replyStr,
        createdAt: new Date(),
      };
      setMessages((prev) => {
        const next = prev.some((m) => m.id === aiMsgId) ? prev : [...prev, localAiMsg];
        writeSwrCache(`prunelle_cached_lia_msgs_${currentProfile.uid}`, next.slice(-80));
        return next;
      });

      // Attach Smart Board asynchronously without delaying message persistence or voice playback
      if (parallelBoardPromise) {
        void parallelBoardPromise.then((resolvedBoard) => {
          if (resolvedBoard) {
            setActiveBoard(resolvedBoard);
            setActiveStepIndex(0);
            void setCachedLiaBoard(resolvedBoard);
            void setDoc(
              doc(db, 'users', currentProfile.uid, 'liaMessages', aiMsgId),
              { board: compactBoardForFirestore(resolvedBoard) },
              { merge: true }
            ).catch(() => {});
          } else {
            setBoardOpen(false);
          }
        });
      }

      const aiDocPayload: Record<string, unknown> = {
        id: aiMsgId,
        ownerId: currentProfile.uid,
        role: 'assistant',
        messageType: 'text',
        text: replyStr,
        createdAt: serverTimestamp(),
      };
      // Firestore fires local latency-compensated snapshot immediately; write async to avoid UI stall
      void setDoc(doc(db, 'users', currentProfile.uid, 'liaMessages', aiMsgId), aiDocPayload).catch(
        (err) => {
          if (!isOfflineFirestoreError(err)) {
            handleFirestoreError(
              err,
              OperationType.WRITE,
              `users/${currentProfile.uid}/liaMessages/${aiMsgId}`
            );
          }
        }
      );

      setStreamingReply('');
      setLoading(false);

      // Start speech output immediately upon reply completion with monotonic turn token
      void speakLiaReply(replyStr, aiMsgId);

      // Extract & store user memories completely in background without delaying conversation UI
      if (companionPrefs.memoryConsent) {
        if (servedOffline) {
          const offlineFacts = extractOfflineCandidateFacts(userText);
          for (const candidate of offlineFacts) {
            void addOfflineEncryptedMemory(currentProfile.uid, {
              ...candidate,
              source: 'offline_text',
            }).then(setOfflineMemories);
          }
        } else if (parsedMemories.length > 0) {
          void saveNewMemories(parsedMemories, 'text');
        } else if (shouldDeferMemoryExtraction && userText.length >= 6) {
          void authFetch('/api/lia/memories/extract', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userMessage: userText,
              assistantReply: replyStr,
              existingMemories: memoryStrings,
              userName: activeCallName,
            }),
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((d: { memories?: UserMemoryCandidate[] } | null) => {
              if (d && Array.isArray(d.memories) && d.memories.length > 0) {
                void saveNewMemories(d.memories, 'text');
              }
            })
            .catch(() => {});
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      setError(err instanceof Error ? err.message : 'Erreur de connexion à LIA PRUNELLE.');
      setFailedRetryText(userText);
    } finally {
      if (chatAbortRef.current === controller) {
        chatAbortRef.current = null;
      }
      setStreamingReply('');
      setLoading(false);
    }
  };

  // Studio Vidéo Generation & Export
  const handlePickRefImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await compressImageToDataUrl(file, 720, 0.78);
      setRefImage({ dataUrl, mimeType: 'image/webp' });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de lire l'image de référence.");
    }
  };

  const handleGenerateVideoStoryboard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!videoPrompt.trim() || generatingVideo) return;
    setError(null);
    setGeneratingVideo(true);
    try {
      const res = await authFetch('/api/lia/video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: videoPrompt.trim(),
          aspectRatio: videoRatio,
          durationSec: videoDuration,
          referenceImageBase64: refImage?.dataUrl,
          referenceImageMimeType: refImage?.mimeType,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Échec de génération vidéo.');
      const sb = data.storyboard as LiaVideoStoryboard;
      setActiveStoryboard(sb);

      const vidId = generateSafeId('lvid');
      await setDoc(doc(db, 'users', currentProfile.uid, 'liaVideos', vidId), {
        id: vidId,
        ownerId: currentProfile.uid,
        prompt: videoPrompt.trim().slice(0, 950),
        aspectRatio: sb.aspectRatio,
        durationSec: Math.max(10, Math.min(180, Math.round(sb.totalDurationSec || videoDuration))),
        title: (sb.title || videoPrompt).slice(0, 140),
        storyboardJson: JSON.stringify(sb).slice(0, 175000),
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur du Studio Vidéo LIA.');
    } finally {
      setGeneratingVideo(false);
    }
  };

  const handleExportWebm = async () => {
    if (!activeStoryboard || exportingWebm) return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    setExportingWebm(true);
    setExportPct(0);
    setError(null);

    try {
      const capCanvas = canvas as HTMLCanvasElement & {
        captureStream?: (fps?: number) => MediaStream;
      };
      if (typeof MediaRecorder === 'undefined' || typeof capCanvas.captureStream !== 'function') {
        throw new Error('Export vidéo non supporté par ce navigateur.');
      }
      const candidates = [
        'video/webm;codecs=vp9',
        'video/webm;codecs=vp8',
        'video/webm',
        'video/mp4',
      ];
      const mimeType = candidates.find((m) => {
        try {
          return MediaRecorder.isTypeSupported(m);
        } catch {
          return false;
        }
      });
      if (!mimeType) {
        throw new Error('Aucun codec vidéo compatible disponible sur cet appareil.');
      }
      const stream = capCanvas.captureStream(24);
      const recorder = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: 1_500_000,
      });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };

      const donePromise = new Promise<Blob>((resolve) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
      });

      const w = canvas.width;
      const h = canvas.height;
      const totalSec = Math.max(10, totalPreviewSec);
      const fps = 20;
      const totalFrames = Math.round(totalSec * fps);

      recorder.start(200);
      for (let f = 0; f <= totalFrames; f++) {
        const sec = (f / totalFrames) * totalSec;
        let acc = 0;
        let targetIdx = 0;
        let localProgress = 0;
        for (let i = 0; i < activeStoryboard.scenes.length; i++) {
          const d = activeStoryboard.scenes[i].durationSec || 8;
          if (sec <= acc + d || i === activeStoryboard.scenes.length - 1) {
            targetIdx = i;
            localProgress = Math.max(0, Math.min(1, (sec - acc) / Math.max(1, d)));
            break;
          }
          acc += d;
        }
        const sc = activeStoryboard.scenes[targetIdx];
        if (sc) {
          drawSceneOnCanvas(ctx, w, h, sc, sceneImagesRef.current[targetIdx] || null, localProgress);
        }
        setExportPct(Math.round((f / totalFrames) * 100));
        await new Promise((r) => setTimeout(r, 1000 / fps));
      }
      recorder.stop();
      const webmBlob = await donePromise;
      const url = URL.createObjectURL(webmBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(activeStoryboard.title || 'lia_prunelle_video')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')}.webm`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'exporter le fichier WebM.");
    } finally {
      setExportingWebm(false);
      setExportPct(0);
    }
  };

  const isExplainingMode =
    mode === 'explain' || mode === 'homework' || isNarratingBoard || boardOpen;

  const focusPhase: LiaFocusPhase = loading
    ? 'generating'
    : speaking
    ? 'speaking'
    : listening
    ? 'listening'
    : 'idle';

  const latestAssistantMsg = [...messages].reverse().find((m) => m.role === 'assistant');

  const avatarExpression = useMemo(
    () =>
      detectConversationExpression(
        streamingReply || latestAssistantMsg?.text || input,
        focusPhase,
        isExplainingMode
      ),
    [streamingReply, latestAssistantMsg?.text, input, focusPhase, isExplainingMode]
  );

  const togglePlayVoiceRef = useRef(handleTogglePlayVoiceMessage);
  togglePlayVoiceRef.current = handleTogglePlayVoiceMessage;

  const handleTogglePlayVoiceStable = useCallback((msg: LiaMessage) => {
    void togglePlayVoiceRef.current(msg);
  }, []);

  const handleToggleTranscriptStable = useCallback((msgId: string) => {
    setExpandedTranscripts((prev) => ({ ...prev, [msgId]: !prev[msgId] }));
  }, []);

  const handleShareTextStable = useCallback((text: string) => {
    setShareText(text);
  }, []);

  const registerMsgRefStable = useCallback((msgId: string, el: HTMLDivElement | null) => {
    msgRefs.current[msgId] = el;
  }, []);

  const handleOpenLiveCall = () => {
    void unlockLiaAudio();
    cancelRecordRef.current = true;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
    stopMicCapture();
    stopSpeechOutput();
    setFocusMode(false);
    setLiveCallOpen(true);
  };

  const handleConfirmPersonaModal = async (persona: LiaAvatarPersona, voice: LiaVoiceName) => {
    void unlockLiaAudio();
    handleSelectVoice(voice);
    await updateCompanionPrefs({
      avatarGender: persona,
      voiceName: voice,
      personaChosen: true,
    });
    setShowPersonaSelector(false);
    hasAutoGreetedRef.current = true;
    void playWelcomeGreeting(true);
  };

  const handlePersistLiveTurn = useCallback(
    (userText: string, assistantText: string) => {
      const cleanUser = userText.trim();
      const cleanAssistant = assistantText.trim();
      if (!cleanUser && !cleanAssistant) return;

      if (cleanUser) {
        const uId = generateSafeId('liau');
        void setDoc(doc(db, 'users', currentProfile.uid, 'liaMessages', uId), {
          id: uId,
          ownerId: currentProfile.uid,
          role: 'user',
          messageType: 'text',
          text: cleanUser.slice(0, 12000),
          createdAt: serverTimestamp(),
        }).catch(() => {});
      }

      if (cleanAssistant) {
        const aId = generateSafeId('liaa');
        void setDoc(doc(db, 'users', currentProfile.uid, 'liaMessages', aId), {
          id: aId,
          ownerId: currentProfile.uid,
          role: 'assistant',
          messageType: 'text',
          text: cleanAssistant.slice(0, 12000),
          createdAt: serverTimestamp(),
        }).catch(() => {});
      }

      if (companionPrefs.memoryConsent && cleanUser.length >= 6 && cleanAssistant) {
        const memStrings = memories.map((m) => `${m.category}: ${m.fact}`);
        void authFetch('/api/lia/memories/extract', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userMessage: cleanUser,
            assistantReply: cleanAssistant,
            existingMemories: memStrings,
            userName: activeCallName,
          }),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((d: { memories?: UserMemoryCandidate[] } | null) => {
            if (d && Array.isArray(d.memories) && d.memories.length > 0) {
              void saveExtractedUserMemories(currentProfile.uid, d.memories, memories, 'voice');
            }
          })
          .catch(() => {});
      }
    },
    [currentProfile.uid, companionPrefs.memoryConsent, memories, activeCallName]
  );

  const liveCallMemoryData = useMemo(() => {
    const recent = messages.slice(-12).map((m) => ({ role: m.role, text: m.text }));
    const ctx = extractUserMemoryContext(memories, '', recent);
    const recalled = findRecalledHistory(messages, '', 12);
    return {
      recentHistory: recent,
      memories: ctx.promptMemories,
      memoryContext: ctx.contextSummary,
      recalledHistory: recalled,
    };
  }, [messages, memories]);

  const filteredTopicMessages = useMemo(() => {
    const q = topicQuery.trim().toLowerCase();
    if (!q) return [];
    return [...messages]
      .reverse()
      .filter((m) => m.text && m.text.toLowerCase().includes(q))
      .slice(0, 12);
  }, [messages, topicQuery]);

  const filteredMemories = useMemo(() => {
    const q = memorySearchFilter.trim().toLowerCase();
    return memories.filter((m) => {
      const mType = inferMemoryType(m.category, m.memoryType);
      if (memoryTypeFilter !== 'all' && mType !== memoryTypeFilter) {
        return false;
      }
      if (!q) return true;
      return (
        m.fact.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q) ||
        (Array.isArray(m.tags) && m.tags.some((t) => t.includes(q)))
      );
    });
  }, [memories, memorySearchFilter, memoryTypeFilter]);

  const modeCards: Array<{ id: LiaMode; label: string; icon: React.ReactNode }> = [
    { id: 'companion', label: 'Meilleur ami', icon: <HeartHandshake className="w-3.5 h-3.5" /> },
    { id: 'assistant', label: 'Question', icon: <MessageSquare className="w-3.5 h-3.5" /> },
    { id: 'translate', label: 'Traduire', icon: <Languages className="w-3.5 h-3.5" /> },
    { id: 'homework', label: 'Devoirs', icon: <GraduationCap className="w-3.5 h-3.5" /> },
    { id: 'draft', label: 'Rédiger', icon: <PenLine className="w-3.5 h-3.5" /> },
    { id: 'summarize', label: 'Résumer', icon: <FileText className="w-3.5 h-3.5" /> },
    { id: 'explain', label: 'Expliquer', icon: <BookOpen className="w-3.5 h-3.5" /> },
    { id: 'analyze', label: 'Média / Doc', icon: <ImageIcon className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="h-full flex flex-col bg-[#FAF9FA] dark:bg-[#100E14]">
      <header className="px-4 sm:px-6 py-3 bg-white dark:bg-[#141218] border-b border-black/6 dark:border-white/8 flex items-center justify-between gap-2.5 flex-wrap relative z-20">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-10 h-10 rounded-full flex items-center justify-center border border-white/20 shadow-sm shrink-0 transition-transform ${
              focusPhase === 'speaking'
                ? 'scale-105 ring-2 ring-[#DFB5D5] animate-pulse'
                : focusPhase === 'listening'
                ? 'ring-2 ring-emerald-400 animate-pulse'
                : focusPhase === 'generating'
                ? 'ring-2 ring-amber-400 animate-pulse'
                : ''
            } ${LIA_PERSONAS[activePersona].badgeBgClass}`}
            aria-hidden="true"
          >
            <Bot className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="font-display text-base font-bold">LIA PRUNELLE</h1>
              <span className="px-2 py-0.5 rounded-lg text-[11px] font-medium bg-[#F2EEF3] dark:bg-[#1E1A26] text-[#6B2D5C] dark:text-[#DFB5D5]">
                {modeCards.find((m) => m.id === mode)?.label || 'Meilleur ami'}
              </span>
              <span
                className={`px-2 py-0.5 rounded-lg text-[11px] font-semibold flex items-center gap-1 ${
                  engineMode === 'offline' || (engineMode === 'auto' && !isNetworkOnline)
                    ? 'bg-amber-100 dark:bg-amber-950/45 text-amber-800 dark:text-amber-300'
                    : 'bg-emerald-100 dark:bg-emerald-950/45 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {engineMode === 'offline' || (engineMode === 'auto' && !isNetworkOnline) ? (
                  <>
                    <WifiOff className="w-3 h-3" />
                    <span>
                      Offline · {getOfflineModelSpec(activeOfflineModelId)?.shortName || 'GGUF'}
                    </span>
                  </>
                ) : (
                  <>
                    <Wifi className="w-3 h-3" />
                    <span>{engineMode === 'auto' ? 'Auto · Online' : 'Online'}</span>
                  </>
                )}
              </span>
            </div>
            <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1] truncate">
              {LIA_PERSONAS[activePersona].title} ·{' '}
              {lastOfflineMetrics && (engineMode === 'offline' || !isNetworkOnline)
                ? `${lastOfflineMetrics.tokensPerSec} tok/s · ${offlineMemories.length} souvenirs AES-256`
                : 'IA vocale, Tableau Intelligent & Mode Hors Ligne'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Primary Sub-view Switch: Chat vs Studio Vidéo */}
          <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F2EEF3] dark:bg-[#191620]">
            <button
              type="button"
              onClick={() => setLiaSection('chat')}
              className={`min-h-[34px] px-2.5 sm:px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${
                liaSection === 'chat'
                  ? 'bg-white dark:bg-[#26212E] text-[#171419] dark:text-white shadow-xs'
                  : 'text-[#6E6474] dark:text-[#9A91A1]'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>Discussion</span>
            </button>
            <button
              type="button"
              onClick={() => setLiaSection('video')}
              className={`min-h-[34px] px-2.5 sm:px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${
                liaSection === 'video'
                  ? 'bg-white dark:bg-[#26212E] text-[#171419] dark:text-white shadow-xs'
                  : 'text-[#6E6474] dark:text-[#9A91A1]'
              }`}
            >
              <Clapperboard className="w-3.5 h-3.5" />
              <span>Studio Vidéo</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleOpenLiveCall}
            className="min-h-[36px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 shadow-xs transition-colors"
            title="Lancer une conversation vocale continue en mains libres avec LIA"
          >
            <PhoneCall className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">En direct</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setLiaSection('chat');
              openFocusMode();
            }}
            className="min-h-[36px] px-3 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-semibold flex items-center gap-1.5 shadow-xs transition-colors"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Mode Focus</span>
          </button>

          {/* Clean Overflow Menu (⋮) grouping modes, voice, persona, board, search, memory, and RAM mode */}
          <div className="relative" ref={liaMenuRef}>
            <button
              type="button"
              onClick={() => setShowLiaOverflowMenu((v) => !v)}
              className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-colors ${
                showLiaOverflowMenu
                  ? 'border-[#6B2D5C] bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5]'
                  : 'border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5 text-[#171419] dark:text-white'
              }`}
              aria-label="Menu des options LIA PRUNELLE"
              aria-expanded={showLiaOverflowMenu}
              title="Modes, voix, mémoire et paramètres LIA"
            >
              <MoreVertical className="w-4 h-4" />
            </button>

            {showLiaOverflowMenu && (
              <div className="absolute right-0 mt-2 w-72 sm:w-80 rounded-2xl bg-white dark:bg-[#191620] border border-black/10 dark:border-white/15 shadow-2xl p-3 space-y-3 z-50">
                {liaSection === 'chat' && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#7D7383] dark:text-[#8E8495] px-1">
                      Mode d’assistance
                    </p>
                    <div className="grid grid-cols-2 gap-1.5">
                      {modeCards.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            setMode(m.id);
                            setShowLiaOverflowMenu(false);
                          }}
                          className={`min-h-[34px] px-2.5 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 transition-colors ${
                            mode === m.id
                              ? 'bg-[#6B2D5C] text-white'
                              : 'bg-[#F2EEF3] dark:bg-[#241F2D] text-[#171419] dark:text-white/85 hover:bg-[#E7E0EB] dark:hover:bg-[#2E2738]'
                          }`}
                        >
                          {m.icon}
                          <span className="truncate">{m.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {liaSection === 'chat' && (
                  <div className="space-y-1.5 border-t border-black/6 dark:border-white/10 pt-2.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#7D7383] dark:text-[#8E8495] px-1">
                      Voix & Personnalité
                    </p>
                    <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#F2EEF3] dark:bg-[#241F2D]">
                      <Volume2 className="w-3.5 h-3.5 text-[#6B2D5C] dark:text-[#DFB5D5] shrink-0" />
                      <select
                        value={selectedVoice}
                        onChange={(e) => {
                          const nextV = e.target.value as LiaVoiceName;
                          handleSelectVoice(nextV);
                          void updateCompanionPrefs({ voiceName: nextV });
                        }}
                        aria-label="Voix de LIA PRUNELLE"
                        className="flex-1 bg-transparent text-xs font-medium focus:outline-none cursor-pointer"
                      >
                        {LIA_VOICES.map((v) => (
                          <option key={v.id} value={v.id} className="bg-white dark:bg-[#17151C]">
                            {v.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={handlePreviewSelectedVoice}
                        disabled={previewingVoice}
                        className="px-2 py-1 rounded-lg bg-white dark:bg-[#312A3C] text-[11px] font-semibold text-[#6B2D5C] dark:text-[#DFB5D5] flex items-center gap-1 shrink-0"
                      >
                        {previewingVoice ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Play className="w-2.5 h-2.5" />
                        )}
                        <span>Tester</span>
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setShowPersonaSelector(true);
                        setShowLiaOverflowMenu(false);
                      }}
                      className="w-full min-h-[36px] px-3 rounded-xl bg-[#F2EEF3] dark:bg-[#241F2D] hover:bg-[#E7E0EB] dark:hover:bg-[#2E2738] text-xs font-medium flex items-center justify-between"
                    >
                      <span>Personnalité : {LIA_PERSONAS[activePersona].title}</span>
                      <span className="text-[#6B2D5C] dark:text-[#DFB5D5] font-semibold">Changer</span>
                    </button>
                  </div>
                )}

                <div className="space-y-1.5 border-t border-black/6 dark:border-white/10 pt-2.5">
                  {liaSection === 'chat' && messages.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowTopicSearch((v) => !v);
                        setShowLiaOverflowMenu(false);
                      }}
                      className="w-full min-h-[36px] px-3 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 text-xs font-medium flex items-center gap-2"
                    >
                      <Search className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                      <span>{showTopicSearch ? 'Masquer sujets passés' : 'Rechercher sujets passés'}</span>
                    </button>
                  )}

                  {liaSection === 'chat' && (activeBoard || boardLoading) && (
                    <button
                      type="button"
                      onClick={() => {
                        setBoardOpen((v) => !v);
                        setShowLiaOverflowMenu(false);
                      }}
                      className="w-full min-h-[36px] px-3 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 text-xs font-medium flex items-center gap-2"
                    >
                      <LayoutGrid className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                      <span>{boardOpen ? 'Masquer le Tableau Intelligent' : 'Afficher le Tableau Intelligent'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setShowMemoryDrawer(true);
                      setConfirmClearAllMemories(false);
                      setShowLiaOverflowMenu(false);
                    }}
                    className="w-full min-h-[36px] px-3 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 text-xs font-medium flex items-center justify-between"
                  >
                    <span className="flex items-center gap-2">
                      <Brain className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                      <span>Mémoire ({memories.length})</span>
                    </span>
                    <span className="text-[11px] text-[#7D7383]">
                      {companionPrefs.memoryConsent ? 'Active' : 'En pause'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      void updateCompanionPrefs({ lowRamMode: !companionPrefs.lowRamMode });
                    }}
                    className="w-full min-h-[36px] px-3 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 text-xs font-medium flex items-center justify-between"
                  >
                    <span className="flex items-center gap-2">
                      <Cpu className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                      <span>Mode Éco RAM Android</span>
                    </span>
                    <span
                      className={`text-[11px] font-semibold ${
                        companionPrefs.lowRamMode ? 'text-emerald-600 dark:text-emerald-400' : 'text-[#7D7383]'
                      }`}
                    >
                      {companionPrefs.lowRamMode ? 'Activé' : 'Fluide'}
                    </span>
                  </button>

                  <div className="pt-1.5 border-t border-black/6 dark:border-white/10 space-y-1.5">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-[#7D7383] px-1">
                      Moteur IA (Online / Offline)
                    </p>
                    <div className="grid grid-cols-3 gap-1">
                      {(['auto', 'online', 'offline'] as const).map((mMode) => (
                        <button
                          key={mMode}
                          type="button"
                          onClick={() => {
                            setEngineMode(mMode);
                            liaOfflineBridge.setStoredEngineMode(currentProfile.uid, mMode);
                            setShowReturnToOnlineBanner(false);
                          }}
                          className={`min-h-[32px] rounded-lg text-[11px] font-semibold capitalize ${
                            engineMode === mMode
                              ? 'bg-[#6B2D5C] text-white'
                              : 'bg-[#F2EEF3] dark:bg-[#241F2D] text-[#6E6474] dark:text-[#CBC3D1]'
                          }`}
                        >
                          {mMode === 'auto' ? 'Auto' : mMode === 'online' ? 'Online' : 'Offline'}
                        </button>
                      ))}
                    </div>
                    {onOpenLiaOfflineSettings && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowLiaOverflowMenu(false);
                          onOpenLiaOfflineSettings();
                        }}
                        className="w-full min-h-[36px] px-3 rounded-xl bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] text-xs font-semibold flex items-center justify-between"
                      >
                        <span className="flex items-center gap-2">
                          <Download className="w-3.5 h-3.5" />
                          <span>Gérer LIA Offline (GGUF & Packs)</span>
                        </span>
                        <span>→</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {liaSection === 'chat' ? (
        <>
          {/* Interactive 3D Robot Avatar Hero Stage (enlarged cleanly with uncluttered bottom studio dock) */}
          <div className="bg-[#110C18] border-b border-white/10 shrink-0">
            <div className="max-w-5xl mx-auto px-3 sm:px-6 pt-2 pb-2 space-y-2">
              {geminiReady === false && (
                <div className="px-3.5 py-2 rounded-xl bg-amber-950/80 border border-amber-500/40 text-amber-100 text-xs flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
                  <span>
                    Clé API Gemini serveur absente (<code className="font-mono">GEMINI_API_KEY</code>). Ajoutez-la dans l’environnement pour activer la voix naturelle et les réponses IA en direct.
                  </span>
                </div>
              )}

              <div
                className={`relative rounded-2xl overflow-hidden border border-white/12 bg-[#110C18] transition-[height] duration-300 ${
                  compactRobot ? 'h-[155px] sm:h-[195px]' : 'h-[270px] sm:h-[340px] lg:h-[370px]'
                }`}
              >
                {!focusMode && !liveCallOpen && !showPersonaSelector && (
                  <PrunelleRobotAvatar3D
                    persona={activePersona}
                    phase={focusPhase}
                    expression={avatarExpression}
                    voiceRef={voiceRef}
                    compact={compactRobot}
                    happyUntilMs={happyUntilMs}
                    lowRamMode={Boolean(companionPrefs.lowRamMode)}
                    isExplaining={isExplainingMode}
                    onCharacterStateChange={setCharacterState}
                  />
                )}

                {/* Top minimal greeting caption */}
                <div className="absolute top-2.5 left-3 right-3 flex items-start justify-between gap-2 pointer-events-none">
                  <div className="px-3 py-1.5 rounded-xl bg-[#181122]/90 border border-white/15 text-white max-w-md pointer-events-auto flex items-center gap-2 flex-wrap">
                    <span
                      className={`inline-block w-2 h-2 rounded-full shrink-0 ${
                        characterState === 'talking' || characterState === 'explaining'
                          ? 'bg-[#DFB5D5] animate-pulse'
                          : characterState === 'listening'
                          ? 'bg-emerald-400 animate-pulse'
                          : characterState === 'thinking'
                          ? 'bg-amber-400 animate-pulse'
                          : 'bg-sky-400'
                      }`}
                    />
                    <span className="text-[10px] font-bold uppercase tracking-wider text-white/70">
                      {LIA_CHARACTER_STATE_LABELS[characterState]}
                    </span>
                    <p className="text-[11px] font-semibold text-[#F4D0EC]">
                      {focusPhase === 'generating'
                        ? `${LIA_PERSONAS[activePersona].shortName} réfléchit...`
                        : focusPhase === 'speaking'
                        ? `${LIA_PERSONAS[activePersona].shortName} te parle...`
                        : focusPhase === 'listening'
                        ? `${LIA_PERSONAS[activePersona].shortName} t’écoute...`
                        : `« ${greetingText} »`}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 pointer-events-auto">
                    <button
                      type="button"
                      onClick={() =>
                        void updateCompanionPrefs({ lowRamMode: !companionPrefs.lowRamMode })
                      }
                      className={`min-h-[30px] px-2.5 rounded-lg border text-[11px] font-medium flex items-center gap-1 ${
                        companionPrefs.lowRamMode
                          ? 'bg-emerald-950/90 border-emerald-500/45 text-emerald-200'
                          : 'bg-[#181122]/90 border-white/15 text-white/80 hover:text-white'
                      }`}
                      title="Optimiser les animations pour téléphones Android avec peu de RAM"
                    >
                      <Cpu className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">
                        {companionPrefs.lowRamMode ? 'Éco RAM' : 'Fluide'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setCompactRobot((v) => !v)}
                      className="min-h-[30px] px-2.5 rounded-lg bg-[#181122]/90 border border-white/15 text-[11px] font-medium text-white/85 hover:text-white flex items-center gap-1"
                      title={compactRobot ? 'Agrandir le personnage' : 'Réduire l’aperçu'}
                    >
                      {compactRobot ? (
                        <>
                          <ChevronDown className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Agrandir</span>
                        </>
                      ) : (
                        <>
                          <ChevronUp className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Réduire</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Unified Bottom Studio Dock */}
                <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={handleOpenLiveCall}
                      className="min-h-[34px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 shadow-xs transition-colors"
                    >
                      <PhoneCall className="w-3.5 h-3.5" />
                      <span>Conversation en direct</span>
                    </button>

                    <button
                      type="button"
                      disabled={loading || processingVoice}
                      onClick={toggleVoiceCapture}
                      className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50 ${
                        recordingVoice || listening
                          ? 'bg-red-600 text-white'
                          : 'bg-[#6B2D5C] hover:bg-[#7D356B] text-white'
                      }`}
                    >
                      {recordingVoice ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                      <span>
                        {recordingVoice
                          ? `Envoyer (${formatVoiceSec(recordingSeconds)})`
                          : 'Note vocale'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void playWelcomeGreeting(true)}
                      className={`min-h-[34px] px-2.5 rounded-xl text-xs font-medium flex items-center gap-1.5 border ${
                        greetingAutoplayBlocked
                          ? 'bg-amber-500 border-amber-300 text-black font-bold animate-pulse'
                          : 'bg-[#181122]/95 border-white/15 text-white/85 hover:text-white'
                      }`}
                      title="Écouter l’accueil vocal de LIA"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>
                        {greetingAutoplayBlocked ? 'Activer le son' : 'Accueil'}
                      </span>
                    </button>
                  </div>

                  <div className="flex items-center gap-2 px-2.5 py-1 rounded-xl bg-[#181122]/95 border border-white/15">
                    <button
                      type="button"
                      onClick={handleToggleVoiceOutput}
                      className="min-h-[26px] text-xs font-medium text-white/90 hover:text-white flex items-center gap-1.5"
                      title={voiceOutputEnabled ? 'Couper la voix de LIA' : 'Activer les réponses vocales'}
                    >
                      {voiceOutputEnabled && voiceVolume > 0 ? (
                        <Volume2 className="w-3.5 h-3.5 text-[#DFB5D5]" />
                      ) : (
                        <VolumeX className="w-3.5 h-3.5 text-white/55" />
                      )}
                      <span className="hidden sm:inline">
                        {voiceOutputEnabled && voiceVolume > 0 ? 'Voix' : 'Muet'}
                      </span>
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={2}
                      step={0.05}
                      value={voiceOutputEnabled ? voiceVolume : 0}
                      onChange={(e) => handleChangeVoiceVolume(Number(e.target.value))}
                      aria-label="Volume vocal de LIA"
                      className="w-16 sm:w-20 accent-[#DFB5D5] cursor-pointer"
                    />
                    <span className="text-[10px] font-mono text-white/75 w-8 text-right shrink-0">
                      {voiceOutputEnabled ? `${Math.round(voiceVolume * 100)}%` : '0%'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 space-y-4">
            <div className="max-w-5xl mx-auto space-y-4">
              {boardOpen && (activeBoard || boardLoading) && (
                <div ref={boardPanelRef}>
                  <LiaSmartBoard
                    board={activeBoard}
                    loading={boardLoading}
                    refining={boardRefining}
                    activeStepIndex={activeStepIndex}
                    selectedHotspotId={selectedHotspotId}
                    isNarrating={isNarratingBoard}
                    onSelectStep={(idx) => {
                      stopSpeechOutput();
                      setActiveStepIndex(idx);
                    }}
                    onSelectHotspot={(hotspot) => {
                      if (hotspot) {
                        stopSpeechOutput();
                        setSelectedHotspotId(hotspot.id);
                      } else {
                        setSelectedHotspotId(null);
                      }
                    }}
                    onAskAboutHotspot={handleAskAboutHotspot}
                    onToggleNarration={() => {
                      if (!activeBoard) return;
                      if (isNarratingBoard) {
                        stopSpeechOutput();
                      } else {
                        void playBoardStepQueue(activeBoard, activeStepIndex);
                      }
                    }}
                    onRefineBoard={(instruction, complexity) =>
                      void handleRefineActiveBoard(instruction, complexity)
                    }
                    onClose={() => {
                      stopSpeechOutput();
                      setBoardOpen(false);
                    }}
                  />
                </div>
              )}

              {showTopicSearch && (
                <div className="bg-white dark:bg-[#17151C] border border-[#6B2D5C]/25 rounded-2xl p-3.5 space-y-2.5">
                  <div className="flex items-center gap-2">
                    <Search className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5] shrink-0" />
                    <input
                      type="text"
                      value={topicQuery}
                      onChange={(e) => setTopicQuery(e.target.value)}
                      placeholder="Retrouver un sujet passé (ex : projet, musique, famille, stress)..."
                      className="flex-1 min-w-0 bg-transparent text-xs focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setShowTopicSearch(false);
                        setTopicQuery('');
                      }}
                      className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/5"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {topicQuery.trim().length > 0 && (
                    <div className="max-h-52 overflow-y-auto divide-y divide-black/6 dark:divide-white/8">
                      {filteredTopicMessages.length === 0 ? (
                        <p className="py-3 text-center text-xs text-[#6E6474] dark:text-[#9A91A1]">
                          Aucun passage trouvé pour « {topicQuery} ».
                        </p>
                      ) : (
                        filteredTopicMessages.map((match) => (
                          <div key={match.id} className="py-2 flex items-start justify-between gap-3">
                            <button
                              type="button"
                              onClick={() => {
                                msgRefs.current[match.id]?.scrollIntoView({
                                  behavior: 'smooth',
                                  block: 'center',
                                });
                              }}
                              className="min-w-0 flex-1 text-left hover:opacity-80"
                            >
                              <div className="flex items-center gap-2 text-[10px] text-[#6E6474] dark:text-[#9A91A1]">
                                <span className="font-semibold text-[#6B2D5C] dark:text-[#DFB5D5]">
                                  {match.role === 'user' ? activeCallName : 'LIA'}
                                </span>
                                <span>{formatRelativeDay(match.createdAt)}</span>
                              </div>
                              <p className="text-xs line-clamp-2 mt-0.5">{match.text}</p>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setInput(
                                  `On reprend ce dont on parlait (${formatRelativeDay(
                                    match.createdAt
                                  )}) : « ${match.text.slice(0, 100)} » — `
                                );
                                setShowTopicSearch(false);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] text-[11px] font-semibold shrink-0"
                            >
                              Reprendre
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}

              {!companionPrefs.consentAsked && (
                <div className="bg-white dark:bg-[#17151C] border border-[#6B2D5C]/25 rounded-2xl p-4 space-y-3">
                  <div className="flex items-start gap-3">
                    <div className="w-9 h-9 rounded-xl bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] flex items-center justify-center shrink-0">
                      <ShieldCheck className="w-5 h-5" />
                    </div>
                    <div className="space-y-1 min-w-0">
                      <h3 className="font-display text-sm font-bold">
                        Tu veux que je retienne ce que tu me confies ?
                      </h3>
                      <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] leading-relaxed">
                        Avec ton accord, je peux mémoriser ton prénom ou surnom, tes goûts, tes passions, tes objectifs et ce qui compte pour toi afin de reprendre nos discussions comme un vrai meilleur pote. Tu peux tout voir, modifier ou effacer à tout moment.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pl-12">
                    <button
                      type="button"
                      onClick={() =>
                        void updateCompanionPrefs({ consentAsked: true, memoryConsent: true })
                      }
                      className="min-h-[36px] px-3.5 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-semibold"
                    >
                      Oui, retiens ce qui compte
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void updateCompanionPrefs({ consentAsked: true, memoryConsent: false })
                      }
                      className="min-h-[36px] px-3.5 rounded-xl border border-black/10 dark:border-white/10 text-xs font-medium hover:bg-black/5 dark:hover:bg-white/5"
                    >
                      Non merci, rester sans mémoire auto
                    </button>
                  </div>
                </div>
              )}

              {messages.length === 0 && (
                <div className="bg-white dark:bg-[#17151C] border border-black/6 dark:border-white/8 rounded-2xl p-5 space-y-4">
                  <div className="space-y-1">
                    <h2 className="font-display text-base font-bold">
                      {greetingText}
                    </h2>
                    <p className="text-sm text-[#6E6474] dark:text-[#9A91A1]">
                      Salut {activeCallName} ! Écris-moi ou parle au micro comme à un vrai meilleur ami : confidences, coups de mou, projets, blagues, devoirs, schémas expliqués ou avis 100 % franc. Je ne fais pas semblant de savoir ce que tu ne m’as pas dit.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {[
                      {
                        mode: 'companion' as LiaMode,
                        prompt:
                          'J’ai besoin d’un avis honnête et sans filtre sur une décision que je dois prendre cette semaine.',
                      },
                      {
                        mode: 'explain' as LiaMode,
                        prompt:
                          'Explique-moi comment fonctionne le cœur humain avec un schéma clair.',
                      },
                      {
                        mode: 'companion' as LiaMode,
                        prompt:
                          'Journée un peu lourde aujourd’hui, j’ai juste envie de vider mon sac et de souffler un coup.',
                      },
                      {
                        mode: 'draft' as LiaMode,
                        prompt:
                          'Aide-moi à écrire un message naturel et sincère à quelqu’un qui compte pour moi.',
                      },
                    ].map((suggestion, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          setMode(suggestion.mode);
                          setInput(suggestion.prompt);
                        }}
                        className="p-3.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 text-left text-xs text-[#4C4352] dark:text-[#CBC3D1] hover:border-[#6B2D5C]/40 transition-colors"
                      >
                        {suggestion.prompt}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {messages.map((msg) => (
                <LiaMessageBubble
                  key={msg.id}
                  msg={msg}
                  isPlaying={playingMsgId === msg.id}
                  isLoadingAudio={loadingAudioMsgId === msg.id}
                  progressRatio={audioProgress[msg.id] || 0}
                  transcriptOpen={Boolean(expandedTranscripts[msg.id])}
                  onTogglePlayVoice={handleTogglePlayVoiceStable}
                  onToggleTranscript={handleToggleTranscriptStable}
                  onShareText={handleShareTextStable}
                  onOpenBoard={(b, auto) => void handleOpenBoardFromMessage(b, auto)}
                  onGenerateBoardForMessage={(m) => void handleGenerateBoardForMessage(m)}
                  registerRef={registerMsgRefStable}
                />
              ))}

              {loading && (
                <div className="flex items-start">
                  <div className="max-w-[95%] sm:max-w-[86%] lg:max-w-[82%] bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 rounded-2xl rounded-bl-sm px-4 sm:px-5 py-3.5 text-[15px] sm:text-base space-y-2">
                    {processingVoice ? (
                      <div className="flex items-center gap-2 text-sm text-[#6B2D5C] dark:text-[#DFB5D5]">
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>
                          LIA écoute votre message et prépare sa réponse vocale ({selectedVoice})...
                        </span>
                      </div>
                    ) : streamingReply ? (
                      <p className="whitespace-pre-wrap leading-[1.65]">{streamingReply}</p>
                    ) : (
                      <span className="text-sm text-[#6E6474] dark:text-[#9A91A1]">
                        LIA PRUNELLE rédige sa réponse...
                      </span>
                    )}
                  </div>
                </div>
              )}
              <div ref={bottomRef} />
            </div>
          </div>

          <footer className="bg-white dark:bg-[#141218] border-t border-black/6 dark:border-white/8 px-3 sm:px-6 py-3">
            <div className="max-w-5xl mx-auto space-y-2">
              {showReturnToOnlineBanner && isNetworkOnline && (
                <div className="text-xs bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-900/50 text-emerald-800 dark:text-emerald-200 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5">
                    <Wifi className="w-3.5 h-3.5" />
                    <span>Connexion rétablie — voulez-vous repasser sur LIA Online (Gemini) ?</span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setEngineMode('auto');
                        liaOfflineBridge.setStoredEngineMode(currentProfile.uid, 'auto');
                        usedOfflineDuringOutageRef.current = false;
                        setShowReturnToOnlineBanner(false);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold"
                    >
                      Revenir en ligne
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEngineMode('offline');
                        liaOfflineBridge.setStoredEngineMode(currentProfile.uid, 'offline');
                        setShowReturnToOnlineBanner(false);
                      }}
                      className="px-2.5 py-1 rounded-lg border border-emerald-400/50 text-[11px] font-medium"
                    >
                      Rester en Offline
                    </button>
                  </div>
                </div>
              )}

              {(engineMode === 'offline' || (engineMode === 'auto' && !isNetworkOnline)) &&
                offlineModelStates[activeOfflineModelId]?.status !== 'downloaded' &&
                offlineModelStates[activeOfflineModelId]?.status !== 'ready' && (
                  <div className="text-xs bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-900/50 text-amber-800 dark:text-amber-200 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      Mode Offline actif mais aucun modèle GGUF n’est encore téléchargé.
                    </span>
                    {onOpenLiaOfflineSettings && (
                      <button
                        type="button"
                        onClick={onOpenLiaOfflineSettings}
                        className="px-2.5 py-1 rounded-lg bg-[#6B2D5C] text-white text-[11px] font-semibold"
                      >
                        Télécharger dans Paramètres
                      </button>
                    )}
                  </div>
                )}

              {error && (
                <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                  <span>{error}</span>
                  {failedRetryText && (
                    <button
                      type="button"
                      onClick={() => {
                        setInput(failedRetryText);
                        setError(null);
                        setFailedRetryText(null);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-red-600 text-white text-[11px] font-semibold shrink-0 hover:bg-red-700"
                    >
                      Réessayer
                    </button>
                  )}
                </div>
              )}

              {(pendingImage || pendingDocument || pendingVideo) && (
                <div className="flex flex-wrap items-center gap-2">
                  {pendingImage && (
                    <div className="inline-flex items-center gap-2 p-2 rounded-xl bg-[#F5F3F6] dark:bg-[#1D1A23]">
                      <img
                        src={pendingImage.dataUrl}
                        alt="Image à analyser"
                        className="w-10 h-10 rounded-lg object-cover"
                      />
                      <span className="text-xs font-medium">Image prête</span>
                      <button
                        type="button"
                        onClick={() => setPendingImage(null)}
                        className="p-1 rounded-lg hover:bg-black/10"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                  {pendingDocument && (
                    <div className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-[#F5F3F6] dark:bg-[#1D1A23]">
                      <FileText className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                      <span className="text-xs font-medium max-w-[180px] truncate">
                        {pendingDocument.name}
                      </span>
                      <button
                        type="button"
                        onClick={() => setPendingDocument(null)}
                        className="p-1 rounded-lg hover:bg-black/10"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                  {pendingVideo && (
                    <div className="inline-flex items-center gap-2 p-2 rounded-xl bg-[#F5F3F6] dark:bg-[#1D1A23]">
                      {pendingVideo.frames[0] && (
                        <img
                          src={pendingVideo.frames[0]}
                          alt="Vidéo"
                          className="w-10 h-10 rounded-lg object-cover"
                        />
                      )}
                      <span className="text-xs font-medium max-w-[180px] truncate">
                        {pendingVideo.name} ({pendingVideo.frames.length} scènes)
                      </span>
                      <button
                        type="button"
                        onClick={() => setPendingVideo(null)}
                        className="p-1 rounded-lg hover:bg-black/10"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              )}

              {recordingVoice ? (
                <div className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-xl bg-[#EFE6ED] dark:bg-[#2A1D2B] border border-[#6B2D5C]/30">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-full bg-red-600 animate-pulse shrink-0" />
                    <span className="text-xs font-semibold text-[#6B2D5C] dark:text-[#F4D0EC]">
                      Enregistrement vocal · {formatVoiceSec(recordingSeconds)}
                    </span>
                    <span className="hidden sm:inline text-[11px] text-[#6E6474] dark:text-[#CBC3D1] truncate">
                      Parlez naturellement, LIA vous répondra de vive voix
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={cancelVoiceRecording}
                      className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-[#1D1A23] text-xs font-medium text-[#6E6474] hover:text-red-600"
                    >
                      Annuler
                    </button>
                    <button
                      type="button"
                      onClick={stopAndSendVoiceRecording}
                      className="min-h-[36px] px-3.5 rounded-lg bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-semibold flex items-center gap-1.5"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Envoyer</span>
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="flex items-center gap-1.5 sm:gap-2">
                  <label
                    className="min-h-[44px] min-w-[40px] px-2 rounded-xl border border-black/10 dark:border-white/10 flex items-center justify-center cursor-pointer hover:bg-black/5 dark:hover:bg-white/5 shrink-0"
                    title="Analyser une image"
                  >
                    <ImageIcon className="w-4 h-4 sm:w-5 sm:h-5" />
                    <input type="file" accept="image/*" onChange={handleImagePick} className="hidden" />
                  </label>
                  <label
                    className="min-h-[44px] min-w-[40px] px-2 rounded-xl border border-black/10 dark:border-white/10 flex items-center justify-center cursor-pointer hover:bg-black/5 dark:hover:bg-white/5 shrink-0"
                    title="Analyser un document (PDF, TXT, CSV, MD)"
                  >
                    <Paperclip className="w-4 h-4 sm:w-5 sm:h-5" />
                    <input
                      type="file"
                      accept=".pdf,.txt,.md,.csv,.json,application/pdf,text/*"
                      onChange={handleDocumentPick}
                      className="hidden"
                    />
                  </label>
                  <label
                    className="min-h-[44px] min-w-[40px] px-2 rounded-xl border border-black/10 dark:border-white/10 flex items-center justify-center cursor-pointer hover:bg-black/5 dark:hover:bg-white/5 shrink-0"
                    title="Analyser une vidéo"
                  >
                    <Film className="w-4 h-4 sm:w-5 sm:h-5" />
                    <input type="file" accept="video/*" onChange={handleVideoPick} className="hidden" />
                  </label>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={startVoiceRecording}
                    className="min-h-[44px] min-w-[42px] rounded-xl border border-black/10 dark:border-white/10 hover:bg-[#EFE6ED] dark:hover:bg-[#261E2B] text-[#6B2D5C] dark:text-[#DFB5D5] flex items-center justify-center shrink-0 disabled:opacity-50"
                    title="Envoyer un message vocal (LIA répondra avec sa voix)"
                    aria-label="Enregistrer un message vocal"
                  >
                    <Mic className="w-5 h-5" />
                  </button>
                  <input
                    type="text"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder={
                      mode === 'companion'
                        ? `Dis ce qui te passe par la tête à LIA, ${activeCallName}...`
                        : mode === 'translate'
                        ? 'Collez le texte à traduire et la langue cible...'
                        : mode === 'homework'
                        ? 'Posez votre exercice ou sujet de cours...'
                        : mode === 'draft'
                        ? 'Décrivez le message à rédiger...'
                        : mode === 'summarize'
                        ? 'Collez un texte ou joignez un document à résumer...'
                        : mode === 'explain'
                        ? 'Quel sujet souhaitez-vous comprendre ?'
                        : mode === 'analyze'
                        ? 'Posez une question sur votre image, document ou vidéo...'
                        : 'Écrivez à LIA (texte, doc, vidéo) ou parlez au micro...'
                    }
                    className="flex-1 min-w-0 min-h-[48px] px-4 py-3 rounded-xl bg-[#F5F3F6] dark:bg-[#1D1A23] text-base focus:outline-none focus:ring-2 focus:ring-[#6B2D5C]/35"
                  />
                  <button
                    type="submit"
                    disabled={loading}
                    className="min-h-[48px] min-w-[48px] px-4 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white flex items-center justify-center disabled:opacity-50 shrink-0"
                    aria-label="Envoyer à LIA PRUNELLE"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              )}
            </div>
          </footer>
        </>
      ) : (
        /* Studio Vidéo LIA (60-120s Multi-Scene Coherent Storyboard & WebM Export) */
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 items-start pb-10">
            <div className="lg:col-span-5 space-y-5">
              <form
                onSubmit={handleGenerateVideoStoryboard}
                className="bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 rounded-2xl p-5 space-y-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-display text-sm font-bold flex items-center gap-2">
                      <Video className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5]" />
                      <span>Créer une vidéo animée (1–2 min)</span>
                    </h2>
                  </div>
                  <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">
                    Synthèse storyboard multi-scènes cohérente (palier gratuit) avec rendu et téléchargement réel en vidéo WebM.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1.5">
                    Scénario ou idée de vidéo
                  </label>
                  <textarea
                    rows={3}
                    maxLength={800}
                    required
                    value={videoPrompt}
                    onChange={(e) => setVideoPrompt(e.target.value)}
                    placeholder="Ex : Un voyage poétique de Kinshasa jusqu'aux sommets enneigés des monts Virunga au lever du soleil, ambiance cinématographique..."
                    className="w-full p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs focus:outline-none focus:ring-2 focus:ring-[#6B2D5C]/35"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <span className="block text-xs font-medium mb-1.5">Format</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(['16:9', '9:16'] as const).map((ratio) => (
                        <button
                          key={ratio}
                          type="button"
                          onClick={() => setVideoRatio(ratio)}
                          className={`min-h-[36px] rounded-xl text-xs font-medium border ${
                            videoRatio === ratio
                              ? 'border-[#6B2D5C] bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5]'
                              : 'border-black/10 dark:border-white/10'
                          }`}
                        >
                          {ratio}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <span className="block text-xs font-medium mb-1.5">Durée totale</span>
                    <div className="grid grid-cols-3 gap-1">
                      {([60, 90, 120] as const).map((dur) => (
                        <button
                          key={dur}
                          type="button"
                          onClick={() => setVideoDuration(dur)}
                          className={`min-h-[36px] rounded-xl text-xs font-medium border ${
                            videoDuration === dur
                              ? 'border-[#6B2D5C] bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5]'
                              : 'border-black/10 dark:border-white/10'
                          }`}
                        >
                          {dur}s
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <label className="min-h-[38px] px-3 rounded-xl border border-black/10 dark:border-white/10 text-xs font-medium flex items-center gap-1.5 cursor-pointer hover:bg-black/5 dark:hover:bg-white/5">
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>
                      {refImage ? 'Image de référence prête' : 'Image de référence (optionnel)'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handlePickRefImage}
                      className="hidden"
                    />
                  </label>
                  {refImage && (
                    <button
                      type="button"
                      onClick={() => setRefImage(null)}
                      className="text-xs text-red-600 hover:underline"
                    >
                      Retirer
                    </button>
                  )}
                </div>

                {error && (
                  <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 rounded-xl px-3 py-2">
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={generatingVideo}
                  className="w-full min-h-[44px] rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {generatingVideo ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Clapperboard className="w-4 h-4" />
                  )}
                  <span>
                    {generatingVideo
                      ? 'Réalisation des séquences...'
                      : `Générer le film (${videoDuration}s)`}
                  </span>
                </button>
              </form>

              {/* Saved Video Storyboards History */}
              <div className="bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 rounded-2xl p-5 space-y-3">
                <h3 className="font-display text-sm font-bold">
                  Mes créations vidéo ({savedVideos.length})
                </h3>
                {savedVideos.length === 0 ? (
                  <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] py-3 text-center">
                    Vos films storyboard apparaîtront ici.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-64 overflow-y-auto">
                    {savedVideos.map((vid) => (
                      <div
                        key={vid.id}
                        className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 flex items-center justify-between gap-2"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            try {
                              setActiveStoryboard(
                                JSON.parse(vid.storyboardJson) as LiaVideoStoryboard
                              );
                            } catch {
                              setError('Impossible de charger ce film.');
                            }
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <p className="text-xs font-semibold truncate">{vid.title}</p>
                          <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">
                            {vid.aspectRatio} · {vid.durationSec}s ·{' '}
                            {formatRelativeDay(vid.createdAt)}
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            deleteDoc(doc(db, 'users', currentProfile.uid, 'liaVideos', vid.id))
                          }
                          className="w-8 h-8 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 text-red-600 flex items-center justify-center shrink-0"
                          aria-label="Supprimer le film"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Video Player + Export Stage */}
            <div className="lg:col-span-7">
              {!activeStoryboard ? (
                <div className="bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 rounded-2xl p-10 text-center space-y-3">
                  <Clapperboard className="w-10 h-10 mx-auto text-[#6B2D5C] dark:text-[#DFB5D5]" />
                  <h3 className="font-display text-base font-bold">
                    Studio Storyboard Animé LIA (WebM)
                  </h3>
                  <p className="text-xs sm:text-sm text-[#6E6474] dark:text-[#9A91A1] max-w-md mx-auto">
                    Décrivez une histoire ou une présentation : LIA compose de 8 à 10 scènes animées cohérentes de 60 à 120 secondes, prévisualisables et exportables en fichier WebM.
                  </p>
                </div>
              ) : (
                <div className="bg-white dark:bg-[#17151C] border border-black/8 dark:border-white/10 rounded-2xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="font-display text-base font-bold">
                        {activeStoryboard.title}
                      </h3>
                      <p className="text-xs text-[#6E6474] dark:text-[#9A91A1]">
                        {activeStoryboard.scenes.length} scènes · {totalPreviewSec}s ·{' '}
                        {activeStoryboard.styleSummary}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={exportingWebm}
                      onClick={handleExportWebm}
                      className="min-h-[38px] px-4 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                    >
                      {exportingWebm ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {exportingWebm ? `Export ${exportPct}%...` : 'Exporter en WebM'}
                      </span>
                    </button>
                  </div>

                  <div className="bg-black rounded-2xl overflow-hidden flex items-center justify-center">
                    <canvas
                      ref={previewCanvasRef}
                      className={
                        activeStoryboard.aspectRatio === '9:16'
                          ? 'max-h-[460px] w-auto'
                          : 'w-full h-auto'
                      }
                    />
                  </div>

                  {/* Playback scrubber */}
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setIsPlayingPreview((v) => !v)}
                      className="w-9 h-9 rounded-xl bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] flex items-center justify-center shrink-0"
                    >
                      {isPlayingPreview ? (
                        <Pause className="w-4 h-4" />
                      ) : (
                        <Play className="w-4 h-4" />
                      )}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={Math.max(1, totalPreviewSec)}
                      step={0.5}
                      value={previewTimeSec}
                      onChange={(e) => {
                        setIsPlayingPreview(false);
                        setPreviewTimeSec(Number(e.target.value));
                      }}
                      className="flex-1 accent-[#6B2D5C]"
                    />
                    <span className="text-xs font-mono-tabular text-[#6E6474] dark:text-[#9A91A1]">
                      {Math.floor(previewTimeSec)}s / {totalPreviewSec}s
                    </span>
                  </div>

                  {/* Scenes strip */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 max-h-48 overflow-y-auto pt-1">
                    {activeStoryboard.scenes.map((sc, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          const offset = activeStoryboard.scenes
                            .slice(0, idx)
                            .reduce((s, x) => s + (x.durationSec || 8), 0);
                          setPreviewTimeSec(offset + 0.1);
                          setIsPlayingPreview(true);
                        }}
                        className="p-2.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 text-left hover:border-[#6B2D5C]/50 space-y-1"
                      >
                        <div className="flex items-center justify-between text-[10px] font-mono-tabular text-[#6B2D5C] dark:text-[#DFB5D5] font-semibold">
                          <span>Scène {sc.sceneNumber}</span>
                          <span>{sc.durationSec}s</span>
                        </div>
                        <p className="text-[11px] font-semibold truncate">{sc.title}</p>
                        <p className="text-[10px] text-[#6E6474] dark:text-[#9A91A1] line-clamp-2">
                          {sc.narration}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Companion Memory & Personality Drawer Modal */}
      {showMemoryDrawer && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 rounded-2xl p-5 space-y-4 max-h-[88vh] flex flex-col">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Brain className="w-5 h-5 text-[#6B2D5C] dark:text-[#DFB5D5] shrink-0" />
                <div>
                  <h3 className="font-display text-base font-bold">
                    Mémoire & Personnalité de LIA
                  </h3>
                  <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">
                    Tu contrôles tout : consentement, souvenirs, style d’humour et franchise.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowMemoryDrawer(false)}
                className="w-8 h-8 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Sub-tabs inside Drawer */}
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#F2EEF3] dark:bg-[#191620]">
              <button
                type="button"
                onClick={() => setDrawerTab('memories')}
                className={`min-h-[34px] rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 ${
                  drawerTab === 'memories'
                    ? 'bg-white dark:bg-[#26212E] text-[#171419] dark:text-white shadow-xs'
                    : 'text-[#6E6474] dark:text-[#9A91A1]'
                }`}
              >
                <Brain className="w-3.5 h-3.5" />
                <span>Souvenirs ({memories.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setDrawerTab('personality')}
                className={`min-h-[34px] rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 ${
                  drawerTab === 'personality'
                    ? 'bg-white dark:bg-[#26212E] text-[#171419] dark:text-white shadow-xs'
                    : 'text-[#6E6474] dark:text-[#9A91A1]'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Style & Consentement</span>
              </button>
            </div>

            {drawerTab === 'personality' ? (
              <div className="flex-1 overflow-y-auto space-y-4 pr-0.5">
                {/* Memory Consent Toggle */}
                <div className="p-3.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 flex items-center justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-xs font-semibold">Mémorisation automatique (avec ton accord)</p>
                    <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">
                      Retenir automatiquement tes goûts, objectifs, habitudes et événements à l’écrit et à l’oral.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={companionPrefs.memoryConsent}
                    onClick={() =>
                      void updateCompanionPrefs({
                        consentAsked: true,
                        memoryConsent: !companionPrefs.memoryConsent,
                      })
                    }
                    className={`w-11 h-6 rounded-full transition-colors p-0.5 shrink-0 ${
                      companionPrefs.memoryConsent
                        ? 'bg-[#6B2D5C]'
                        : 'bg-black/20 dark:bg-white/20'
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                        companionPrefs.memoryConsent ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {/* Preferred Nickname */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold">
                    Prénom ou surnom que LIA doit utiliser
                  </label>
                  <input
                    type="text"
                    maxLength={40}
                    value={companionPrefs.preferredNickname}
                    onChange={(e) =>
                      setCompanionPrefs((prev) => ({ ...prev, preferredNickname: e.target.value }))
                    }
                    onBlur={(e) =>
                      void updateCompanionPrefs({ preferredNickname: e.target.value.trim() })
                    }
                    placeholder={`Par défaut : ${currentProfile.displayName.split(/\s+/)[0]}`}
                    className="w-full min-h-[38px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
                  />
                </div>

                {/* Tone Style */}
                <div className="space-y-1.5">
                  <span className="block text-xs font-semibold">Style de discussion de LIA</span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {TONE_OPTIONS.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => void updateCompanionPrefs({ toneStyle: t.id })}
                        className={`p-2.5 rounded-xl border text-left transition-colors ${
                          companionPrefs.toneStyle === t.id
                            ? 'border-[#6B2D5C] bg-[#EFE6ED] dark:bg-[#2B1E2A]'
                            : 'border-black/8 dark:border-white/10 bg-[#FAF9FA] dark:bg-[#100E14]'
                        }`}
                      >
                        <p className="text-xs font-semibold">{t.label}</p>
                        <p className="text-[10px] text-[#6E6474] dark:text-[#9A91A1]">{t.desc}</p>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Teasing & Banter Toggle + Level Selector */}
                <div className="p-3.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="space-y-0.5 min-w-0">
                      <p className="text-xs font-semibold">Blagues, taquineries & langage familier</p>
                      <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">
                        Autoriser les petites piques affectueuses et l’humour complice (jamais blessant, désactivé si tu es triste).
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={companionPrefs.allowPlayfulTeasing}
                      onClick={() =>
                        void updateCompanionPrefs({
                          allowPlayfulTeasing: !companionPrefs.allowPlayfulTeasing,
                        })
                      }
                      className={`w-11 h-6 rounded-full transition-colors p-0.5 shrink-0 ${
                        companionPrefs.allowPlayfulTeasing
                          ? 'bg-[#6B2D5C]'
                          : 'bg-black/20 dark:bg-white/20'
                      }`}
                    >
                      <span
                        className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                          companionPrefs.allowPlayfulTeasing ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>

                  {companionPrefs.allowPlayfulTeasing && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 pt-2 border-t border-black/6 dark:border-white/8">
                      {BANTER_LEVEL_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => void updateCompanionPrefs({ banterLevel: opt.id })}
                          className={`p-2 rounded-lg border text-left transition-colors ${
                            (companionPrefs.banterLevel || 'taquin') === opt.id
                              ? 'border-[#6B2D5C] bg-[#EFE6ED] dark:bg-[#2B1E2A]'
                              : 'border-black/8 dark:border-white/10 bg-white dark:bg-[#17151C]'
                          }`}
                        >
                          <p className="text-[11px] font-semibold">{opt.label}</p>
                          <p className="text-[10px] text-[#6E6474] dark:text-[#9A91A1] leading-tight mt-0.5">
                            {opt.desc}
                          </p>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Honest Advice Toggle */}
                <div className="p-3.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 flex items-center justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-xs font-semibold">Avis honnête même si ça pique un peu</p>
                    <p className="text-[11px] text-[#6E6474] dark:text-[#9A91A1]">
                      LIA te dira franchement quand elle pense que tu te trompes, avec respect.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={companionPrefs.honestAdvice}
                    onClick={() =>
                      void updateCompanionPrefs({ honestAdvice: !companionPrefs.honestAdvice })
                    }
                    className={`w-11 h-6 rounded-full transition-colors p-0.5 shrink-0 ${
                      companionPrefs.honestAdvice
                        ? 'bg-[#6B2D5C]'
                        : 'bg-black/20 dark:bg-white/20'
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                        companionPrefs.honestAdvice ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 text-[11px]">
                  <span className="text-[#6E6474] dark:text-[#9A91A1]">
                    Mémoire auto :{' '}
                    <strong className="text-[#171419] dark:text-white">
                      {companionPrefs.memoryConsent ? 'Activée' : 'Désactivée'}
                    </strong>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void updateCompanionPrefs({
                        consentAsked: true,
                        memoryConsent: !companionPrefs.memoryConsent,
                      })
                    }
                    className="font-semibold text-[#6B2D5C] dark:text-[#DFB5D5] hover:underline"
                  >
                    {companionPrefs.memoryConsent ? 'Mettre en pause' : 'Activer'}
                  </button>
                </div>

                <form onSubmit={handleAddManualMemory} className="flex items-center gap-2">
                  <select
                    value={manualMemCategory}
                    onChange={(e) => setManualMemCategory(e.target.value)}
                    className="min-h-[38px] px-2.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
                  >
                    {MEMORY_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    maxLength={260}
                    value={manualMemFact}
                    onChange={(e) => setManualMemFact(e.target.value)}
                    placeholder="Ajouter un repère (ex : J'adore le foot, objectif bac...)"
                    className="flex-1 min-w-0 min-h-[38px] px-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-xs"
                  />
                  <button
                    type="submit"
                    className="min-h-[38px] px-3 rounded-xl bg-[#6B2D5C] text-white text-xs font-medium flex items-center gap-1 shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Ajouter</span>
                  </button>
                </form>

                {memories.length > 0 && (
                  <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F2EEF3] dark:bg-[#191620] overflow-x-auto">
                    {(
                      [
                        { id: 'all', label: 'Tout' },
                        { id: 'preference', label: 'Préférences' },
                        { id: 'fact', label: 'Faits marquants' },
                        { id: 'habit', label: 'Habitudes' },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setMemoryTypeFilter(tab.id)}
                        className={`flex-1 min-h-[28px] px-2 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-colors ${
                          memoryTypeFilter === tab.id
                            ? 'bg-white dark:bg-[#26212E] text-[#171419] dark:text-white shadow-xs'
                            : 'text-[#6E6474] dark:text-[#9A91A1]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                )}

                {memories.length > 4 && (
                  <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/8 dark:border-white/10">
                    <Search className="w-3.5 h-3.5 text-[#6E6474] shrink-0" />
                    <input
                      type="text"
                      value={memorySearchFilter}
                      onChange={(e) => setMemorySearchFilter(e.target.value)}
                      placeholder="Filtrer mes souvenirs..."
                      className="flex-1 bg-transparent text-xs focus:outline-none"
                    />
                    {memorySearchFilter && (
                      <button
                        type="button"
                        onClick={() => setMemorySearchFilter('')}
                        className="text-[#6E6474]"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}

                <div className="flex-1 overflow-y-auto space-y-2">
                  {filteredMemories.length === 0 ? (
                    <p className="py-8 text-center text-xs text-[#6E6474] dark:text-[#9A91A1]">
                      {memories.length === 0
                        ? 'Aucun souvenir enregistré pour le moment. Active la mémoire ou ajoute un repère ci-dessus.'
                        : 'Aucun souvenir ne correspond à ce filtre.'}
                    </p>
                  ) : (
                    filteredMemories.map((mem) => {
                      const isEditing = editingMemId === mem.id;
                      const mType = inferMemoryType(mem.category, mem.memoryType);
                      return (
                        <div
                          key={mem.id}
                          className="p-3 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/6 dark:border-white/8 space-y-2"
                        >
                          {isEditing ? (
                            <div className="space-y-2">
                              <div className="flex items-center gap-2">
                                <select
                                  value={editingMemCategory}
                                  onChange={(e) => setEditingMemCategory(e.target.value)}
                                  className="min-h-[32px] px-2 rounded-lg bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 text-xs"
                                >
                                  {MEMORY_CATEGORIES.map((cat) => (
                                    <option key={cat} value={cat}>
                                      {cat}
                                    </option>
                                  ))}
                                </select>
                                <div className="flex-1" />
                                <button
                                  type="button"
                                  onClick={() => void handleSaveEditedMemory(mem.id)}
                                  className="px-2.5 py-1 rounded-lg bg-[#6B2D5C] text-white text-[11px] font-semibold flex items-center gap-1"
                                >
                                  <Check className="w-3 h-3" />
                                  <span>Enregistrer</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingMemId(null);
                                    setEditingMemFact('');
                                  }}
                                  className="px-2 py-1 rounded-lg border border-black/10 dark:border-white/10 text-[11px]"
                                >
                                  Annuler
                                </button>
                              </div>
                              <input
                                type="text"
                                maxLength={270}
                                value={editingMemFact}
                                onChange={(e) => setEditingMemFact(e.target.value)}
                                className="w-full min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 text-xs"
                              />
                            </div>
                          ) : (
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0 space-y-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="inline-block px-2 py-0.5 rounded bg-[#EFE6ED] dark:bg-[#2B1E2A] text-[#6B2D5C] dark:text-[#DFB5D5] text-[10px] font-semibold">
                                    {mem.category}
                                  </span>
                                  {MEMORY_TYPE_LABELS[mType] &&
                                    MEMORY_TYPE_LABELS[mType].toLowerCase() !==
                                      mem.category.toLowerCase() && (
                                      <span className="text-[10px] text-[#6E6474] dark:text-[#9A91A1]">
                                        · {MEMORY_TYPE_LABELS[mType]}
                                      </span>
                                    )}
                                </div>
                                <p className="text-xs leading-relaxed">{mem.fact}</p>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingMemId(mem.id);
                                    setEditingMemCategory(mem.category || 'Préférence');
                                    setEditingMemFact(mem.fact);
                                  }}
                                  className="w-7 h-7 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-[#6E6474] dark:text-[#CBC3D1] flex items-center justify-center"
                                  aria-label="Modifier ce souvenir"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void deleteUserMemory(currentProfile.uid, mem.id)
                                  }
                                  className="w-7 h-7 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 text-red-600 flex items-center justify-center"
                                  aria-label="Oublier ce souvenir"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>

                {memories.length > 0 && (
                  <div className="pt-2 border-t border-black/6 dark:border-white/8 flex items-center justify-between gap-2">
                    {confirmClearAllMemories ? (
                      <div className="w-full flex items-center justify-between gap-2 text-xs">
                        <span className="text-red-600 dark:text-red-400 font-medium">
                          Effacer les {memories.length} souvenirs ?
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmClearAllMemories(false)}
                            className="px-2.5 py-1 rounded-lg border border-black/10 dark:border-white/10"
                          >
                            Annuler
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleClearAllMemories()}
                            className="px-2.5 py-1 rounded-lg bg-red-600 text-white font-semibold"
                          >
                            Confirmer
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmClearAllMemories(true)}
                        className="text-xs text-red-600 hover:underline flex items-center gap-1 ml-auto"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Tout effacer</span>
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Full-Screen Voice-Reactive 3D Particle Focus Mode with Smooth Transition */}
      {focusMode && (
        <div
          ref={focusContainerRef}
          className={`fixed inset-0 z-50 bg-[#06050A] text-white flex flex-col overflow-hidden transition-all duration-300 ease-out ${
            focusEntered ? 'opacity-100 scale-100' : 'opacity-0 scale-[0.97]'
          }`}
        >
          <div className="absolute inset-0">
            {focusVisualMode === 'robot' ? (
              <PrunelleRobotAvatar3D
                persona={activePersona}
                phase={focusPhase}
                expression={avatarExpression}
                voiceRef={voiceRef}
                compact={false}
                happyUntilMs={happyUntilMs}
                lowRamMode={Boolean(companionPrefs.lowRamMode)}
                isExplaining={isExplainingMode}
                onCharacterStateChange={setCharacterState}
              />
            ) : (
              <LiaFocusParticles3D phase={focusPhase} voiceRef={voiceRef} />
            )}
          </div>

          {/* Top Focus HUD (solid translucent panels, zero backdrop-blur over WebGL) */}
          <div className="relative z-10 px-4 sm:px-6 pt-4 pb-2 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-full bg-[#6B2D5C] flex items-center justify-center border border-white/20">
                <Bot className="w-4 h-4 text-[#F4D0EC]" />
              </div>
              <div>
                <p className="font-display text-sm font-bold tracking-tight">
                  {LIA_PERSONAS[activePersona].title} · En direct
                </p>
                <p className="text-[11px] text-white/70">
                  {focusPhase === 'generating'
                    ? 'Réflexion & préparation vocale...'
                    : focusPhase === 'speaking'
                    ? 'Synthèse vocale active'
                    : focusPhase === 'listening'
                    ? 'Écoute vocale active · Parlez maintenant'
                    : 'Prêt · Robot 3D & voix interactive'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap justify-end">
              <button
                type="button"
                onClick={handleOpenLiveCall}
                className="min-h-[38px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <PhoneCall className="w-3.5 h-3.5" />
                <span>Appel direct</span>
              </button>
              <div className="flex items-center gap-1 p-1 rounded-xl bg-[#15121D]/90 border border-white/15">
                <button
                  type="button"
                  onClick={() => setFocusVisualMode('robot')}
                  className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold ${
                    focusVisualMode === 'robot'
                      ? 'bg-[#6B2D5C] text-white'
                      : 'text-white/70 hover:text-white'
                  }`}
                >
                  Robot 3D
                </button>
                <button
                  type="button"
                  onClick={() => setFocusVisualMode('particles')}
                  className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold ${
                    focusVisualMode === 'particles'
                      ? 'bg-[#6B2D5C] text-white'
                      : 'text-white/70 hover:text-white'
                  }`}
                >
                  Particules
                </button>
              </div>
              <div className="hidden md:flex items-center gap-1.5 min-h-[40px] px-2.5 rounded-xl bg-[#15121D]/90 border border-white/15">
                <Volume2 className="w-3.5 h-3.5 text-[#DFB5D5]" />
                <select
                  value={selectedVoice}
                  onChange={(e) => {
                    const nextV = e.target.value as LiaVoiceName;
                    handleSelectVoice(nextV);
                    void updateCompanionPrefs({ voiceName: nextV });
                  }}
                  aria-label="Voix IA en Focus"
                  className="bg-transparent text-xs font-medium text-white focus:outline-none cursor-pointer"
                >
                  {LIA_VOICES.map((v) => (
                    <option key={v.id} value={v.id} className="bg-[#15121D] text-white">
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={() => {
                  const el = focusContainerRef.current;
                  if (!el) return;
                  if (!document.fullscreenElement && el.requestFullscreen) {
                    el.requestFullscreen().catch(() => {});
                  } else if (document.fullscreenElement && document.exitFullscreen) {
                    document.exitFullscreen().catch(() => {});
                  }
                }}
                className="hidden sm:flex min-h-[40px] px-3 rounded-xl bg-[#15121D]/90 border border-white/15 text-xs font-medium items-center gap-1.5 hover:bg-[#221D2E]"
                title="Plein écran natif"
              >
                <Maximize2 className="w-3.5 h-3.5 text-[#DFB5D5]" />
                <span>Plein écran</span>
              </button>
              <div className="flex items-center gap-2 min-h-[40px] px-3 rounded-xl bg-[#15121D]/90 border border-white/15">
                <button
                  type="button"
                  onClick={handleToggleVoiceOutput}
                  className="text-xs font-medium flex items-center gap-1.5 hover:opacity-90"
                  title={voiceOutputEnabled ? 'Désactiver la voix de LIA' : 'Activer la voix de LIA'}
                >
                  {voiceOutputEnabled && voiceVolume > 0 ? (
                    <Volume2 className="w-4 h-4 text-[#DFB5D5]" />
                  ) : (
                    <VolumeX className="w-4 h-4 text-white/60" />
                  )}
                  <span className="hidden sm:inline">
                    {voiceOutputEnabled && voiceVolume > 0 ? 'Voix' : 'Silencieux'}
                  </span>
                </button>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={voiceOutputEnabled ? voiceVolume : 0}
                  onChange={(e) => handleChangeVoiceVolume(Number(e.target.value))}
                  aria-label="Volume vocal de LIA en mode Focus"
                  className="w-16 sm:w-20 accent-[#DFB5D5] cursor-pointer"
                />
                <span className="text-[10px] font-mono text-white/75 w-8 text-right">
                  {voiceOutputEnabled ? `${Math.round(voiceVolume * 100)}%` : '0%'}
                </span>
              </div>
              <button
                type="button"
                onClick={closeFocusMode}
                className="min-h-[40px] px-3.5 rounded-xl bg-[#15121D]/90 border border-white/15 text-xs font-medium flex items-center gap-1.5 hover:bg-[#221D2E]"
              >
                <Minimize2 className="w-4 h-4" />
                <span>Quitter Focus</span>
              </button>
            </div>
          </div>

          {/* Center spacer & live streamed response card */}
          <div className="relative z-10 flex-1 flex flex-col justify-end items-center px-4 pb-4 pointer-events-none">
            <div className="w-full max-w-2xl space-y-3 pointer-events-auto">
              {(recordingVoice || listening) && (
                <div className="px-4 py-2.5 rounded-2xl bg-[#171221]/90 border border-[#DFB5D5]/30 text-xs text-[#F4D0EC] flex items-center justify-between gap-2">
                  <span>
                    {liveTranscript
                      ? `« ${liveTranscript} »`
                      : `Écoute vocale active · ${formatVoiceSec(recordingSeconds)} — Appuyez sur le micro pour envoyer`}
                  </span>
                  <button
                    type="button"
                    onClick={cancelVoiceRecording}
                    className="text-[11px] text-white/70 hover:text-red-300 underline shrink-0"
                  >
                    Annuler
                  </button>
                </div>
              )}

              {loading && (
                <div className="max-h-56 overflow-y-auto px-5 py-4 rounded-2xl bg-[#14101C]/92 border border-[#DFB5D5]/30 space-y-2">
                  <div className="flex items-center gap-2 text-xs text-[#F4D0EC]">
                    <Sparkles className="w-4 h-4 animate-pulse" />
                    <span>
                      {processingVoice
                        ? `LIA écoute et prépare sa réponse vocale (${selectedVoice})...`
                        : 'LIA PRUNELLE génère votre réponse en direct...'}
                    </span>
                  </div>
                  {streamingReply && (
                    <p className="text-sm leading-relaxed whitespace-pre-wrap text-white/95">
                      {streamingReply}
                    </p>
                  )}
                </div>
              )}

              {!loading && latestAssistantMsg && (
                <div className="max-h-52 overflow-y-auto px-5 py-4 rounded-2xl bg-[#120F1A]/90 border border-white/12 space-y-2.5">
                  <div className="flex items-center justify-between text-[11px] text-white/60 gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-[#DFB5D5]">
                        {latestAssistantMsg.messageType === 'voice'
                          ? `Réponse vocale · ${latestAssistantMsg.voiceName || selectedVoice}`
                          : 'Réponse de LIA PRUNELLE'}
                      </span>
                      {latestAssistantMsg.messageType === 'voice' && (
                        <button
                          type="button"
                          onClick={() => handleTogglePlayVoiceMessage(latestAssistantMsg)}
                          className="px-2 py-0.5 rounded-lg bg-[#6B2D5C] text-white flex items-center gap-1"
                        >
                          {playingMsgId === latestAssistantMsg.id ? (
                            <Pause className="w-3 h-3" />
                          ) : (
                            <Play className="w-3 h-3" />
                          )}
                          <span>
                            {playingMsgId === latestAssistantMsg.id ? 'Pause' : 'Réécouter'}
                          </span>
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setShareText(latestAssistantMsg.text)}
                      className="text-[#DFB5D5] hover:underline flex items-center gap-1"
                    >
                      <Share2 className="w-3 h-3" />
                      <span>Partager</span>
                    </button>
                  </div>
                  <p className="text-sm leading-relaxed whitespace-pre-wrap text-white/95">
                    {latestAssistantMsg.text}
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Bottom Ergonomic Focus Controls */}
          <div className="relative z-10 px-4 sm:px-6 pb-6 pt-2">
            <div className="max-w-2xl mx-auto space-y-2.5">
              {error && (
                <p className="text-xs text-red-300 bg-red-950/90 border border-red-800 rounded-xl px-3 py-2">
                  {error}
                </p>
              )}

              <div className="flex items-center justify-center gap-1.5 overflow-x-auto pb-1">
                {modeCards.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMode(m.id)}
                    className={`min-h-[36px] px-3 py-1 rounded-xl text-xs font-medium flex items-center gap-1.5 whitespace-nowrap border transition-colors ${
                      mode === m.id
                        ? 'bg-[#6B2D5C] border-[#DFB5D5]/50 text-white'
                        : 'bg-[#15121D]/90 border-white/12 text-white/75'
                    }`}
                  >
                    {m.icon}
                    <span>{m.label}</span>
                  </button>
                ))}
              </div>

              <form onSubmit={handleSubmit} className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={loading}
                  onClick={toggleVoiceCapture}
                  className={`min-h-[48px] min-w-[48px] rounded-2xl flex items-center justify-center shrink-0 transition-colors disabled:opacity-50 ${
                    recordingVoice || listening
                      ? 'bg-red-600 text-white animate-pulse'
                      : 'bg-[#191524] border border-white/15 text-[#DFB5D5] hover:bg-[#241E33]'
                  }`}
                  aria-label={recordingVoice ? 'Envoyer le message vocal' : 'Parler à LIA'}
                  title={recordingVoice ? 'Arrêter et envoyer à LIA' : 'Parler à LIA (réponse vocale naturelle)'}
                >
                  {recordingVoice ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                </button>

                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Parlez au micro ou écrivez en mode Focus..."
                  className="flex-1 min-w-0 min-h-[48px] px-4 rounded-2xl bg-[#15121D]/95 border border-white/15 text-sm text-white placeholder:text-white/50 focus:outline-none focus:ring-2 focus:ring-[#DFB5D5]/40"
                />

                <button
                  type="submit"
                  disabled={loading}
                  className="min-h-[48px] min-w-[48px] px-4 rounded-2xl bg-[#6B2D5C] hover:bg-[#7D356B] text-white flex items-center justify-center disabled:opacity-50 shrink-0"
                  aria-label="Envoyer"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {shareText && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#17151C] border border-black/10 dark:border-white/10 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold">Envoyer dans une discussion</h3>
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
                      await onSendDraftToConversation(conv.id, shareText);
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
                    <Send className="w-3.5 h-3.5 text-[#6B2D5C]" />
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
      <LiaPersonaSelectorModal
        open={showPersonaSelector}
        initialPersona={activePersona}
        initialVoice={selectedVoice}
        lowRamMode={Boolean(companionPrefs.lowRamMode)}
        canClose={Boolean(companionPrefs.personaChosen)}
        userName={activeCallName}
        onConfirm={handleConfirmPersonaModal}
        onClose={() => setShowPersonaSelector(false)}
      />

      <LiaLiveCallOverlay
        open={liveCallOpen}
        userName={activeCallName}
        persona={activePersona}
        voiceName={selectedVoice}
        lowRamMode={Boolean(companionPrefs.lowRamMode)}
        companionPrefs={companionPrefs}
        memories={liveCallMemoryData.memories}
        memoryContext={liveCallMemoryData.memoryContext}
        recentHistory={liveCallMemoryData.recentHistory}
        recalledHistory={liveCallMemoryData.recalledHistory}
        onSwitchPersona={(nextPersona, nextVoice) => {
          handleSelectVoice(nextVoice);
          void updateCompanionPrefs({
            avatarGender: nextPersona,
            voiceName: nextVoice,
            personaChosen: true,
          });
        }}
        onToggleLowRam={() =>
          void updateCompanionPrefs({ lowRamMode: !companionPrefs.lowRamMode })
        }
        onPersistTurn={handlePersistLiveTurn}
        initialOutputVolume={voiceVolume}
        onOutputVolumeChange={handleChangeVoiceVolume}
        onClose={() => setLiveCallOpen(false)}
      />
    </div>
  );
}
