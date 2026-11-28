import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Cpu,
  LayoutGrid,
  MessageSquare,
  Mic,
  MicOff,
  PhoneOff,
  RefreshCw,
  Speaker,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import type {
  LiaAvatarPersona,
  LiaBoardComplexity,
  LiaBoardHotspot,
  LiaBoardPayload,
  LiaCompanionPrefs,
  LiaExpression,
  LiaVoiceName,
} from '../../types/prunelle';
import {
  LIA_PERSONAS,
  LIA_VOICES,
  detectConversationExpression,
  getDefaultVoiceForPersona,
} from '../../lib/liaPersonas';
import {
  buildBoardCacheKey,
  detectVisualBoardIntent,
  getCachedLiaBoard,
  setCachedLiaBoard,
} from '../../lib/liaBoardCache';
import { authFetch, getFirebaseAuthToken, resolveWsUrl } from '../../lib/apiClient';
import { LiveVoiceAudioEngine } from '../../lib/liveVoiceAudio';
import type { LiaFocusPhase, VoiceTelemetryRef } from './LiaFocusParticles3D';
import { LiaSmartBoard } from './LiaSmartBoard';
import { PrunelleRobotAvatar3D } from './PrunelleRobotAvatar3D';

type LiveCallStatus =
  | 'connecting'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'reconnecting'
  | 'offline'
  | 'error';

export interface LiveCallTurn {
  role: 'user' | 'assistant';
  text: string;
}

interface LiaLiveCallOverlayProps {
  open: boolean;
  userName: string;
  persona: LiaAvatarPersona;
  voiceName: LiaVoiceName;
  lowRamMode: boolean;
  companionPrefs: Omit<LiaCompanionPrefs, 'ownerId' | 'updatedAt'>;
  memories: string[];
  memoryContext: string;
  recentHistory: Array<{ role: 'user' | 'assistant'; text: string }>;
  recalledHistory: Array<{ role: 'user' | 'assistant'; text: string; createdAtLabel?: string }>;
  onSwitchPersona: (nextPersona: LiaAvatarPersona, nextVoice: LiaVoiceName) => void;
  onToggleLowRam: () => void;
  onPersistTurn: (userText: string, assistantText: string, voiceUsed: LiaVoiceName) => void;
  initialOutputVolume?: number;
  onOutputVolumeChange?: (volume: number) => void;
  onClose: () => void;
}

