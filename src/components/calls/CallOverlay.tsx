import React, { useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  CameraOff,
  Gauge,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  RefreshCw,
  Sparkles,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { CallVideoFilter } from '../../hooks/useWebRTC';
import type { CallSession, GroupCallSession, UserPublicProfile } from '../../types/prunelle';
import { Avatar } from '../common/Avatar';

interface CallOverlayProps {
  activeCall: CallSession | null;
  incomingCall: CallSession | null;
  activeGroupCall?: GroupCallSession | null;
  groupRemoteStreams?: Record<string, MediaStream>;
  usersMap?: Record<string, UserPublicProfile>;
  currentUid: string;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  micMuted: boolean;
  cameraEnabled: boolean;
  facingMode: 'user' | 'environment';
  noiseReduction?: boolean;
  videoFilter?: CallVideoFilter;
  lowBandwidthMode?: boolean;
  audioOutputs?: MediaDeviceInfo[];
  selectedOutputDeviceId?: string;
  speakerMode?: boolean;
  callDurationSec: number;
  callError: string | null;
  onClearError: () => void;
  onAccept: (call: CallSession) => void;
  onDecline: (call: CallSession) => void;
  onEnd: () => void;
  onLeaveGroupCall?: () => void;
  onToggleMic: () => void;
  onToggleCamera: () => void;
  onSwitchCamera: () => void;
  onToggleNoiseReduction?: () => void;
  onSetVideoFilter?: (filter: CallVideoFilter) => void;
  onToggleLowBandwidth?: () => void;
  onSelectAudioOutput?: (deviceId: string) => void;
  onToggleSpeakerMode?: () => void;
}

type AudioElWithSink = HTMLAudioElement & {
  setSinkId?: (id: string) => Promise<void>;
};

function GroupRemoteTile({
  uid,
  stream,
  name,
  isVideo,
  selectedOutputDeviceId,
}: {
  uid: string;
  stream: MediaStream;
  name: string;
  isVideo: boolean;
  selectedOutputDeviceId?: string;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.srcObject = stream;
      videoRef.current.play().catch(() => {});
    }
    if (audioRef.current) {
      const audioEl = audioRef.current as AudioElWithSink;
      audioEl.srcObject = stream;
      audioEl.muted = false;
      audioEl.volume = 1;
      if (selectedOutputDeviceId && typeof audioEl.setSinkId === 'function') {
        audioEl.setSinkId(selectedOutputDeviceId).catch(() => {});
      }
      audioEl.play().catch(() => {});
    }
  }, [stream, selectedOutputDeviceId]);

  return (
    <div className="relative rounded-2xl overflow-hidden bg-[#1D1A25] border border-white/10 flex items-center justify-center min-h-[160px]">
      <audio ref={audioRef} autoPlay playsInline className="hidden" />
      {isVideo ? (
        <video ref={videoRef} autoPlay muted playsInline className="w-full h-full object-cover" />
      ) : (
        <Avatar name={name} size="lg" />
      )}
      <span className="absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded-lg bg-black/55 text-[11px] font-medium text-white">
        {name || uid.slice(0, 8)}
      </span>
    </div>
  );
}

