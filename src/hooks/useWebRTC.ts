import { useCallback, useEffect, useRef, useState } from 'react';
import {
  arrayRemove,
  arrayUnion,
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  auth,
  db,
  generateSafeId,
  handleFirestoreError,
  isOfflineFirestoreError,
  OperationType,
} from '../lib/firebase';
import { emitNotificationToUser } from '../lib/notifications';
import { realtimeBus } from '../lib/realtimeBus';
import type {
  CallSession,
  GroupCallSession,
  GroupCallSignal,
  UserPublicProfile,
} from '../types/prunelle';

export type CallVideoFilter = 'none' | 'soft' | 'warm' | 'bw';

const FALLBACK_ICE_CONFIG: RTCConfiguration = {
  iceServers: [
    {
      urls: [
        'stun:stun.l.google.com:19302',
        'stun:stun1.l.google.com:19302',
        'stun:stun2.l.google.com:19302',
        'stun:stun3.l.google.com:19302',
        'stun:stun4.l.google.com:19302',
      ],
    },
  ],
  iceCandidatePoolSize: 4,
  bundlePolicy: 'max-bundle',
  rtcpMuxPolicy: 'require',
};

let cachedIceConfig: { config: RTCConfiguration; expiresAt: number } | null = null;

async function fetchIceConfiguration(): Promise<RTCConfiguration> {
  if (cachedIceConfig && Date.now() < cachedIceConfig.expiresAt) {
    return cachedIceConfig.config;
  }
  try {
    const res = await fetch('/api/rtc/ice-servers', {
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return FALLBACK_ICE_CONFIG;
    const data = (await res.json()) as RTCConfiguration;
    if (Array.isArray(data?.iceServers) && data.iceServers.length > 0) {
      cachedIceConfig = {
        config: {
          iceServers: data.iceServers,
          iceCandidatePoolSize: data.iceCandidatePoolSize ?? 4,
          bundlePolicy: data.bundlePolicy ?? 'max-bundle',
          rtcpMuxPolicy: data.rtcpMuxPolicy ?? 'require',
        },
        expiresAt: Date.now() + 240_000,
      };
      return cachedIceConfig.config;
    }
  } catch {
    // Fallback cleanly to STUN cluster
  }
  return FALLBACK_ICE_CONFIG;
}

function createSafePeerConnection(iceConfig: RTCConfiguration): RTCPeerConnection {
  if (typeof RTCPeerConnection === 'undefined') {
    throw new Error("Les appels WebRTC ne sont pas supportés sur cet appareil ou ce navigateur.");
  }
  try {
    return new RTCPeerConnection(iceConfig);
  } catch {
    return new RTCPeerConnection(FALLBACK_ICE_CONFIG);
  }
}

async function applyVideoBitrateCap(pc: RTCPeerConnection, lowBandwidth: boolean): Promise<void> {
  const maxBitrate = lowBandwidth ? 320_000 : 1_500_000;
  for (const sender of pc.getSenders()) {
    if (sender.track?.kind !== 'video') continue;
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      params.encodings[0].maxBitrate = maxBitrate;
      await sender.setParameters(params);
    } catch {
      // Browser may restrict setParameters
    }
  }
}

export function useWebRTC(
  currentProfile: UserPublicProfile | null,
  onIncomingRing?: (call: CallSession) => void,
  enabled = true,
  blockedUids?: Set<string>
) {
  const [activeCall, setActiveCall] = useState<CallSession | null>(null);
  const [incomingCall, setIncomingCall] = useState<CallSession | null>(null);
  const [callHistory, setCallHistory] = useState<CallSession[]>([]);

  // Group Calls state
  const [availableGroupCalls, setAvailableGroupCalls] = useState<GroupCallSession[]>([]);
  const [activeGroupCall, setActiveGroupCall] = useState<GroupCallSession | null>(null);
  const [groupRemoteStreams, setGroupRemoteStreams] = useState<Record<string, MediaStream>>({});

  // Media & Enhancement state
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [micMuted, setMicMuted] = useState(false);
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [noiseReduction, setNoiseReduction] = useState(true);
  const [videoFilter, setVideoFilterState] = useState<CallVideoFilter>('none');
  const [lowBandwidthMode, setLowBandwidthMode] = useState(false);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedOutputDeviceId, setSelectedOutputDeviceId] = useState<string>('');
  const [speakerMode, setSpeakerMode] = useState<boolean>(true);
  const [callError, setCallError] = useState<string | null>(null);
  const [callDurationSec, setCallDurationSec] = useState(0);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const rawVideoTrackRef = useRef<MediaStreamTrack | null>(null);
  const filterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const filterVideoElRef = useRef<HTMLVideoElement | null>(null);
  const filterRafRef = useRef<number | null>(null);
  const filteredTrackRef = useRef<MediaStreamTrack | null>(null);

  const activeCallRef = useRef<CallSession | null>(null);
  const activeGroupCallRef = useRef<GroupCallSession | null>(null);
  const candidateUnsubsRef = useRef<Array<() => void>>([]);
  const activeCallDocUnsubRef = useRef<(() => void) | null>(null);
  const ringTimeoutRef = useRef<number | null>(null);

  // Group mesh refs
  const groupPeersRef = useRef<Record<string, RTCPeerConnection>>({});
  const groupUnsubsRef = useRef<Array<() => void>>([]);
  const seenGroupSignalIdsRef = useRef<Set<string>>(new Set());
  const seenCallSignalKeysRef = useRef<Set<string>>(new Set());
  const lowBandwidthRef = useRef(false);
  const speakerModeRef = useRef(true);
  const selectedOutputIdRef = useRef('');
  const iceRestartTimerRef = useRef<number | null>(null);
  const blockedUidsRef = useRef<Set<string>>(blockedUids || new Set());
  const onIncomingRingRef = useRef(onIncomingRing);
  onIncomingRingRef.current = onIncomingRing;

  useEffect(() => {
    speakerModeRef.current = speakerMode;
  }, [speakerMode]);

  useEffect(() => {
    selectedOutputIdRef.current = selectedOutputDeviceId;
  }, [selectedOutputDeviceId]);

  const refreshAudioOutputs = useCallback(async (preferSpeaker = speakerModeRef.current) => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      return [] as MediaDeviceInfo[];
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const outputs = devices.filter((d) => d.kind === 'audiooutput');
      setAudioOutputs(outputs);
      console.info('[WebRTC] Périphériques audio de sortie détectés :', {
        count: outputs.length,
        outputs: outputs.map((o) => ({ deviceId: o.deviceId, label: o.label || 'sans libellé' })),
        preferSpeaker,
      });

      if (outputs.length > 0 && !selectedOutputIdRef.current) {
        const speakerCandidate = outputs.find((d) =>
          /speaker|haut-parleur|loudspeaker|communications|default/i.test(d.label || d.deviceId)
        );
        const earpieceCandidate = outputs.find((d) => /earpiece|écouteur|handset/i.test(d.label || ''));
        const chosen = preferSpeaker
          ? speakerCandidate?.deviceId || outputs[0].deviceId
          : earpieceCandidate?.deviceId || outputs[0].deviceId;
        setSelectedOutputDeviceId(chosen);
      }
      return outputs;
    } catch (err) {
      console.warn('[WebRTC] Échec énumération des périphériques de sortie audio :', err);
      return [] as MediaDeviceInfo[];
    }
  }, []);

  const setAudioOutputDevice = useCallback((deviceId: string) => {
    console.info('[WebRTC] Sélection du périphérique de sortie audio :', deviceId);
    setSelectedOutputDeviceId(deviceId);
    selectedOutputIdRef.current = deviceId;
  }, []);

  const toggleSpeakerMode = useCallback(async () => {
    const nextSpeaker = !speakerModeRef.current;
    speakerModeRef.current = nextSpeaker;
    setSpeakerMode(nextSpeaker);
    const outputs = await refreshAudioOutputs(nextSpeaker);
    if (outputs.length > 0) {
      const target = nextSpeaker
        ? outputs.find((d) => /speaker|haut-parleur|loudspeaker|default/i.test(d.label || d.deviceId)) ||
          outputs[0]
        : outputs.find((d) => /earpiece|écouteur|handset|bluetooth|headset/i.test(d.label || '')) ||
          outputs[0];
      if (target) {
        setAudioOutputDevice(target.deviceId);
      }
    }
    console.info('[WebRTC] Mode haut-parleur basculé :', nextSpeaker ? 'HAUT-PARLEUR' : 'ÉCOUTEUR');
  }, [refreshAudioOutputs, setAudioOutputDevice]);

  const handleIncomingCall = useCallback(
    async (call: CallSession) => {
      console.info('[WebRTC] handleIncomingCall déclenché :', {
        callId: call.id,
        callerId: call.callerId,
        callerName: call.callerName,
        callType: call.callType,
      });
      setIncomingCall(call);
      onIncomingRingRef.current?.(call);

      // Route audio output preference cleanly toward Android speaker / default output before acceptance
      const outputs = await refreshAudioOutputs(true);
      const speakerOut = outputs.find((d) =>
        /speaker|haut-parleur|loudspeaker|default/i.test(d.label || d.deviceId)
      );
      if (speakerOut) {
        setSelectedOutputDeviceId((prev) => prev || speakerOut.deviceId);
        console.info('[WebRTC] Sortie audio routée vers le haut-parleur Android :', {
          deviceId: speakerOut.deviceId,
          label: speakerOut.label || 'default',
        });
      }
      if (typeof navigator !== 'undefined') {
        const navAny = navigator as Navigator & {
          audioSession?: { type?: string };
        };
        if (navAny.audioSession) {
          try {
            navAny.audioSession.type = 'play-and-record';
          } catch {
            // Browser may lock audioSession
          }
        }
      }
    },
    [refreshAudioOutputs]
  );

  useEffect(() => {
    blockedUidsRef.current = blockedUids || new Set();
  }, [blockedUids]);

  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);

  useEffect(() => {
    activeGroupCallRef.current = activeGroupCall;
  }, [activeGroupCall]);

  useEffect(() => {
    lowBandwidthRef.current = lowBandwidthMode;
  }, [lowBandwidthMode]);

  // Listen to 1:1 calls involving the current user
  useEffect(() => {
    if (!enabled || !currentProfile) {
      if (!currentProfile) setCallHistory([]);
      return;
    }
    const q = query(
      collection(db, 'calls'),
      where('participantIds', 'array-contains', currentProfile.uid),
      orderBy('createdAt', 'desc'),
      limit(30)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as CallSession);
        setCallHistory(list);

        const ringingForMe = list.find(
          (c) =>
            c.calleeId === currentProfile.uid &&
            c.status === 'ringing' &&
            !blockedUidsRef.current.has(c.callerId)
        );
        if (ringingForMe && (!activeCallRef.current || activeCallRef.current.id !== ringingForMe.id)) {
          void handleIncomingCall(ringingForMe);
        } else if (!ringingForMe) {
          setIncomingCall(null);
        }
      },
      (error) => {
        if (!auth.currentUser) return;
        if (!isOfflineFirestoreError(error)) {
          handleFirestoreError(error, OperationType.LIST, 'calls');
        }
      }
    );
    return () => unsub();
  }, [currentProfile?.uid, enabled, handleIncomingCall]);

  // Listen to active group calls for this user
  useEffect(() => {
    if (!enabled || !currentProfile) {
      if (!currentProfile) setAvailableGroupCalls([]);
      return;
    }
    const q = query(
      collection(db, 'groupCalls'),
      where('participantIds', 'array-contains', currentProfile.uid),
      where('status', '==', 'active'),
      orderBy('createdAt', 'desc'),
      limit(15)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setAvailableGroupCalls(snap.docs.map((d) => d.data() as GroupCallSession));
      },
      (error) => {
        if (!auth.currentUser) return;
        if (!isOfflineFirestoreError(error)) {
          handleFirestoreError(error, OperationType.LIST, 'groupCalls');
        }
      }
    );
    return () => unsub();
  }, [currentProfile?.uid, enabled]);

  // Call duration timer when accepted or in active group call
  useEffect(() => {
    const active = activeCall?.status === 'accepted' || Boolean(activeGroupCall);
    if (!active) {
      setCallDurationSec(0);
      return;
    }
    const timer = setInterval(() => {
      setCallDurationSec((s) => s + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [activeCall?.status, activeGroupCall?.id]);

  const stopVideoFilterPipeline = useCallback(() => {
    if (filterRafRef.current) {
      cancelAnimationFrame(filterRafRef.current);
      filterRafRef.current = null;
    }
    if (filteredTrackRef.current) {
      filteredTrackRef.current.stop();
      filteredTrackRef.current = null;
    }
    if (filterVideoElRef.current) {
      filterVideoElRef.current.srcObject = null;
      filterVideoElRef.current.remove();
      filterVideoElRef.current = null;
    }
    filterCanvasRef.current = null;
  }, []);

  const cleanupPeer = useCallback(() => {
    if (ringTimeoutRef.current) {
      window.clearTimeout(ringTimeoutRef.current);
      ringTimeoutRef.current = null;
    }
    if (iceRestartTimerRef.current) {
      window.clearTimeout(iceRestartTimerRef.current);
      iceRestartTimerRef.current = null;
    }
    seenCallSignalKeysRef.current.clear();
    stopVideoFilterPipeline();
    candidateUnsubsRef.current.forEach((u) => u());
    candidateUnsubsRef.current = [];
    if (activeCallDocUnsubRef.current) {
      activeCallDocUnsubRef.current();
      activeCallDocUnsubRef.current = null;
    }
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
    if (rawVideoTrackRef.current) {
      rawVideoTrackRef.current.stop();
      rawVideoTrackRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    setLocalStream(null);
    setRemoteStream(null);
    setMicMuted(false);
    setCameraEnabled(true);
    setVideoFilterState('none');
  }, [stopVideoFilterPipeline]);

  const cleanupGroupMesh = useCallback(() => {
    stopVideoFilterPipeline();
    groupUnsubsRef.current.forEach((u) => u());
    groupUnsubsRef.current = [];
    Object.values(groupPeersRef.current).forEach((pc) => pc.close());
    groupPeersRef.current = {};
    seenGroupSignalIdsRef.current.clear();
    setGroupRemoteStreams({});
    if (rawVideoTrackRef.current) {
      rawVideoTrackRef.current.stop();
      rawVideoTrackRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    setLocalStream(null);
    setMicMuted(false);
    setCameraEnabled(true);
    setVideoFilterState('none');
  }, [stopVideoFilterPipeline]);

  // Recover active WebRTC ICE transport cleanly after Android backgrounding or brief network swap
  useEffect(() => {
    if (!enabled || !currentProfile?.uid || typeof window === 'undefined') return;
    const uid = currentProfile.uid;

    const handleResumeIceCheck = () => {
      if (document.hidden || !navigator.onLine) return;

      const pc = pcRef.current;
      const call = activeCallRef.current;
      if (
        pc &&
        call &&
        call.status === 'accepted' &&
        pc.signalingState !== 'closed' &&
        (pc.iceConnectionState === 'disconnected' || pc.iceConnectionState === 'failed')
      ) {
        const peerUid = call.callerId === uid ? call.calleeId : call.callerId;
        console.info('[WebRTC] Reprise au premier plan : redémarrage ICE sur appel actif', {
          callId: call.id,
          iceState: pc.iceConnectionState,
        });
        realtimeBus.ensureConnected(uid);
        void (async () => {
          try {
            pc.restartIce();
            const offer = await pc.createOffer({ iceRestart: true });
            await pc.setLocalDescription(offer);
            await realtimeBus.sendCallSignal({
              fromUid: uid,
              targetUid: peerUid,
              callId: call.id,
              signalType: 'renegotiate_offer',
              signalPayload: { type: offer.type, sdp: offer.sdp || '' },
            });
          } catch {
            // Non-fatal if peer closed simultaneously
          }
        })();
      }

      for (const groupPc of Object.values(groupPeersRef.current)) {
        if (
          groupPc.signalingState !== 'closed' &&
          (groupPc.iceConnectionState === 'disconnected' || groupPc.iceConnectionState === 'failed')
        ) {
          try {
            groupPc.restartIce();
          } catch {
            // Ignore
          }
        }
      }
    };

    window.addEventListener('online', handleResumeIceCheck);
    document.addEventListener('visibilitychange', handleResumeIceCheck);
    return () => {
      window.removeEventListener('online', handleResumeIceCheck);
      document.removeEventListener('visibilitychange', handleResumeIceCheck);
    };
  }, [enabled, currentProfile?.uid]);

  // Release camera/mic/peer connections cleanly if hook unmounts mid-call
  useEffect(() => {
    return () => {
      cleanupPeer();
      cleanupGroupMesh();
    };
  }, [cleanupPeer, cleanupGroupMesh]);

  const acquireMedia = async (callType: 'audio' | 'video', facing: 'user' | 'environment') => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("L'accès microphone/caméra n'est pas disponible dans ce navigateur.");
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        noiseSuppression: noiseReduction,
        echoCancellation: noiseReduction,
        autoGainControl: noiseReduction,
      },
      video: callType === 'video' ? { facingMode: facing } : false,
    });
    const vidTrack = stream.getVideoTracks()[0] || null;
    rawVideoTrackRef.current = vidTrack;
    localStreamRef.current = stream;
    setLocalStream(stream);
    setCameraEnabled(callType === 'video');
    setMicMuted(false);
    setVideoFilterState('none');
    return stream;
  };

  const replaceActiveVideoTrack = useCallback(async (nextTrack: MediaStreamTrack) => {
    if (pcRef.current) {
      const sender = pcRef.current.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) await sender.replaceTrack(nextTrack);
    }
    for (const pc of Object.values(groupPeersRef.current)) {
      const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) await sender.replaceTrack(nextTrack);
    }
    if (localStreamRef.current) {
      localStreamRef.current.getVideoTracks().forEach((t) => {
        localStreamRef.current?.removeTrack(t);
      });
      localStreamRef.current.addTrack(nextTrack);
      setLocalStream(new MediaStream(localStreamRef.current.getTracks()));
    }
  }, []);

  const setVideoFilter = useCallback(
    async (filter: CallVideoFilter) => {
      const rawTrack = rawVideoTrackRef.current;
      if (!rawTrack) {
        setVideoFilterState('none');
        return;
      }

      if (filter === 'none') {
        setVideoFilterState('none');
        stopVideoFilterPipeline();
        rawTrack.enabled = cameraEnabled;
        await replaceActiveVideoTrack(rawTrack).catch(() => {});
        return;
      }

      stopVideoFilterPipeline();

      try {
        const srcStream = new MediaStream([rawTrack]);
        const videoEl = document.createElement('video');
        videoEl.muted = true;
        videoEl.playsInline = true;
        videoEl.srcObject = srcStream;
        await videoEl.play().catch(() => {});
        filterVideoElRef.current = videoEl;

        const canvas = document.createElement('canvas');
        canvas.width = 480;
        canvas.height = 360;
        filterCanvasRef.current = canvas;
        const ctx = canvas.getContext('2d');
        if (!ctx || typeof canvas.captureStream !== 'function') {
          throw new Error('Filtre vidéo non supporté sur cet appareil.');
        }

        const filterCss =
          filter === 'soft'
            ? 'brightness(1.07) saturate(1.08) contrast(0.96)'
            : filter === 'warm'
            ? 'sepia(0.24) saturate(1.2) brightness(1.05)'
            : 'grayscale(1) contrast(1.16)';

        const drawFrame = () => {
          if (!filterCanvasRef.current || !filterVideoElRef.current) return;
          ctx.filter = filterCss;
          ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
          filterRafRef.current = requestAnimationFrame(drawFrame);
        };
        filterRafRef.current = requestAnimationFrame(drawFrame);

        const outStream = canvas.captureStream(24);
        const processedTrack = outStream.getVideoTracks()[0];
        if (!processedTrack) {
          throw new Error('Flux vidéo filtré indisponible.');
        }
        processedTrack.enabled = cameraEnabled;
        filteredTrackRef.current = processedTrack;
        await replaceActiveVideoTrack(processedTrack);
        setVideoFilterState(filter);
      } catch {
        stopVideoFilterPipeline();
        setVideoFilterState('none');
        rawTrack.enabled = cameraEnabled;
        await replaceActiveVideoTrack(rawTrack).catch(() => {});
        setCallError('Les filtres vidéo ne sont pas supportés sur cet appareil.');
      }
    },
    [cameraEnabled, replaceActiveVideoTrack, stopVideoFilterPipeline]
  );

  const toggleNoiseReduction = useCallback(async () => {
    const next = !noiseReduction;
    setNoiseReduction(next);
    if (!localStreamRef.current) return;
    for (const track of localStreamRef.current.getAudioTracks()) {
      await track
        .applyConstraints({
          noiseSuppression: next,
          echoCancellation: next,
          autoGainControl: next,
        })
        .catch(() => {});
    }
  }, [noiseReduction]);

  const toggleLowBandwidthMode = useCallback(async () => {
    const next = !lowBandwidthMode;
    setLowBandwidthMode(next);
    lowBandwidthRef.current = next;
    const allPcs: RTCPeerConnection[] = [
      ...(pcRef.current ? [pcRef.current] : []),
      ...Object.values(groupPeersRef.current),
    ];
    for (const pc of allPcs) {
      await applyVideoBitrateCap(pc, next);
    }
  }, [lowBandwidthMode]);

  const endCall = useCallback(async () => {
    const current = activeCallRef.current;
    cleanupPeer();
    setActiveCall(null);
    if (current && !['ended', 'declined', 'missed'].includes(current.status)) {
      try {
        await updateDoc(doc(db, 'calls', current.id), {
          status: 'ended',
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Ignore if already ended
      }
    }
  }, [cleanupPeer]);

  const declineCall = useCallback(async (call: CallSession) => {
    setIncomingCall(null);
    try {
      await updateDoc(doc(db, 'calls', call.id), {
        status: 'declined',
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Ignore
    }
  }, []);

  const startCall = useCallback(
    async (params: {
      conversationId: string;
      calleeId: string;
      calleeName: string;
      calleePhotoURL?: string;
      callType: 'audio' | 'video';
    }) => {
      if (!currentProfile) return;
      if (blockedUidsRef.current.has(params.calleeId)) {
        setCallError('Vous avez bloqué cet utilisateur. Débloquez-le pour l’appeler.');
        return;
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('prunelle:call-active'));
      }
      setCallError(null);
      try {
        console.info('[WebRTC] Démarrage appel sortant :', {
          calleeId: params.calleeId,
          callType: params.callType,
        });
        const [stream, iceConfig] = await Promise.all([
          acquireMedia(params.callType, 'user'),
          fetchIceConfiguration(),
        ]);
        void refreshAudioOutputs(speakerModeRef.current);
        setFacingMode('user');
        if (currentProfile.uid) {
          realtimeBus.ensureConnected(currentProfile.uid);
        }

        const pc = createSafePeerConnection(iceConfig);
        pcRef.current = pc;

        const remote = new MediaStream();
        setRemoteStream(remote);

        stream.getTracks().forEach((track) => {
          console.info('[WebRTC] Piste locale ajoutée (appelant) :', {
            kind: track.kind,
            enabled: track.enabled,
            readyState: track.readyState,
          });
          pc.addTrack(track, stream);
        });
        if (lowBandwidthRef.current) {
          void applyVideoBitrateCap(pc, true);
        }
        pc.ontrack = (event) => {
          const incomingTracks =
            event.streams[0]?.getTracks() || (event.track ? [event.track] : []);
          incomingTracks.forEach((track) => {
            if (track.kind === 'audio') track.enabled = true;
            if (!remote.getTracks().some((t) => t.id === track.id)) {
              remote.addTrack(track);
            }
          });
          console.info('[WebRTC] Piste distante reçue (appelant) :', {
            kind: event.track?.kind,
            streamCount: event.streams?.length || 0,
            totalRemoteTracks: remote.getTracks().length,
            audioTracks: remote.getAudioTracks().length,
          });
          setRemoteStream(new MediaStream(remote.getTracks()));
        };

        pc.onconnectionstatechange = () => {
          console.info('[WebRTC] État connexion Peer (appelant) :', pc.connectionState);
        };
        pc.onsignalingstatechange = () => {
          console.info('[WebRTC] État signalisation (appelant) :', pc.signalingState);
        };

        const callId = generateSafeId('call');
        const participantIds = [currentProfile.uid, params.calleeId];

        pc.oniceconnectionstatechange = () => {
          const state = pc.iceConnectionState;
          console.info('[WebRTC] État ICE (appelant) :', state);
          if (state === 'disconnected' || state === 'failed') {
            if (iceRestartTimerRef.current) window.clearTimeout(iceRestartTimerRef.current);
            iceRestartTimerRef.current = window.setTimeout(async () => {
              if (pcRef.current !== pc || pc.signalingState === 'closed') return;
              if (pc.iceConnectionState !== 'disconnected' && pc.iceConnectionState !== 'failed') return;
              try {
                pc.restartIce();
                const offer = await pc.createOffer({ iceRestart: true });
                await pc.setLocalDescription(offer);
                void realtimeBus.sendCallSignal({
                  fromUid: currentProfile.uid,
                  targetUid: params.calleeId,
                  callId,
                  signalType: 'renegotiate_offer',
                  signalPayload: { type: offer.type, sdp: offer.sdp || '' },
                });
              } catch {
                // Ignore transient ICE restart errors
              }
            }, state === 'failed' ? 150 : 1800);
          } else if (state === 'connected' || state === 'completed') {
            if (iceRestartTimerRef.current) {
              window.clearTimeout(iceRestartTimerRef.current);
              iceRestartTimerRef.current = null;
            }
          }
        };

        pc.onicecandidate = (event) => {
          if (event.candidate) {
            const candidateObj = {
              candidate: event.candidate.candidate,
              sdpMid: event.candidate.sdpMid || '',
              sdpMLineIndex: event.candidate.sdpMLineIndex ?? 0,
            };
            // Sub-20ms WebSocket fast path
            void realtimeBus.sendCallSignal({
              fromUid: currentProfile.uid,
              targetUid: params.calleeId,
              callId,
              signalType: 'ice',
              signalPayload: candidateObj,
            });
            // Durable Firestore fallback
            const candId = generateSafeId('ice');
            setDoc(doc(db, 'calls', callId, 'callerCandidates', candId), {
              senderId: currentProfile.uid,
              participantIds,
              ...candidateObj,
              createdAt: serverTimestamp(),
            }).catch(() => {});
          }
        };

        const unsubWsCallSig = realtimeBus.onCallSignal((sig) => {
          if (sig.callId !== callId || sig.fromUid !== params.calleeId) return;
          if (sig.signalType === 'ice' && sig.payload && typeof sig.payload === 'object') {
            const c = sig.payload as RTCIceCandidateInit;
            const key = `ice:${c.candidate || ''}`;
            if (!c.candidate || seenCallSignalKeysRef.current.has(key)) return;
            seenCallSignalKeysRef.current.add(key);
            pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
          } else if (sig.signalType === 'renegotiate_offer' && sig.payload) {
            void (async () => {
              try {
                await pc.setRemoteDescription(
                  new RTCSessionDescription(sig.payload as RTCSessionDescriptionInit)
                );
                const ans = await pc.createAnswer();
                await pc.setLocalDescription(ans);
                void realtimeBus.sendCallSignal({
                  fromUid: currentProfile.uid,
                  targetUid: params.calleeId,
                  callId,
                  signalType: 'renegotiate_answer',
                  signalPayload: { type: ans.type, sdp: ans.sdp || '' },
                });
              } catch {
                // Ignore race
              }
            })();
          } else if (sig.signalType === 'renegotiate_answer' && sig.payload) {
            if (pc.signalingState === 'have-local-offer') {
              pc.setRemoteDescription(
                new RTCSessionDescription(sig.payload as RTCSessionDescriptionInit)
              ).catch(() => {});
            }
          }
        });
        candidateUnsubsRef.current.push(unsubWsCallSig);

        const offerDescription = await pc.createOffer();
        await pc.setLocalDescription(offerDescription);

        const callPayload: Record<string, unknown> = {
          id: callId,
          conversationId: params.conversationId,
          callerId: currentProfile.uid,
          callerName: currentProfile.displayName,
          calleeId: params.calleeId,
          calleeName: params.calleeName,
          participantIds,
          callType: params.callType,
          status: 'ringing',
          offer: {
            type: offerDescription.type,
            sdp: offerDescription.sdp || '',
          },
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (currentProfile.photoURL) callPayload.callerPhotoURL = currentProfile.photoURL;
        if (params.calleePhotoURL) callPayload.calleePhotoURL = params.calleePhotoURL;

        await setDoc(doc(db, 'calls', callId), callPayload);

        void emitNotificationToUser({
          recipientId: params.calleeId,
          senderId: currentProfile.uid,
          senderName: currentProfile.displayName,
          senderPhotoURL: currentProfile.photoURL,
          type: 'incoming_call',
          title:
            params.callType === 'video'
              ? `Appel vidéo entrant · ${currentProfile.displayName}`
              : `Appel audio entrant · ${currentProfile.displayName}`,
          body: 'Touchez pour répondre ou consulter PRUNELLE.',
          targetSection: 'calls',
          targetId: callId,
          dedupeKey: `call_ring_${callId}`,
        });

        ringTimeoutRef.current = window.setTimeout(async () => {
          const cur = activeCallRef.current;
          if (!cur || cur.id !== callId || cur.status !== 'ringing') return;
          try {
            await updateDoc(doc(db, 'calls', callId), {
              status: 'missed',
              updatedAt: serverTimestamp(),
            });
            void emitNotificationToUser({
              recipientId: params.calleeId,
              senderId: currentProfile.uid,
              senderName: currentProfile.displayName,
              senderPhotoURL: currentProfile.photoURL,
              type: 'missed_call',
              title: `Appel manqué · ${currentProfile.displayName}`,
              body: `Vous avez manqué un appel ${
                params.callType === 'video' ? 'vidéo' : 'audio'
              }.`,
              targetSection: 'calls',
              targetId: callId,
              dedupeKey: `call_missed_${callId}`,
            });
          } catch {
            // Ignore
          }
        }, 38_000);

        setActiveCall({
          ...(callPayload as unknown as CallSession),
          createdAt: new Date(),
          updatedAt: new Date(),
        });

        const unsubCallDoc = onSnapshot(doc(db, 'calls', callId), async (snapshot) => {
          const data = snapshot.data() as CallSession | undefined;
          if (!data) return;
          setActiveCall(data);

          if (data.status === 'accepted' && ringTimeoutRef.current) {
            window.clearTimeout(ringTimeoutRef.current);
            ringTimeoutRef.current = null;
          }
          if (data.answer && pc.currentRemoteDescription === null) {
            try {
              await pc.setRemoteDescription(
                new RTCSessionDescription(data.answer as RTCSessionDescriptionInit)
              );
            } catch {
              // Ignore race or invalid remote answer
            }
          }
          if (['ended', 'declined', 'missed'].includes(data.status)) {
            cleanupPeer();
            setActiveCall(null);
          }
        });
        activeCallDocUnsubRef.current = unsubCallDoc;

        const unsubCalleeIce = onSnapshot(
          query(
            collection(db, 'calls', callId, 'calleeCandidates'),
            where('participantIds', 'array-contains', currentProfile.uid)
          ),
          (snap) => {
            snap.docChanges().forEach((change) => {
              if (change.type === 'added') {
                const c = change.doc.data();
                if (typeof c?.candidate !== 'string' || !c.candidate) return;
                try {
                  pc.addIceCandidate(
                    new RTCIceCandidate({
                      candidate: c.candidate,
                      sdpMid: c.sdpMid,
                      sdpMLineIndex: c.sdpMLineIndex,
                    })
                  ).catch(() => {});
                } catch {
                  // Ignore malformed ICE candidate
                }
              }
            });
          }
        );
        candidateUnsubsRef.current.push(unsubCalleeIce);
      } catch (err) {
        cleanupPeer();
        setActiveCall(null);
        setCallError(err instanceof Error ? err.message : "Impossible de démarrer l'appel.");
      }
    },
    [currentProfile, cleanupPeer]
  );

  const acceptCall = useCallback(
    async (call: CallSession) => {
      if (!currentProfile) return;
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('prunelle:call-active'));
      }
      setCallError(null);
      setIncomingCall(null);
      try {
        console.info('[WebRTC] Acceptation appel entrant :', {
          callId: call.id,
          callerId: call.callerId,
          callType: call.callType,
        });
        const [stream, iceConfig] = await Promise.all([
          acquireMedia(call.callType, 'user'),
          fetchIceConfiguration(),
        ]);
        void refreshAudioOutputs(speakerModeRef.current);
        setFacingMode('user');
        if (currentProfile.uid) {
          realtimeBus.ensureConnected(currentProfile.uid);
        }

        const pc = createSafePeerConnection(iceConfig);
        pcRef.current = pc;

        const remote = new MediaStream();
        setRemoteStream(remote);

        stream.getTracks().forEach((track) => {
          console.info('[WebRTC] Piste locale ajoutée (destinataire) :', {
            kind: track.kind,
            enabled: track.enabled,
            readyState: track.readyState,
          });
          pc.addTrack(track, stream);
        });
        if (lowBandwidthRef.current) {
          void applyVideoBitrateCap(pc, true);
        }
        pc.ontrack = (event) => {
          const incomingTracks =
            event.streams[0]?.getTracks() || (event.track ? [event.track] : []);
          incomingTracks.forEach((track) => {
            if (track.kind === 'audio') track.enabled = true;
            if (!remote.getTracks().some((t) => t.id === track.id)) {
              remote.addTrack(track);
            }
          });
          console.info('[WebRTC] Piste distante reçue (destinataire) :', {
            kind: event.track?.kind,
            streamCount: event.streams?.length || 0,
            totalRemoteTracks: remote.getTracks().length,
            audioTracks: remote.getAudioTracks().length,
          });
          setRemoteStream(new MediaStream(remote.getTracks()));
        };

        pc.onconnectionstatechange = () => {
          console.info('[WebRTC] État connexion Peer (destinataire) :', pc.connectionState);
        };
        pc.onsignalingstatechange = () => {
          console.info('[WebRTC] État signalisation (destinataire) :', pc.signalingState);
        };

        pc.oniceconnectionstatechange = () => {
          const state = pc.iceConnectionState;
          console.info('[WebRTC] État ICE (destinataire) :', state);
          if (state === 'disconnected' || state === 'failed') {
            if (iceRestartTimerRef.current) window.clearTimeout(iceRestartTimerRef.current);
            iceRestartTimerRef.current = window.setTimeout(async () => {
              if (pcRef.current !== pc || pc.signalingState === 'closed') return;
              if (pc.iceConnectionState !== 'disconnected' && pc.iceConnectionState !== 'failed') return;
              try {
                pc.restartIce();
                const offer = await pc.createOffer({ iceRestart: true });
                await pc.setLocalDescription(offer);
                void realtimeBus.sendCallSignal({
                  fromUid: currentProfile.uid,
                  targetUid: call.callerId,
                  callId: call.id,
                  signalType: 'renegotiate_offer',
                  signalPayload: { type: offer.type, sdp: offer.sdp || '' },
                });
              } catch {
                // Ignore transient ICE restart errors
              }
            }, state === 'failed' ? 150 : 1800);
          } else if (state === 'connected' || state === 'completed') {
            if (iceRestartTimerRef.current) {
              window.clearTimeout(iceRestartTimerRef.current);
              iceRestartTimerRef.current = null;
            }
          }
        };

        pc.onicecandidate = (event) => {
          if (event.candidate) {
            const candidateObj = {
              candidate: event.candidate.candidate,
              sdpMid: event.candidate.sdpMid || '',
              sdpMLineIndex: event.candidate.sdpMLineIndex ?? 0,
            };
            void realtimeBus.sendCallSignal({
              fromUid: currentProfile.uid,
              targetUid: call.callerId,
              callId: call.id,
              signalType: 'ice',
              signalPayload: candidateObj,
            });
            const candId = generateSafeId('ice');
            setDoc(doc(db, 'calls', call.id, 'calleeCandidates', candId), {
              senderId: currentProfile.uid,
              participantIds: call.participantIds,
              ...candidateObj,
              createdAt: serverTimestamp(),
            }).catch(() => {});
          }
        };

        const unsubWsCallSig = realtimeBus.onCallSignal((sig) => {
          if (sig.callId !== call.id || sig.fromUid !== call.callerId) return;
          if (sig.signalType === 'ice' && sig.payload && typeof sig.payload === 'object') {
            const c = sig.payload as RTCIceCandidateInit;
            const key = `ice:${c.candidate || ''}`;
            if (!c.candidate || seenCallSignalKeysRef.current.has(key)) return;
            seenCallSignalKeysRef.current.add(key);
            pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
          } else if (sig.signalType === 'renegotiate_offer' && sig.payload) {
            void (async () => {
              try {
                await pc.setRemoteDescription(
                  new RTCSessionDescription(sig.payload as RTCSessionDescriptionInit)
                );
                const ans = await pc.createAnswer();
                await pc.setLocalDescription(ans);
                void realtimeBus.sendCallSignal({
                  fromUid: currentProfile.uid,
                  targetUid: call.callerId,
                  callId: call.id,
                  signalType: 'renegotiate_answer',
                  signalPayload: { type: ans.type, sdp: ans.sdp || '' },
                });
              } catch {
                // Ignore race
              }
            })();
          } else if (sig.signalType === 'renegotiate_answer' && sig.payload) {
            if (pc.signalingState === 'have-local-offer') {
              pc.setRemoteDescription(
                new RTCSessionDescription(sig.payload as RTCSessionDescriptionInit)
              ).catch(() => {});
            }
          }
        });
        candidateUnsubsRef.current.push(unsubWsCallSig);

        if (call.offer) {
          await pc.setRemoteDescription(
            new RTCSessionDescription(call.offer as RTCSessionDescriptionInit)
          );
        }
        const answerDescription = await pc.createAnswer();
        await pc.setLocalDescription(answerDescription);

        await updateDoc(doc(db, 'calls', call.id), {
          answer: {
            type: answerDescription.type,
            sdp: answerDescription.sdp || '',
          },
          status: 'accepted',
          updatedAt: serverTimestamp(),
        });

        setActiveCall({ ...call, status: 'accepted' });

        const unsubCallDoc = onSnapshot(doc(db, 'calls', call.id), (snapshot) => {
          const data = snapshot.data() as CallSession | undefined;
          if (!data) return;
          setActiveCall(data);
          if (['ended', 'declined', 'missed'].includes(data.status)) {
            cleanupPeer();
            setActiveCall(null);
          }
        });
        activeCallDocUnsubRef.current = unsubCallDoc;

        const unsubCallerIce = onSnapshot(
          query(
            collection(db, 'calls', call.id, 'callerCandidates'),
            where('participantIds', 'array-contains', currentProfile.uid)
          ),
          (snap) => {
            snap.docChanges().forEach((change) => {
              if (change.type === 'added') {
                const c = change.doc.data();
                if (typeof c?.candidate !== 'string' || !c.candidate) return;
                try {
                  pc.addIceCandidate(
                    new RTCIceCandidate({
                      candidate: c.candidate,
                      sdpMid: c.sdpMid,
                      sdpMLineIndex: c.sdpMLineIndex,
                    })
                  ).catch(() => {});
                } catch {
                  // Ignore malformed ICE candidate
                }
              }
            });
          }
        );
        candidateUnsubsRef.current.push(unsubCallerIce);
      } catch (err) {
        cleanupPeer();
        setActiveCall(null);
        setCallError(err instanceof Error ? err.message : "Impossible de répondre à l'appel.");
      }
    },
    [currentProfile, cleanupPeer]
  );

  // Multi-participant Group WebRTC Mesh
  const ensureGroupPeerConnection = useCallback(
    async (call: GroupCallSession, remoteUid: string, shouldOffer: boolean) => {
      if (!currentProfile || !localStreamRef.current) return null;
      if (groupPeersRef.current[remoteUid]) return groupPeersRef.current[remoteUid];

      const iceConfig = await fetchIceConfiguration();
      const pc = createSafePeerConnection(iceConfig);
      groupPeersRef.current[remoteUid] = pc;

      localStreamRef.current.getTracks().forEach((track) => {
        if (localStreamRef.current) pc.addTrack(track, localStreamRef.current);
      });
      if (lowBandwidthRef.current) {
        void applyVideoBitrateCap(pc, true);
      }

      const remoteStreamForPeer = new MediaStream();
      pc.ontrack = (ev) => {
        const tracks = ev.streams[0]?.getTracks() || (ev.track ? [ev.track] : []);
        tracks.forEach((t) => {
          if (t.kind === 'audio') t.enabled = true;
          if (!remoteStreamForPeer.getTracks().some((cur) => cur.id === t.id)) {
            remoteStreamForPeer.addTrack(t);
          }
        });
        setGroupRemoteStreams((prev) => ({
          ...prev,
          [remoteUid]: new MediaStream(remoteStreamForPeer.getTracks()),
        }));
      };

      pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState === 'failed') {
          try {
            pc.restartIce();
          } catch {
            // Ignore
          }
        }
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          const candJson = ev.candidate.toJSON();
          realtimeBus.sendGroupSignal({
            groupCallId: call.id,
            uid: currentProfile.uid,
            targetUid: remoteUid,
            signalType: 'candidate',
            signalPayload: candJson,
          });
          const sigId = generateSafeId('gsig');
          void setDoc(doc(db, 'groupCalls', call.id, 'signals', sigId), {
            id: sigId,
            callId: call.id,
            participantIds: call.participantIds,
            fromUid: currentProfile.uid,
            toUid: remoteUid,
            signalType: 'candidate',
            payload: JSON.stringify(candJson),
            createdAt: serverTimestamp(),
          }).catch(() => {});
        }
      };

      if (shouldOffer) {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        realtimeBus.sendGroupSignal({
          groupCallId: call.id,
          uid: currentProfile.uid,
          targetUid: remoteUid,
          signalType: 'offer',
          signalPayload: offer,
        });
        const sigId = generateSafeId('gsig');
        await setDoc(doc(db, 'groupCalls', call.id, 'signals', sigId), {
          id: sigId,
          callId: call.id,
          participantIds: call.participantIds,
          fromUid: currentProfile.uid,
          toUid: remoteUid,
          signalType: 'offer',
          payload: JSON.stringify(offer),
          createdAt: serverTimestamp(),
        });
      }

      return pc;
    },
    [currentProfile]
  );

  const joinGroupCall = useCallback(
    async (groupCall: GroupCallSession) => {
      if (!currentProfile) return;
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('prunelle:call-active'));
      }
      setCallError(null);
      try {
        await acquireMedia(groupCall.callType, 'user');
        setActiveGroupCall(groupCall);
        realtimeBus.ensureConnected(currentProfile.uid);
        const unsubRoomJoin = realtimeBus.joinGroupCall(groupCall.id);
        groupUnsubsRef.current.push(unsubRoomJoin);

        const unsubWsGroup = realtimeBus.onGroupSignal((sig) => {
          if (sig.groupCallId !== groupCall.id || sig.uid === currentProfile.uid) return;
          if (sig.toUid && sig.toUid !== currentProfile.uid) return;
          void (async () => {
            try {
              const cur = activeGroupCallRef.current || groupCall;
              const parsed = sig.signalPayload as RTCSessionDescriptionInit | RTCIceCandidateInit;
              if (!parsed) return;
              if (sig.signalType === 'offer') {
                const pc = await ensureGroupPeerConnection(cur, sig.uid, false);
                if (!pc || pc.signalingState !== 'stable') return;
                await pc.setRemoteDescription(
                  new RTCSessionDescription(parsed as RTCSessionDescriptionInit)
                );
                const answer = await pc.createAnswer();
                await pc.setLocalDescription(answer);
                realtimeBus.sendGroupSignal({
                  groupCallId: groupCall.id,
                  uid: currentProfile.uid,
                  targetUid: sig.uid,
                  signalType: 'answer',
                  signalPayload: answer,
                });
              } else if (sig.signalType === 'answer') {
                const pc = groupPeersRef.current[sig.uid];
                if (pc && pc.signalingState === 'have-local-offer') {
                  await pc.setRemoteDescription(
                    new RTCSessionDescription(parsed as RTCSessionDescriptionInit)
                  );
                }
              } else if (sig.signalType === 'candidate') {
                const pc = groupPeersRef.current[sig.uid];
                if (pc) {
                  await pc.addIceCandidate(new RTCIceCandidate(parsed as RTCIceCandidateInit)).catch(() => {});
                }
              }
            } catch {
              // Ignore malformed or out-of-order group WebRTC signal
            }
          })();
        });
        groupUnsubsRef.current.push(unsubWsGroup);

        await updateDoc(doc(db, 'groupCalls', groupCall.id), {
          activeUids: arrayUnion(currentProfile.uid),
          updatedAt: serverTimestamp(),
        }).catch(() => {});

        const unsubDoc = onSnapshot(doc(db, 'groupCalls', groupCall.id), (snap) => {
          const data = snap.data() as GroupCallSession | undefined;
          if (!data || data.status === 'ended') {
            cleanupGroupMesh();
            setActiveGroupCall(null);
            return;
          }
          setActiveGroupCall(data);
          // Connect with active peers where currentProfile.uid < peerUid
          for (const peerUid of data.activeUids || []) {
            if (peerUid === currentProfile.uid) continue;
            if (!groupPeersRef.current[peerUid] && currentProfile.uid < peerUid) {
              void ensureGroupPeerConnection(data, peerUid, true);
            }
          }
        });
        groupUnsubsRef.current.push(unsubDoc);

        const sigQ = query(
          collection(db, 'groupCalls', groupCall.id, 'signals'),
          where('participantIds', 'array-contains', currentProfile.uid),
          orderBy('createdAt', 'asc'),
          limit(100)
        );
        const unsubSignals = onSnapshot(sigQ, (snap) => {
          snap.docChanges().forEach((change) => {
            if (change.type !== 'added') return;
            const sig = change.doc.data() as GroupCallSignal;
            if (sig.toUid !== currentProfile.uid) return;
            if (seenGroupSignalIdsRef.current.has(sig.id)) return;
            seenGroupSignalIdsRef.current.add(sig.id);

            void (async () => {
              try {
                const cur = activeGroupCallRef.current || groupCall;
                const parsed = JSON.parse(sig.payload);
                if (!parsed || typeof parsed !== 'object') return;
                if (sig.signalType === 'offer') {
                  const pc = await ensureGroupPeerConnection(cur, sig.fromUid, false);
                  if (!pc) return;
                  await pc.setRemoteDescription(new RTCSessionDescription(parsed));
                  const answer = await pc.createAnswer();
                  await pc.setLocalDescription(answer);
                  const ansId = generateSafeId('gsig');
                  await setDoc(doc(db, 'groupCalls', groupCall.id, 'signals', ansId), {
                    id: ansId,
                    callId: groupCall.id,
                    participantIds: cur.participantIds,
                    fromUid: currentProfile.uid,
                    toUid: sig.fromUid,
                    signalType: 'answer',
                    payload: JSON.stringify(answer),
                    createdAt: serverTimestamp(),
                  });
                } else if (sig.signalType === 'answer') {
                  const pc = groupPeersRef.current[sig.fromUid];
                  if (pc && pc.signalingState === 'have-local-offer') {
                    await pc.setRemoteDescription(new RTCSessionDescription(parsed));
                  }
                } else if (sig.signalType === 'candidate') {
                  const pc = groupPeersRef.current[sig.fromUid];
                  if (pc) {
                    await pc.addIceCandidate(new RTCIceCandidate(parsed)).catch(() => {});
                  }
                }
              } catch {
                // Ignore corrupted/stale Firestore group signal
              }
            })();
          });
        });
        groupUnsubsRef.current.push(unsubSignals);
      } catch (err) {
        cleanupGroupMesh();
        setActiveGroupCall(null);
        setCallError(
          err instanceof Error ? err.message : "Impossible de rejoindre l'appel de groupe."
        );
      }
    },
    [currentProfile, cleanupGroupMesh, ensureGroupPeerConnection]
  );

  const startGroupCall = useCallback(
    async (params: {
      conversationId: string;
      title: string;
      participantIds: string[];
      callType: 'audio' | 'video';
    }) => {
      if (!currentProfile) return;
      setCallError(null);
      const callId = generateSafeId('gcall');
      const participantIds = Array.from(
        new Set([currentProfile.uid, ...params.participantIds])
      ).slice(0, 8);
      const session: Record<string, unknown> = {
        id: callId,
        conversationId: params.conversationId,
        title: params.title.slice(0, 80) || 'Appel de groupe PRUNELLE',
        hostId: currentProfile.uid,
        hostName: currentProfile.displayName,
        participantIds,
        activeUids: [currentProfile.uid],
        callType: params.callType,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      try {
        await setDoc(doc(db, 'groupCalls', callId), session);
        await joinGroupCall({
          ...(session as unknown as GroupCallSession),
          createdAt: new Date(),
          updatedAt: new Date(),
        });
      } catch (err) {
        setCallError(
          err instanceof Error ? err.message : "Impossible de lancer l'appel de groupe."
        );
      }
    },
    [currentProfile, joinGroupCall]
  );

  const leaveGroupCall = useCallback(async () => {
    const cur = activeGroupCallRef.current;
    cleanupGroupMesh();
    setActiveGroupCall(null);
    if (!cur || !currentProfile) return;
    try {
      const remaining = (cur.activeUids || []).filter((id) => id !== currentProfile.uid);
      await updateDoc(doc(db, 'groupCalls', cur.id), {
        activeUids: arrayRemove(currentProfile.uid),
        status: cur.hostId === currentProfile.uid || remaining.length === 0 ? 'ended' : 'active',
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Ignore
    }
  }, [cleanupGroupMesh, currentProfile]);

  const toggleMic = useCallback(() => {
    if (!localStreamRef.current) return;
    const nextMuted = !micMuted;
    localStreamRef.current.getAudioTracks().forEach((t) => {
      t.enabled = !nextMuted;
    });
    setMicMuted(nextMuted);
  }, [micMuted]);

  const toggleCamera = useCallback(() => {
    if (!localStreamRef.current) return;
    const nextEnabled = !cameraEnabled;
    localStreamRef.current.getVideoTracks().forEach((t) => {
      t.enabled = nextEnabled;
    });
    if (rawVideoTrackRef.current) rawVideoTrackRef.current.enabled = nextEnabled;
    setCameraEnabled(nextEnabled);
  }, [cameraEnabled]);

  const switchCamera = useCallback(async () => {
    if (!localStreamRef.current) return;
    const nextFacing = facingMode === 'user' ? 'environment' : 'user';
    try {
      const newStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: nextFacing },
      });
      const newVideoTrack = newStream.getVideoTracks()[0];
      if (!newVideoTrack) return;

      const oldRaw = rawVideoTrackRef.current;
      rawVideoTrackRef.current = newVideoTrack;
      if (oldRaw) oldRaw.stop();

      if (videoFilter !== 'none') {
        setFacingMode(nextFacing);
        await setVideoFilter(videoFilter);
      } else {
        await replaceActiveVideoTrack(newVideoTrack);
        setFacingMode(nextFacing);
      }
    } catch {
      setCallError('Impossible de basculer de caméra sur cet appareil.');
    }
  }, [facingMode, videoFilter, setVideoFilter, replaceActiveVideoTrack]);

  const clearCallError = useCallback(() => setCallError(null), []);

  return {
    activeCall,
    incomingCall,
    callHistory,
    availableGroupCalls,
    activeGroupCall,
    groupRemoteStreams,
    localStream,
    remoteStream,
    micMuted,
    cameraEnabled,
    facingMode,
    noiseReduction,
    videoFilter,
    lowBandwidthMode,
    audioOutputs,
    selectedOutputDeviceId,
    speakerMode,
    callDurationSec,
    callError,
    clearCallError,
    startCall,
    acceptCall,
    declineCall,
    endCall,
    startGroupCall,
    joinGroupCall,
    leaveGroupCall,
    toggleMic,
    toggleCamera,
    switchCamera,
    toggleNoiseReduction,
    setVideoFilter,
    toggleLowBandwidthMode,
    setAudioOutputDevice,
    toggleSpeakerMode,
    refreshAudioOutputs,
    handleIncomingCall,
  };
}