export function LiaLiveCallOverlay({
  open,
  userName,
  persona,
  voiceName,
  lowRamMode,
  companionPrefs,
  memories,
  memoryContext,
  recentHistory,
  recalledHistory,
  onSwitchPersona,
  onToggleLowRam,
  onPersistTurn,
  initialOutputVolume = 1.35,
  onOutputVolumeChange,
  onClose,
}: LiaLiveCallOverlayProps) {
  const [status, setStatus] = useState<LiveCallStatus>('connecting');
  const [muted, setMuted] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [outputVolume, setOutputVolume] = useState(initialOutputVolume);
  const [audioPlaybackState, setAudioPlaybackState] = useState<AudioContextState | 'unavailable'>(
    'running'
  );
  const [outputRms, setOutputRms] = useState(0);
  const [speakerModeActive, setSpeakerModeActive] = useState(false);
  const [outputDevices, setOutputDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedOutputDeviceId, setSelectedOutputDeviceId] = useState('');
  const [showCaptions, setShowCaptions] = useState(true);
  const [userCaption, setUserCaption] = useState('');
  const [liaCaption, setLiaCaption] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [durationSec, setDurationSec] = useState(0);
  const [expression, setExpression] = useState<LiaExpression>('neutral');
  const [retryNonce, setRetryNonce] = useState(0);

  // Live Smart Whiteboard state
  const [liveBoard, setLiveBoard] = useState<LiaBoardPayload | null>(null);
  const [liveBoardOpen, setLiveBoardOpen] = useState(false);
  const [liveBoardLoading, setLiveBoardLoading] = useState(false);
  const [liveBoardRefining, setLiveBoardRefining] = useState(false);
  const [liveStepIndex, setLiveStepIndex] = useState(0);
  const [liveSelectedHotspotId, setLiveSelectedHotspotId] = useState<string | null>(null);

  const voiceRef = useRef<VoiceTelemetryRef>({ level: 0, bass: 0, mid: 0, high: 0 });
  const isSpeakingRef = useRef(false);
  const wsRef = useRef<WebSocket | null>(null);
  const engineRef = useRef<LiveVoiceAudioEngine | null>(null);
  const closedByUserRef = useRef(false);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const pingTimerRef = useRef<number | null>(null);
  const userTurnBufferRef = useRef('');
  const liaTurnBufferRef = useRef('');
  const readyRef = useRef(false);
  const activeVoiceRef = useRef<LiaVoiceName>(voiceName);
  const activePersonaRef = useRef<LiaAvatarPersona>(persona);
  const liveBoardRef = useRef<LiaBoardPayload | null>(null);
  const onPersistTurnRef = useRef(onPersistTurn);
  onPersistTurnRef.current = onPersistTurn;
  liveBoardRef.current = liveBoard;

  activeVoiceRef.current = voiceName;
  activePersonaRef.current = persona;

  const syncBoardToLiveSession = (board: LiaBoardPayload) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const stepSummary = board.steps
      .map((s, i) => `Étape ${i + 1}: ${s.title} (${s.spokenText})`)
      .join(' | ');
    const hotspotSummary = board.hotspots.map((h) => `${h.label}: ${h.shortRole}`).join(', ');
    ws.send(
      JSON.stringify({
        type: 'board_context',
        boardSummary: `Schéma "${board.title}" (${board.complexity}). Repères: ${hotspotSummary}. ${stepSummary}`,
      })
    );
  };

  const openOrFetchLiveBoard = async (topic: string, complexity: LiaBoardComplexity = 'standard') => {
    const cleanTopic = topic.trim();
    if (!cleanTopic) return;
    setLiveBoardOpen(true);
    setLiveSelectedHotspotId(null);
    setLiveStepIndex(0);

    const cacheKey = buildBoardCacheKey(cleanTopic, complexity);
    const cached = await getCachedLiaBoard(cacheKey);
    if (cached) {
      setLiveBoard(cached);
      syncBoardToLiveSession(cached);
      return;
    }

    setLiveBoardLoading(true);
    try {
      const res = await authFetch('/api/lia/board', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic: cleanTopic,
          complexity,
          includeRaster: false,
        }),
      });
      const data = await res.json();
      if (res.ok && data.board) {
        const board = data.board as LiaBoardPayload;
        setLiveBoard(board);
        void setCachedLiaBoard(board);
        syncBoardToLiveSession(board);
      } else {
        setLiveBoardOpen(false);
      }
    } catch {
      setLiveBoardOpen(false);
    } finally {
      setLiveBoardLoading(false);
    }
  };

  const handleRefineLiveBoard = async (instruction: string, complexity?: LiaBoardComplexity) => {
    if (!liveBoard || liveBoardRefining) return;
    setLiveBoardRefining(true);
    try {
      const res = await authFetch('/api/lia/board/refine', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentBoard: liveBoard,
          instruction,
          complexity,
        }),
      });
      const data = await res.json();
      if (res.ok && data.board) {
        const nextBoard = data.board as LiaBoardPayload;
        setLiveBoard(nextBoard);
        setLiveStepIndex(0);
        setLiveSelectedHotspotId(null);
        void setCachedLiaBoard(nextBoard);
        syncBoardToLiveSession(nextBoard);
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({
              type: 'text',
              text: `[Tableau mis à jour] Je viens d'afficher le schéma "${nextBoard.title}" (${instruction}). Adapte ton explication à ce nouveau schéma.`,
            })
          );
        }
      }
    } catch {
      // Non-fatal
    } finally {
      setLiveBoardRefining(false);
    }
  };

  const flushBufferedTurn = () => {
    const u = userTurnBufferRef.current.trim();
    const a = liaTurnBufferRef.current.trim();
    if (a || u) {
      onPersistTurnRef.current(u, a, activeVoiceRef.current);
    }
    userTurnBufferRef.current = '';
    liaTurnBufferRef.current = '';
  };

  useEffect(() => {
    if (!open) return;
    closedByUserRef.current = false;
    setErrorMsg(null);
    setUserCaption('');
    setLiaCaption('');
    setDurationSec(0);
    setMuted(false);

    const callTimer = window.setInterval(() => {
      setDurationSec((s) => s + 1);
    }, 1000);

    const cleanupConnection = () => {
      readyRef.current = false;
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (pingTimerRef.current) {
        window.clearInterval(pingTimerRef.current);
        pingTimerRef.current = null;
      }
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws) {
        try {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'stop' }));
          }
          ws.close();
        } catch {
          // Ignore close error
        }
      }
    };

    const connectSocket = () => {
      if (closedByUserRef.current) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setStatus('offline');
        setErrorMsg('Connexion Internet requise pour la conversation vocale en direct.');
        return;
      }

      cleanupConnection();
      setStatus(reconnectAttemptRef.current > 0 ? 'reconnecting' : 'connecting');

      const wsUrl = resolveWsUrl('/ws/lia-live');
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = async () => {
        if (closedByUserRef.current) {
          ws.close();
          return;
        }
        const idToken = await getFirebaseAuthToken();
        if (closedByUserRef.current || ws.readyState !== WebSocket.OPEN) {
          return;
        }
        reconnectAttemptRef.current = 0;
        ws.send(
          JSON.stringify({
            type: 'start',
            idToken: idToken || undefined,
            config: {
              avatarGender: activePersonaRef.current,
              voiceName: activeVoiceRef.current,
              userName,
              mode: 'companion',
              memories,
              memoryContext,
              history: recentHistory,
              recalledHistory,
              companionPrefs: {
                ...companionPrefs,
                avatarGender: activePersonaRef.current,
              },
            },
          })
        );

        pingTimerRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 15_000);
      };

      ws.onmessage = (ev) => {
        if (closedByUserRef.current) return;
        try {
          const msg = JSON.parse(String(ev.data)) as {
            type: string;
            data?: string;
            text?: string;
            message?: string;
            action?: 'open' | 'step';
            topic?: string;
            complexity?: LiaBoardComplexity;
            stepIndex?: number;
          };

          if (msg.type === 'ready') {
            readyRef.current = true;
            setStatus('listening');
            setErrorMsg(null);
            return;
          }

          if (msg.type === 'board_command') {
            if (msg.action === 'open' && msg.topic) {
              void openOrFetchLiveBoard(msg.topic, msg.complexity || 'standard');
            } else if (msg.action === 'step' && typeof msg.stepIndex === 'number') {
              setLiveBoardOpen(true);
              setLiveStepIndex(Math.max(0, msg.stepIndex));
            }
            return;
          }

          if (msg.type === 'input_transcript' && msg.text) {
            userTurnBufferRef.current = `${userTurnBufferRef.current} ${msg.text}`.trim();
            setUserCaption(userTurnBufferRef.current);
            setExpression('listening');
            return;
          }

          if (msg.type === 'output_transcript' && msg.text) {
            // If user asked for a visual topic or simplification and tool call wasn't fired, assist smoothly
            if (!liaTurnBufferRef.current && userTurnBufferRef.current) {
              const decision = detectVisualBoardIntent(
                userTurnBufferRef.current,
                'explain',
                Boolean(liveBoardRef.current)
              );
              if (decision.trigger) {
                if (decision.isRefinement && liveBoardRef.current) {
                  void handleRefineLiveBoard(userTurnBufferRef.current, decision.complexity);
                } else if (!liveBoardRef.current || liveBoardRef.current.topic !== decision.topicHint) {
                  void openOrFetchLiveBoard(decision.topicHint, decision.complexity);
                }
              }
            }
            liaTurnBufferRef.current = `${liaTurnBufferRef.current} ${msg.text}`.trim();
            setLiaCaption(liaTurnBufferRef.current);
            setExpression(detectConversationExpression(liaTurnBufferRef.current, 'speaking'));
            return;
          }

          if (msg.type === 'audio' && msg.data) {
            isSpeakingRef.current = true;
            setStatus('speaking');
            engineRef.current?.enqueueOutputPcm(msg.data, 24000);
            return;
          }

          if (msg.type === 'interrupted') {
            isSpeakingRef.current = false;
            engineRef.current?.interruptPlayback();
            flushBufferedTurn();
            setStatus('listening');
            setExpression('listening');
            return;
          }

          if (msg.type === 'turn_complete') {
            flushBufferedTurn();
            setStatus('listening');
            setExpression('happy');
            return;
          }

          if (msg.type === 'error') {
            setStatus('error');
            setErrorMsg(msg.message || 'Erreur pendant la conversation vocale en direct.');
            return;
          }

          if (msg.type === 'session_closed' && !closedByUserRef.current) {
            scheduleReconnect();
          }
        } catch {
          // Ignore malformed server frame
        }
      };

      ws.onerror = () => {
        if (!closedByUserRef.current) {
          setErrorMsg('Connexion vocale instable — nouvelle tentative...');
        }
      };

      ws.onclose = () => {
        if (!closedByUserRef.current && wsRef.current === ws) {
          scheduleReconnect();
        }
      };
    };

    const scheduleReconnect = () => {
      if (closedByUserRef.current) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setStatus('offline');
        setErrorMsg('Hors ligne — Internet requis pour la conversation vocale en direct.');
        return;
      }
      if (reconnectAttemptRef.current >= 4) {
        setStatus('error');
        setErrorMsg('La connexion directe a été interrompue. Appuyez sur Reconnecter.');
        return;
      }
      reconnectAttemptRef.current += 1;
      const delay = Math.min(4000, 700 * reconnectAttemptRef.current);
      setStatus('reconnecting');
      reconnectTimerRef.current = window.setTimeout(connectSocket, delay);
    };

    const engine = new LiveVoiceAudioEngine({
      voiceRef,
      onMicPcmBase64: (b64, rms) => {
        const ws = wsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN && readyRef.current) {
          ws.send(JSON.stringify({ type: 'audio', data: b64 }));
          if (rms > 0.04 && !isSpeakingRef.current) {
            setExpression('listening');
          }
        }
      },
      onPlaybackStateChange: (playing) => {
        isSpeakingRef.current = playing;
        if (!closedByUserRef.current) {
          setStatus((prev) => {
            if (prev === 'offline' || prev === 'error') return prev;
            return playing ? 'speaking' : 'listening';
          });
        }
      },
      onPlaybackTelemetry: (telemetry) => {
        if (!closedByUserRef.current) {
          setAudioPlaybackState(telemetry.playbackState);
          setOutputRms(telemetry.outputRms);
          setSpeakerModeActive(telemetry.routedViaMediaElement);
        }
      },
      onBargeInDetected: () => {
        isSpeakingRef.current = false;
        setStatus('listening');
        setExpression('listening');
        flushBufferedTurn();
      },
    });
    engine.setOutputVolume(outputVolume);
    engine.setOutputMuted(speakerMuted);
    engineRef.current = engine;

    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.enumerateDevices) {
      navigator.mediaDevices
        .enumerateDevices()
        .then((devs) => {
          if (!closedByUserRef.current) {
            setOutputDevices(devs.filter((d) => d.kind === 'audiooutput'));
          }
        })
        .catch(() => {});
    }

    void engine.unlockAudioPlayback();

    engine
      .startMic()
      .then(() => {
        if (!closedByUserRef.current) {
          void engine.unlockAudioPlayback();
          connectSocket();
        }
      })
      .catch((err) => {
        setStatus('error');
        const msg =
          err instanceof Error && err.name === 'NotAllowedError'
            ? "Permission microphone refusée. Autorisez l'accès au micro dans les paramètres du navigateur ou de l'application Android."
            : err instanceof Error
            ? err.message
            : "Impossible d'accéder au microphone.";
        setErrorMsg(msg);
      });

    const onOnline = () => {
      if (!closedByUserRef.current && (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN)) {
        reconnectAttemptRef.current = 0;
        connectSocket();
      }
    };
    const onOffline = () => {
      engineRef.current?.interruptPlayback();
      setStatus('offline');
      setErrorMsg('Connexion Internet perdue — reconnexion automatique dès le retour du réseau.');
    };
    const onWebRtcCall = () => {
      closedByUserRef.current = true;
      flushBufferedTurn();
      cleanupConnection();
      engine.dispose();
      onClose();
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('prunelle:call-active', onWebRtcCall);

    return () => {
      closedByUserRef.current = true;
      window.clearInterval(callTimer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('prunelle:call-active', onWebRtcCall);
      flushBufferedTurn();
      cleanupConnection();
      engine.dispose();
      engineRef.current = null;
    };
  }, [open, persona, voiceName, retryNonce]);

  if (!open) return null;

  const avatarPhase: LiaFocusPhase =
    status === 'speaking'
      ? 'speaking'
      : status === 'thinking' || status === 'connecting' || status === 'reconnecting'
      ? 'generating'
      : status === 'listening' && !muted
      ? 'listening'
      : 'idle';

  const mins = Math.floor(durationSec / 60);
  const secs = durationSec % 60;
  const formattedTime = `${mins}:${secs < 10 ? '0' : ''}${secs}`;

  const statusLabel =
    status === 'connecting'
      ? 'Connexion en cours...'
      : status === 'reconnecting'
      ? 'Connexion instable · Reconnexion...'
      : status === 'offline'
      ? 'Hors ligne · Internet requis'
      : status === 'error'
      ? 'Connexion interrompue'
      : status === 'speaking'
      ? `${LIA_PERSONAS[persona].shortName} te parle...`
      : muted
      ? 'Micro coupé'
      : `${LIA_PERSONAS[persona].shortName} t’écoute en direct`;

  const handleToggleMute = () => {
    void engineRef.current?.unlockAudioPlayback();
    const next = !muted;
    setMuted(next);
    engineRef.current?.setMuted(next);
  };

  const handleToggleSpeakerMute = () => {
    void engineRef.current?.unlockAudioPlayback();
    const next = !speakerMuted;
    setSpeakerMuted(next);
    engineRef.current?.setOutputMuted(next);
  };

  const handleChangeVolume = (nextVol: number) => {
    setOutputVolume(nextVol);
    onOutputVolumeChange?.(nextVol);
    if (speakerMuted && nextVol > 0) {
      setSpeakerMuted(false);
      engineRef.current?.setOutputMuted(false);
    }
    engineRef.current?.setOutputVolume(nextVol);
    void engineRef.current?.unlockAudioPlayback();
  };

  const handleToggleSpeakerRoute = async () => {
    const nextRoute = !speakerModeActive;
    setSpeakerModeActive(nextRoute);
    await engineRef.current?.unlockAudioPlayback();
    await engineRef.current?.setOutputRoute(nextRoute, selectedOutputDeviceId);
  };

  const handleSelectOutputDevice = async (deviceId: string) => {
    setSelectedOutputDeviceId(deviceId);
    setSpeakerModeActive(Boolean(deviceId));
    await engineRef.current?.unlockAudioPlayback();
    await engineRef.current?.setOutputRoute(Boolean(deviceId), deviceId);
  };

  const handleInterrupt = () => {
    engineRef.current?.interruptPlayback();
    setStatus('listening');
    setExpression('listening');
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'text', text: '[Interruption vocale : je t\'écoute]' }));
    }
  };

  const handleSwitchPersona = (nextPersona: LiaAvatarPersona) => {
    if (nextPersona === persona) return;
    const nextVoice = getDefaultVoiceForPersona(nextPersona);
    onSwitchPersona(nextPersona, nextVoice);
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#07060C] text-white flex flex-col overflow-hidden">
      {/* Live 3D Robot Stage */}
      <div className="absolute inset-0">
        <PrunelleRobotAvatar3D
          persona={persona}
          phase={avatarPhase}
          expression={expression}
          voiceRef={voiceRef}
          compact={false}
          lowRamMode={lowRamMode}
          isExplaining={liveBoardOpen || expression === 'explaining'}
        />
      </div>

      {/* Top Call Bar */}
      <div className="relative z-10 px-4 sm:px-6 pt-4 pb-2 flex items-center justify-between gap-2 flex-wrap">
        <div className="px-3.5 py-2 rounded-2xl bg-[#13101D]/90 border border-white/15 flex items-center gap-3">
          <div
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              status === 'listening' && !muted
                ? 'bg-emerald-400 animate-pulse'
                : status === 'speaking'
                ? 'bg-sky-400 animate-pulse'
                : status === 'error' || status === 'offline'
                ? 'bg-red-400'
                : 'bg-amber-400 animate-pulse'
            }`}
          />
          <div>
            <p className="font-display text-sm font-bold leading-tight">
              {LIA_PERSONAS[persona].title} · En direct
            </p>
            <p className="text-[11px] text-white/75 flex items-center gap-2">
              <span>{statusLabel}</span>
              <span className="font-mono opacity-75">{formattedTime}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-[#13101D]/90 border border-white/15">
            {(['female', 'male'] as LiaAvatarPersona[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => handleSwitchPersona(p)}
                className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold transition-colors ${
                  persona === p ? LIA_PERSONAS[p].badgeBgClass : 'text-white/70 hover:text-white'
                }`}
              >
                {p === 'female' ? 'Fille' : 'Garçon'}
              </button>
            ))}
          </div>

          <div className="hidden sm:flex items-center gap-1.5 min-h-[38px] px-2.5 rounded-xl bg-[#13101D]/90 border border-white/15">
            <Volume2 className="w-3.5 h-3.5 text-[#DFB5D5]" />
            <select
              value={voiceName}
              onChange={(e) => onSwitchPersona(persona, e.target.value as LiaVoiceName)}
              aria-label="Voix en appel direct"
              className="bg-transparent text-xs font-medium text-white focus:outline-none cursor-pointer"
            >
              {LIA_VOICES.map((v) => (
                <option key={v.id} value={v.id} className="bg-[#13101D] text-white">
                  {v.shortName} ({v.gender === 'female' ? 'F' : 'M'})
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={onToggleLowRam}
            className={`min-h-[38px] px-2.5 rounded-xl border text-[11px] font-medium flex items-center gap-1.5 ${
              lowRamMode
                ? 'bg-emerald-950/90 border-emerald-500/40 text-emerald-200'
                : 'bg-[#13101D]/90 border-white/15 text-white/80 hover:text-white'
            }`}
            title="Mode léger pour économiser la RAM et la batterie Android"
          >
            <Cpu className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{lowRamMode ? 'Mode Éco' : '3D'}</span>
          </button>

          {liveBoard && (
            <button
              type="button"
              onClick={() => setLiveBoardOpen((v) => !v)}
              className={`min-h-[38px] px-2.5 rounded-xl border text-[11px] font-medium flex items-center gap-1.5 ${
                liveBoardOpen
                  ? 'bg-[#6B2D5C] border-[#DFB5D5]/50 text-white'
                  : 'bg-[#13101D]/90 border-white/15 text-white/85'
              }`}
              title="Afficher ou masquer le Tableau Intelligent"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Tableau</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowCaptions((v) => !v)}
            className="min-h-[38px] px-2.5 rounded-xl bg-[#13101D]/90 border border-white/15 text-[11px] font-medium flex items-center gap-1.5 text-white/85"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{showCaptions ? 'Sous-titres' : 'Masqué'}</span>
          </button>
        </div>
      </div>

      {/* Live Smart Whiteboard & Captions Overlay */}
      <div className="relative z-10 flex-1 flex flex-col justify-end items-center px-3 sm:px-6 pb-3 overflow-y-auto pointer-events-none">
        <div
          className={`w-full space-y-2.5 pointer-events-auto ${
            liveBoardOpen && (liveBoard || liveBoardLoading) ? 'max-w-4xl' : 'max-w-xl'
          }`}
        >
          {liveBoardOpen && (liveBoard || liveBoardLoading) && (
            <LiaSmartBoard
              board={liveBoard}
              loading={liveBoardLoading}
              refining={liveBoardRefining}
              activeStepIndex={liveStepIndex}
              selectedHotspotId={liveSelectedHotspotId}
              liveMode
              onSelectStep={(idx) => setLiveStepIndex(idx)}
              onSelectHotspot={(hotspot: LiaBoardHotspot | null) => {
                if (hotspot) {
                  engineRef.current?.interruptPlayback();
                  setStatus('listening');
                  setExpression('listening');
                  setLiveSelectedHotspotId(hotspot.id);
                } else {
                  setLiveSelectedHotspotId(null);
                }
              }}
              onAskAboutHotspot={(hotspot) => {
                engineRef.current?.interruptPlayback();
                setLiveSelectedHotspotId(hotspot.id);
                if (wsRef.current?.readyState === WebSocket.OPEN && liveBoard) {
                  wsRef.current.send(
                    JSON.stringify({
                      type: 'board_focus',
                      boardTitle: liveBoard.title,
                      elementLabel: hotspot.label,
                      elementExplanation: hotspot.explanation,
                    })
                  );
                }
              }}
              onRefineBoard={(instruction, complexity) =>
                void handleRefineLiveBoard(instruction, complexity)
              }
              onClose={() => setLiveBoardOpen(false)}
            />
          )}

          {errorMsg && (
            <div className="px-4 py-3 rounded-2xl bg-red-950/90 border border-red-700/60 text-xs text-red-100 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {status === 'offline' ? (
                  <WifiOff className="w-4 h-4 shrink-0 text-amber-300" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0 text-red-300" />
                )}
                <span>{errorMsg}</span>
              </div>
              {status !== 'offline' && (
                <button
                  type="button"
                  onClick={() => {
                    reconnectAttemptRef.current = 0;
                    setRetryNonce((n) => n + 1);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-[11px] font-semibold shrink-0 flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Réessayer</span>
                </button>
              )}
            </div>
          )}

          {showCaptions && (userCaption || liaCaption) && (
            <div className="px-4 py-3 rounded-2xl bg-[#110E1A]/90 border border-white/12 space-y-2 max-h-36 overflow-y-auto">
              {userCaption && (
                <p className="text-xs text-emerald-300/95">
                  <span className="font-semibold">Toi :</span> {userCaption}
                </p>
              )}
              {liaCaption && (
                <p className="text-sm text-white/95 leading-relaxed">
                  <span className="font-semibold text-[#DFB5D5]">
                    {LIA_PERSONAS[persona].shortName} :
                  </span>{' '}
                  {liaCaption}
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Call Controls + Audio Output Bar */}
      <div className="relative z-10 px-4 sm:px-6 pb-6 pt-2 space-y-2.5">
        {audioPlaybackState === 'suspended' && (
          <div className="max-w-md mx-auto">
            <button
              type="button"
              onClick={() => void engineRef.current?.unlockAudioPlayback()}
              className="w-full min-h-[44px] px-4 py-2 rounded-2xl bg-amber-500 hover:bg-amber-400 text-black text-xs font-bold flex items-center justify-center gap-2 shadow-lg animate-pulse"
            >
              <Volume2 className="w-4 h-4" />
              <span>Appuyez ici pour activer le haut-parleur / la voix de LIA</span>
            </button>
          </div>
        )}

        <div className="max-w-md mx-auto px-3.5 py-2 rounded-2xl bg-[#13101D]/90 border border-white/15 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button
              type="button"
              onClick={handleToggleSpeakerMute}
              className={`min-h-[34px] min-w-[34px] rounded-xl flex items-center justify-center transition-colors ${
                speakerMuted
                  ? 'bg-red-500/85 text-white'
                  : 'bg-white/10 hover:bg-white/20 text-[#DFB5D5]'
              }`}
              aria-label={speakerMuted ? 'Réactiver le haut-parleur' : 'Couper le haut-parleur'}
              title={speakerMuted ? 'Réactiver le haut-parleur' : 'Couper le haut-parleur'}
            >
              {speakerMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <input
              type="range"
              min={0}
              max={2}
              step={0.05}
              value={speakerMuted ? 0 : outputVolume}
              onChange={(e) => handleChangeVolume(Number(e.target.value))}
              aria-label="Volume de sortie vocale"
              className="flex-1 min-w-[80px] accent-[#DFB5D5] cursor-pointer"
            />
            <span className="text-[11px] font-mono text-white/80 w-10 text-right shrink-0">
              {speakerMuted ? '0%' : `${Math.round(outputVolume * 100)}%`}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div
              className="w-12 h-2 rounded-full bg-white/15 overflow-hidden"
              title="Niveau audio en sortie"
            >
              <div
                className="h-full bg-emerald-400 transition-[width] duration-75"
                style={{ width: `${Math.min(100, Math.round(outputRms * 100))}%` }}
              />
            </div>

            {outputDevices.length > 0 ? (
              <select
                value={selectedOutputDeviceId}
                onChange={(e) => void handleSelectOutputDevice(e.target.value)}
                aria-label="Sortie audio"
                className="min-h-[30px] max-w-[130px] px-2 rounded-lg bg-white/10 text-[11px] text-white focus:outline-none"
              >
                <option value="" className="bg-[#13101D] text-white">
                  Sortie par défaut
                </option>
                {outputDevices.map((dev, idx) => (
                  <option key={dev.deviceId || idx} value={dev.deviceId} className="bg-[#13101D] text-white">
                    {dev.label || `Haut-parleur ${idx + 1}`}
                  </option>
                ))}
              </select>
            ) : (
              <button
                type="button"
                onClick={() => void handleToggleSpeakerRoute()}
                className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-medium flex items-center gap-1 ${
                  speakerModeActive
                    ? 'bg-emerald-600 text-white'
                    : 'bg-white/10 text-white/80 hover:bg-white/20'
                }`}
                title="Basculer le routage haut-parleur Android/WebView"
              >
                <Speaker className="w-3.5 h-3.5" />
                <span>{speakerModeActive ? 'HP Media' : 'HP Standard'}</span>
              </button>
            )}
          </div>
        </div>

        <div className="max-w-md mx-auto flex items-center justify-center gap-4">
          <button
            type="button"
            onClick={handleToggleMute}
            className={`w-14 h-14 rounded-full flex items-center justify-center transition-all border ${
              muted
                ? 'bg-amber-500/90 border-amber-300 text-black'
                : 'bg-[#171324]/95 border-white/18 text-white hover:bg-[#221C35]'
            }`}
            aria-label={muted ? 'Réactiver le micro' : 'Couper le micro'}
            title={muted ? 'Réactiver le micro' : 'Couper le micro'}
          >
            {muted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
          </button>

          {status === 'speaking' && (
            <button
              type="button"
              onClick={handleInterrupt}
              className="min-h-[48px] px-4 rounded-2xl bg-[#1C162D]/95 border border-[#DFB5D5]/40 text-xs font-semibold text-[#F4D0EC] hover:bg-[#292042]"
            >
              Interrompre
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              closedByUserRef.current = true;
              onClose();
            }}
            className="w-16 h-14 rounded-full bg-red-600 hover:bg-red-700 text-white flex items-center justify-center shadow-lg transition-transform active:scale-95"
            aria-label="Raccrocher"
            title="Terminer la conversation en direct"
          >
            <PhoneOff className="w-6 h-6" />
          </button>
        </div>
        <p className="text-center text-[11px] text-white/55">
          Parle librement sans appuyer à chaque phrase · Tu peux couper la parole à LIA à tout moment
        </p>
      </div>
    </div>
  );
}