export function CallOverlay({
  activeCall,
  incomingCall,
  activeGroupCall,
  groupRemoteStreams = {},
  usersMap = {},
  currentUid,
  localStream,
  remoteStream,
  micMuted,
  cameraEnabled,
  noiseReduction = true,
  videoFilter = 'none',
  lowBandwidthMode = false,
  audioOutputs = [],
  selectedOutputDeviceId = '',
  speakerMode = true,
  callDurationSec,
  callError,
  onClearError,
  onAccept,
  onDecline,
  onEnd,
  onLeaveGroupCall,
  onToggleMic,
  onToggleCamera,
  onSwitchCamera,
  onToggleNoiseReduction,
  onSetVideoFilter,
  onToggleLowBandwidth,
  onSelectAudioOutput,
  onToggleSpeakerMode,
}: CallOverlayProps) {
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const [audioUnlockNeeded, setAudioUnlockNeeded] = useState(false);

  useEffect(() => {
    if (localVideoRef.current && localStream) {
      localVideoRef.current.srcObject = localStream;
      localVideoRef.current.play().catch(() => {});
    }
  }, [localStream]);

  useEffect(() => {
    if (remoteVideoRef.current && remoteStream) {
      remoteVideoRef.current.srcObject = remoteStream;
      remoteVideoRef.current.muted = true;
      remoteVideoRef.current.play().catch(() => {});
    }
    if (remoteAudioRef.current && remoteStream) {
      const audioEl = remoteAudioRef.current as AudioElWithSink;
      audioEl.srcObject = remoteStream;
      audioEl.muted = false;
      audioEl.volume = 1;
      const applyAndPlay = async () => {
        if (selectedOutputDeviceId && typeof audioEl.setSinkId === 'function') {
          try {
            await audioEl.setSinkId(selectedOutputDeviceId);
          } catch (sinkErr) {
            console.warn('[WebRTC] setSinkId indisponible sur ce navigateur :', sinkErr);
          }
        }
        try {
          await audioEl.play();
          setAudioUnlockNeeded(false);
        } catch (playErr) {
          console.warn('[WebRTC] Autoplay audio bloqué, demande d’activation manuelle :', playErr);
          setAudioUnlockNeeded(true);
        }
      };
      void applyAndPlay();
    }
  }, [remoteStream, selectedOutputDeviceId]);

  const handleManualUnlockAudio = async () => {
    const audioEl = remoteAudioRef.current as AudioElWithSink | null;
    if (!audioEl) return;
    audioEl.muted = false;
    audioEl.volume = 1;
    if (selectedOutputDeviceId && typeof audioEl.setSinkId === 'function') {
      await audioEl.setSinkId(selectedOutputDeviceId).catch(() => {});
    }
    try {
      await audioEl.play();
      setAudioUnlockNeeded(false);
    } catch {
      setAudioUnlockNeeded(true);
    }
  };

  const formatTimer = (secs: number) => {
    const m = String(Math.floor(secs / 60)).padStart(2, '0');
    const s = String(secs % 60).padStart(2, '0');
    return `${m}:${s}`;
  };

  if (callError && !activeCall && !incomingCall && !activeGroupCall) {
    return (
      <div className="fixed bottom-20 md:bottom-6 right-4 z-50 max-w-sm bg-white dark:bg-[#1E1B24] border border-red-200 dark:border-red-900/50 rounded-2xl p-4 shadow-xl space-y-2">
        <p className="text-xs font-semibold text-red-600 dark:text-red-400">
          Impossible de lancer l’appel
        </p>
        <p className="text-xs text-[#5C5361] dark:text-[#A9A0AE]">{callError}</p>
        <button
          type="button"
          onClick={onClearError}
          className="text-xs font-medium text-[#6B2D5C] dark:text-[#DFB5D5] hover:underline"
        >
          Fermer
        </button>
      </div>
    );
  }

  // Incoming 1:1 call modal
  if (incomingCall && !activeCall && !activeGroupCall) {
    return (
      <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-4">
        <div className="w-full max-w-sm bg-[#191620] text-white border border-white/10 rounded-3xl p-7 text-center space-y-6">
          <div className="space-y-3 flex flex-col items-center">
            <Avatar
              src={incomingCall.callerPhotoURL}
              name={incomingCall.callerName}
              size="xl"
            />
            <div>
              <p className="text-xs text-white/60">
                {incomingCall.callType === 'video' ? 'Appel vidéo entrant' : 'Appel audio entrant'}
              </p>
              <h3 className="font-display text-xl font-bold mt-1">{incomingCall.callerName}</h3>
            </div>
          </div>

          <div className="flex items-center justify-center gap-6">
            <button
              type="button"
              onClick={() => onDecline(incomingCall)}
              className="w-14 h-14 rounded-full bg-red-600 hover:bg-red-700 text-white flex items-center justify-center transition-colors"
              aria-label="Refuser l'appel"
            >
              <PhoneOff className="w-6 h-6" />
            </button>
            <button
              type="button"
              onClick={() => onAccept(incomingCall)}
              className="w-14 h-14 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center transition-colors"
              aria-label="Accepter l'appel"
            >
              {incomingCall.callType === 'video' ? (
                <Video className="w-6 h-6" />
              ) : (
                <Phone className="w-6 h-6" />
              )}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Active Group Call UI
  if (activeGroupCall) {
    const remoteEntries = Object.entries(groupRemoteStreams);
    const isVideoGroup = activeGroupCall.callType === 'video';
    return (
      <div className="fixed inset-0 z-50 bg-[#0E0C12] text-white flex flex-col justify-between">
        <div className="px-5 py-4 bg-[#15121B]/95 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Users className="w-4 h-4 text-[#DFB5D5] shrink-0" />
            <div className="min-w-0">
              <p className="font-display text-sm font-bold truncate">{activeGroupCall.title}</p>
              <p className="text-[11px] text-white/70 font-mono-tabular">
                {(activeGroupCall.activeUids || []).length} participant(s) · {formatTimer(callDurationSec)}
              </p>
            </div>
          </div>
        </div>

        <div className="flex-1 p-4 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {/* Local tile */}
          <div className="relative rounded-2xl overflow-hidden bg-[#1D1A25] border border-white/15 flex items-center justify-center min-h-[180px]">
            {isVideoGroup && cameraEnabled ? (
              <video
                ref={localVideoRef}
                autoPlay
                muted
                playsInline
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="flex flex-col items-center gap-2 text-white/70 text-xs">
                <CameraOff className="w-6 h-6" />
                <span>Vous</span>
              </div>
            )}
            <span className="absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded-lg bg-black/55 text-[11px] font-medium">
              Vous {micMuted ? '(muet)' : ''}
            </span>
          </div>

          {remoteEntries.map(([uid, stream]) => (
            <GroupRemoteTile
              key={uid}
              uid={uid}
              stream={stream}
              name={usersMap[uid]?.displayName || 'Participant'}
              isVideo={isVideoGroup}
              selectedOutputDeviceId={selectedOutputDeviceId}
            />
          ))}
        </div>

        {/* Controls */}
        <div className="px-4 py-4 bg-[#15121B]/95 border-t border-white/10 space-y-3">
          <div className="flex flex-wrap items-center justify-center gap-2 text-[11px]">
            {onToggleNoiseReduction && (
              <button
                type="button"
                onClick={onToggleNoiseReduction}
                className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 border ${
                  noiseReduction
                    ? 'bg-[#6B2D5C]/60 border-[#DFB5D5]/40 text-white'
                    : 'bg-white/5 border-white/10 text-white/70'
                }`}
              >
                <AudioLines className="w-3.5 h-3.5" />
                <span>Anti-bruit {noiseReduction ? 'ON' : 'OFF'}</span>
              </button>
            )}
            {onToggleLowBandwidth && (
              <button
                type="button"
                onClick={onToggleLowBandwidth}
                className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 border ${
                  lowBandwidthMode
                    ? 'bg-amber-600/50 border-amber-300/40 text-white'
                    : 'bg-white/5 border-white/10 text-white/70'
                }`}
              >
                <Gauge className="w-3.5 h-3.5" />
                <span>{lowBandwidthMode ? 'Mode Éco SD' : 'Qualité HD'}</span>
              </button>
            )}
            {isVideoGroup && onSetVideoFilter && (
              <div className="flex items-center gap-1">
                {(['none', 'soft', 'warm', 'bw'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => onSetVideoFilter(f)}
                    className={`px-2.5 py-1.5 rounded-lg border capitalize ${
                      videoFilter === f
                        ? 'bg-white text-[#15121B] border-white font-semibold'
                        : 'bg-white/5 border-white/10 text-white/75'
                    }`}
                  >
                    {f === 'none' ? 'Normal' : f === 'soft' ? 'Doux' : f === 'warm' ? 'Chaud' : 'N&B'}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center justify-center gap-4">
            <button
              type="button"
              onClick={onToggleMic}
              className={`w-12 h-12 rounded-full flex items-center justify-center ${
                micMuted ? 'bg-white text-[#15121B]' : 'bg-white/12 hover:bg-white/20 text-white'
              }`}
            >
              {micMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
            </button>
            {isVideoGroup && (
              <>
                <button
                  type="button"
                  onClick={onToggleCamera}
                  className={`w-12 h-12 rounded-full flex items-center justify-center ${
                    !cameraEnabled ? 'bg-white text-[#15121B]' : 'bg-white/12 hover:bg-white/20 text-white'
                  }`}
                >
                  {cameraEnabled ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
                </button>
                <button
                  type="button"
                  onClick={onSwitchCamera}
                  className="w-12 h-12 rounded-full bg-white/12 hover:bg-white/20 text-white flex items-center justify-center"
                >
                  <RefreshCw className="w-5 h-5" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onLeaveGroupCall}
              className="w-13 h-13 rounded-full bg-red-600 hover:bg-red-700 text-white flex items-center justify-center"
              aria-label="Quitter l'appel de groupe"
            >
              <PhoneOff className="w-6 h-6" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!activeCall) return null;

  const isCaller = activeCall.callerId === currentUid;
  const peerName = isCaller ? activeCall.calleeName : activeCall.callerName;
  const peerPhoto = isCaller ? activeCall.calleePhotoURL : activeCall.callerPhotoURL;

  return (
    <div className="fixed inset-0 z-50 bg-[#0E0C12] text-white flex flex-col justify-between">
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {activeCall.callType === 'video' ? (
        <div className="relative flex-1 overflow-hidden bg-black flex items-center justify-center">
          <video
            ref={remoteVideoRef}
            autoPlay
            muted
            playsInline
            className="w-full h-full object-cover"
          />

          <div className="absolute top-5 right-5 w-28 sm:w-36 aspect-[3/4] rounded-2xl overflow-hidden bg-[#1D1A23] border border-white/15 shadow-lg">
            {cameraEnabled ? (
              <video
                ref={localVideoRef}
                autoPlay
                muted
                playsInline
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center gap-1 text-white/60 text-xs">
                <CameraOff className="w-5 h-5" />
                <span>Caméra coupée</span>
              </div>
            )}
          </div>

          <div className="absolute top-5 left-5 bg-black/45 backdrop-blur-md px-4 py-2 rounded-xl border border-white/10">
            <p className="font-display text-sm font-semibold">{peerName}</p>
            <p className="text-xs text-white/75 font-mono-tabular">
              {activeCall.status === 'accepted'
                ? formatTimer(callDurationSec)
                : 'Appel en cours...'}
            </p>
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-5">
          <Avatar src={peerPhoto} name={peerName} size="xl" />
          <div className="space-y-1">
            <h2 className="font-display text-2xl font-bold">{peerName}</h2>
            <p className="text-sm text-white/70 font-mono-tabular">
              {activeCall.status === 'accepted'
                ? formatTimer(callDurationSec)
                : 'Sonnerie en cours...'}
            </p>
          </div>
        </div>
      )}

      {/* Enhanced Controls Bar */}
      <div className="px-4 sm:px-6 py-4 bg-[#15121B]/95 border-t border-white/10 space-y-3">
        {audioUnlockNeeded && (
          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => void handleManualUnlockAudio()}
              className="px-4 py-2 rounded-xl bg-amber-500 text-black text-xs font-bold flex items-center gap-2 animate-pulse"
            >
              <Volume2 className="w-4 h-4" />
              <span>Activer le son de l’appel</span>
            </button>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-center gap-2 text-[11px]">
          {onToggleSpeakerMode && (
            <button
              type="button"
              onClick={onToggleSpeakerMode}
              className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 border ${
                speakerMode
                  ? 'bg-emerald-600/60 border-emerald-300/40 text-white'
                  : 'bg-white/5 border-white/10 text-white/75'
              }`}
            >
              {speakerMode ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              <span>{speakerMode ? 'Haut-parleur ON' : 'Écouteur'}</span>
            </button>
          )}
          {onSelectAudioOutput && audioOutputs.length > 1 && (
            <select
              value={selectedOutputDeviceId}
              onChange={(e) => onSelectAudioOutput(e.target.value)}
              aria-label="Sortie audio de l’appel"
              className="px-2.5 py-1.5 rounded-lg bg-white/10 border border-white/15 text-white text-[11px] max-w-[180px]"
            >
              {audioOutputs.map((out, idx) => (
                <option key={out.deviceId || idx} value={out.deviceId} className="bg-[#15121B] text-white">
                  {out.label || `Sortie audio ${idx + 1}`}
                </option>
              ))}
            </select>
          )}
          {onToggleNoiseReduction && (
            <button
              type="button"
              onClick={onToggleNoiseReduction}
              className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 border ${
                noiseReduction
                  ? 'bg-[#6B2D5C]/60 border-[#DFB5D5]/40 text-white'
                  : 'bg-white/5 border-white/10 text-white/70'
              }`}
            >
              <AudioLines className="w-3.5 h-3.5" />
              <span>Réduction bruit {noiseReduction ? 'ON' : 'OFF'}</span>
            </button>
          )}
          {onToggleLowBandwidth && (
            <button
              type="button"
              onClick={onToggleLowBandwidth}
              className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 border ${
                lowBandwidthMode
                  ? 'bg-amber-600/50 border-amber-300/40 text-white'
                  : 'bg-white/5 border-white/10 text-white/70'
              }`}
            >
              <Gauge className="w-3.5 h-3.5" />
              <span>{lowBandwidthMode ? 'Éco SD' : 'HD'}</span>
            </button>
          )}
          {activeCall.callType === 'video' && onSetVideoFilter && (
            <div className="flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 text-[#DFB5D5] mr-0.5" />
              {(['none', 'soft', 'warm', 'bw'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => onSetVideoFilter(f)}
                  className={`px-2.5 py-1 rounded-lg border ${
                    videoFilter === f
                      ? 'bg-white text-[#15121B] border-white font-semibold'
                      : 'bg-white/5 border-white/10 text-white/75'
                  }`}
                >
                  {f === 'none' ? 'Normal' : f === 'soft' ? 'Doux' : f === 'warm' ? 'Chaud' : 'N&B'}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center justify-center gap-4 sm:gap-6">
          <button
            type="button"
            onClick={onToggleMic}
            className={`w-13 h-13 rounded-full flex items-center justify-center transition-colors ${
              micMuted ? 'bg-white text-[#15121B]' : 'bg-white/12 hover:bg-white/20 text-white'
            }`}
            aria-label={micMuted ? 'Activer le micro' : 'Couper le micro'}
          >
            {micMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
          </button>

          {activeCall.callType === 'video' && (
            <>
              <button
                type="button"
                onClick={onToggleCamera}
                className={`w-13 h-13 rounded-full flex items-center justify-center transition-colors ${
                  !cameraEnabled
                    ? 'bg-white text-[#15121B]'
                    : 'bg-white/12 hover:bg-white/20 text-white'
                }`}
                aria-label={cameraEnabled ? 'Désactiver la caméra' : 'Activer la caméra'}
              >
                {cameraEnabled ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
              </button>

              <button
                type="button"
                onClick={onSwitchCamera}
                className="w-13 h-13 rounded-full bg-white/12 hover:bg-white/20 text-white flex items-center justify-center transition-colors"
                aria-label="Changer de caméra avant/arrière"
              >
                <RefreshCw className="w-5 h-5" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onEnd}
            className="w-14 h-14 rounded-full bg-red-600 hover:bg-red-700 text-white flex items-center justify-center transition-colors"
            aria-label="Raccrocher"
          >
            <PhoneOff className="w-6 h-6" />
          </button>
        </div>
      </div>
    </div>
  );
}
