import type { Timestamp } from 'firebase/firestore';

export type AppSection =
  | 'chats'
  | 'contacts'
  | 'statuses'
  | 'channels'
  | 'calls'
  | 'lia'
  | 'profile'
  | 'settings'
  | 'vision'
  | 'vault'
  | 'updates';

export type SettingsSubSection =
  | 'hub'
  | 'compte'
  | 'confidentialite'
  | 'securite'
  | 'notifications'
  | 'fonds'
  | 'apparence'
  | 'langue'
  | 'stockage'
  | 'lia_offline'
  | 'aide';

export type AppLanguage = 'fr' | 'en';

export type ThemeMode = 'light' | 'dark' | 'system';

export type FontPreference = 'sans' | 'editorial' | 'modern' | 'rounded';

export type AccentTheme = 'plum' | 'emerald' | 'sapphire' | 'amber' | 'rose';

export type PhotoVisibility = 'everyone' | 'contacts' | 'nobody';

export type ContactPolicy = 'everyone' | 'approval' | 'nobody';

export type AuthMethod = 'phone' | 'email' | 'google';

export type AvatarMediaType = 'image' | 'video' | 'gif' | 'ai';

export type ProfileEffectType =
  | 'none'
  | 'aurora-halo'
  | 'chrome-shimmer'
  | 'starlight'
  | 'plum-glow';

export type AnimatedProfileVisibility = 'everyone' | 'contacts' | 'nobody';

export interface UserPublicProfile {
  uid: string;
  displayName: string;
  handle: string;
  bio?: string;
  customStatus?: string;
  photoURL?: string;
  avatarType?: AvatarMediaType;
  animatedAvatarUrl?: string;
  coverUrl?: string;
  coverPreset?: string;
  profileColor?: string;
  profileEffect?: ProfileEffectType;
  animatedProfileVisibility?: AnimatedProfileVisibility;
  animationsEnabled?: boolean;
  birthMonthDay?: string; // "MM-DD" or ""
  showBirthday: boolean;
  isDiscoverable: boolean;
  isInvisible?: boolean;
  photoVisibility?: PhotoVisibility;
  contactPolicy?: ContactPolicy;
  screenshotNotify?: boolean;
  hideNotifPreview?: boolean;
  defaultDisappearingSeconds?: number;
  showLastSeen: boolean;
  readReceipts: boolean;
  online: boolean;
  lastSeen?: Timestamp | Date | null;
  themePreference?: ThemeMode;
  fontPreference?: FontPreference;
  accentTheme?: AccentTheme;
  wallpaperPreference?: string;
  appBackgroundWallpaper?: string;
  verifiedBadge?: boolean;
  verifiedRole?: string;
  e2eePublicKey?: string;
  lastBirthdayGreetedDate?: string;
  createdAt: Timestamp | Date;
  updatedAt: Timestamp | Date;
}

export interface UserPrivateInfo {
  uid: string;
  email?: string;
  phoneNumber?: string;
  phoneHash?: string;
  birthDate: string; // "YYYY-MM-DD"
  authMethod: AuthMethod;
  updatedAt: Timestamp | Date;
}

export interface SavedContactItem {
  id: string;
  ownerId: string;
  contactUid: string;
  displayName: string;
  handle: string;
  photoURL?: string;
  phoneMasked?: string;
  createdAt: Timestamp | Date;
  updatedAt: Timestamp | Date;
}

export interface BlockedUserItem {
  id: string;
  ownerId: string;
  displayName: string;
  handle: string;
  photoURL?: string;
  createdAt: Timestamp | Date;
}

export interface UserSticker {
  id: string;
  ownerId: string;
  name: string;
  imageUrl: string;
  createdAt: Timestamp | Date;
}

export type MessageType =
  | 'text'
  | 'voice'
  | 'image'
  | 'video'
  | 'document'
  | 'sticker'
  | 'animated_emoji'
  | 'birthday'
  | 'poll'
  | 'event'
  | 'album'
  | 'system';

export interface AnimatedEmojiItem {
  id: string;
  ownerId: string;
  name: string;
  format: 'lottie' | 'sprite';
  payload: string;
  cols?: number;
  rows?: number;
  fps?: number;
  isPublic: boolean;
  createdAt: Timestamp | Date;
}

export interface Conversation {
  id: string;
  type: 'direct' | 'group' | 'saved';
  title?: string;
  photoURL?: string;
  participantIds: string[];
  participantNames?: Record<string, string>;
  adminIds?: string[];
  createdBy: string;
  wallpaper?: string;
  accentColor?: string;
  disappearingSeconds?: number;
  e2eeEnabled?: boolean;
  archivedBy?: string[];
  lastMessageText?: string;
  lastMessageType?: MessageType;
  lastMessageSenderId?: string;
  lastMessageAt?: Timestamp | Date | null;
  createdAt: Timestamp | Date;
  updatedAt: Timestamp | Date;
}

export interface ChatFavoritePrefs {
  ownerId: string;
  favoriteIds: string[];
  dismissedAutoIds: string[];
  interactionCounts: Record<string, number>;
  updatedAt: Timestamp | Date;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  participantIds: string[];
  senderId: string;
  senderName: string;
  senderPhotoURL?: string;
  type: MessageType;
  text: string;
  encrypted?: boolean;
  iv?: string;
  ephemeralExpiresAt?: Timestamp | Date | null;
  transcript?: string;
  pollId?: string;
  eventId?: string;
  albumId?: string;
  mediaUrl?: string;
  mediaName?: string;
  mediaMimeType?: string;
  mediaSize?: number;
  voiceDuration?: number;
  replyToId?: string;
  replyToText?: string;
  replyToSenderName?: string;
  reactions: Record<string, string>;
  deliveredTo: string[];
  readBy: string[];
  edited: boolean;
  deleted: boolean;
  createdAt: Timestamp | Date;
  updatedAt: Timestamp | Date;
  pendingOffline?: boolean;
  outboxStatus?: 'pending' | 'sending' | 'failed';
  outboxError?: string;
}

export interface OutboxMessage {
  localId: string;
  conversationId: string;
  participantIds: string[];
  senderId: string;
  senderName: string;
  senderPhotoURL?: string;
  type: MessageType;
  text: string;
  mediaUrl?: string;
  mediaName?: string;
  mediaMimeType?: string;
  mediaSize?: number;
  voiceDuration?: number;
  replyToId?: string;
  replyToText?: string;
  replyToSenderName?: string;
  queuedAt: number;
  status?: 'pending' | 'sending' | 'failed';
  errorMessage?: string;
  localBlobKey?: string;
  retryCount?: number;
  nextRetryAt?: number;
}

export interface StatusMusicTrack {
  trackId: string;
  title: string;
  artist: string;
  coverUrl?: string;
  previewUrl: string;
}

export interface StatusAnimatedSticker {
  token: string;
  label: string;
  position: 'top' | 'center' | 'bottom';
}

export interface StatusItem {
  id: string;
  authorId: string;
  authorName: string;
  authorPhotoURL?: string;
  mediaType: 'image' | 'video' | 'text';
  mediaUrl?: string;
  caption: string;
  backgroundColor?: string;
  musicTrack?: StatusMusicTrack;
  animatedSticker?: StatusAnimatedSticker;
  audience: 'public' | 'selected';
  allowedViewerIds?: string[];
  reactions: Record<string, string>;
  viewerIds: string[];
  expiresAt: Timestamp | Date;
  createdAt: Timestamp | Date;
  updatedAt: Timestamp | Date;
}

export interface Channel {
  id: string;
  name: string;
  handle?: string;
  description: string;
  photoURL?: string;
  ownerId: string;
  ownerName: string;
  isPublic: boolean;
  verified?: boolean;
  subscriberCount: number;
  createdAt: Timestamp | Date;
  updatedAt: Timestamp | Date;
}

export interface ChannelSubscriber {
  uid: string;
  channelId: string;
  channelOwnerId?: string;
  subscriberName?: string;
  subscriberPhotoURL?: string;
  joinedAt: Timestamp | Date;
}

export interface ChannelPost {
  id: string;
  channelId: string;
  authorId: string;
  authorName: string;
  isPublic: boolean;
  text: string;
  mediaUrl?: string;
  mediaType: 'none' | 'image' | 'video';
  reactions: Record<string, string>;
  scheduledFor?: Timestamp | Date | null;
  published?: boolean;
  createdAt: Timestamp | Date;
  updatedAt: Timestamp | Date;
}

export interface ChannelStatus {
  id: string;
  channelId: string;
  channelName: string;
  authorId: string;
  authorName: string;
  isPublic: boolean;
  mediaType: 'image' | 'video' | 'text';
  mediaUrl?: string;
  caption: string;
  backgroundColor?: string;
  viewerIds: string[];
  viewCount: number;
  reactions: Record<string, string>;
  expiresAt: Timestamp | Date;
  createdAt: Timestamp | Date;
  updatedAt: Timestamp | Date;
}

export interface ChannelJoinRequest {
  id: string;
  channelId: string;
  channelOwnerId: string;
  requesterId: string;
  requesterName: string;
  requesterPhotoURL?: string;
  status: 'pending' | 'approved' | 'declined';
  createdAt: Timestamp | Date;
  updatedAt: Timestamp | Date;
}

export interface ChannelPoll {
  id: string;
  channelId: string;
  authorId: string;
  isPublic: boolean;
  question: string;
  options: string[];
  votes: Record<string, number>;
  closed: boolean;
  createdAt: Timestamp | Date;
  updatedAt: Timestamp | Date;
}

export interface ChannelReportItem {
  id: string;
  channelId: string;
  channelName: string;
  reporterId: string;
  reason: string;
  status: 'open' | 'reviewed';
  createdAt: Timestamp | Date;
}

export interface ConnectedDevice {
  id: string;
  uid: string;
  deviceName: string;
  platform: string;
  userAgent: string;
  revoked: boolean;
  lastActiveAt: Timestamp | Date;
  createdAt: Timestamp | Date;
}

export interface VaultItem {
  id: string;
  ownerId: string;
  category: 'photo' | 'document' | 'voice' | 'note' | 'private';
  title: string;
  text?: string;
  mediaUrl?: string;
  mediaMimeType?: string;
  mediaName?: string;
  locked: boolean;
  tags?: string[];
  createdAt: Timestamp | Date;
  updatedAt: Timestamp | Date;
}

export interface ScheduledMessageItem {
  id: string;
  ownerId: string;
  conversationId: string;
  conversationTitle?: string;
  participantIds: string[];
  text: string;
  encrypted?: boolean;
  iv?: string;
  scheduledFor: Timestamp | Date;
  scheduledAtIso?: string;
  timezone?: string;
  deliveredMessageId?: string;
  status: 'pending' | 'sent' | 'cancelled';
  sentAt?: Timestamp | Date;
  createdAt: Timestamp | Date;
  updatedAt: Timestamp | Date;
}

export interface ChatPoll {
  id: string;
  conversationId: string;
  participantIds: string[];
  creatorId: string;
  creatorName: string;
  question: string;
  options: string[];
  votes: Record<string, number>;
  closed: boolean;
  createdAt: Timestamp | Date;
  updatedAt: Timestamp | Date;
}

export interface ChatEvent {
  id: string;
  conversationId: string;
  participantIds: string[];
  creatorId: string;
  creatorName: string;
  title: string;
  description?: string;
  eventDate: string;
  location?: string;
  rsvp: Record<string, 'going' | 'maybe' | 'declined'>;
  createdAt: Timestamp | Date;
  updatedAt: Timestamp | Date;
}

export interface ChatAlbumPhoto {
  id: string;
  url: string;
  addedBy: string;
  addedByName: string;
  caption?: string;
  addedAt: number;
}

export interface ChatAlbum {
  id: string;
  conversationId: string;
  participantIds: string[];
  creatorId: string;
  creatorName: string;
  title: string;
  photos: ChatAlbumPhoto[];
  createdAt: Timestamp | Date;
  updatedAt: Timestamp | Date;
}

export interface ContactRequestItem {
  id: string;
  senderId: string;
  senderName: string;
  senderPhotoURL?: string;
  recipientId: string;
  recipientName: string;
  message?: string;
  status: 'pending' | 'approved' | 'declined';
  createdAt: Timestamp | Date;
  updatedAt: Timestamp | Date;
}

export interface VerificationRequestItem {
  id: string;
  uid: string;
  displayName: string;
  handle: string;
  roleTitle: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewedBy?: string;
  createdAt: Timestamp | Date;
  updatedAt: Timestamp | Date;
}

export type CallMode = 'audio' | 'video';

export interface CallSession {
  id: string;
  conversationId: string;
  callerId: string;
  callerName: string;
  callerPhotoURL?: string;
  calleeId: string;
  calleeName: string;
  calleePhotoURL?: string;
  participantIds: string[];
  callType: 'audio' | 'video';
  status: 'ringing' | 'accepted' | 'declined' | 'ended' | 'missed';
  offer?: { type: string; sdp: string };
  answer?: { type: string; sdp: string };
  createdAt: Timestamp | Date;
  updatedAt: Timestamp | Date;
}

export interface GroupCallSession {
  id: string;
  conversationId: string;
  title: string;
  hostId: string;
  hostName: string;
  participantIds: string[];
  activeUids: string[];
  callType: 'audio' | 'video';
  status: 'active' | 'ended';
  createdAt: Timestamp | Date;
  updatedAt: Timestamp | Date;
}

export interface GroupCallSignal {
  id: string;
  callId: string;
  participantIds: string[];
  fromUid: string;
  toUid: string;
  signalType: 'offer' | 'answer' | 'candidate';
  payload: string;
  createdAt: Timestamp | Date;
}

export type LiaVoiceName = 'Kore' | 'Zephyr' | 'Puck' | 'Charon' | 'Fenrir';

export type LiaAvatarPersona = 'female' | 'male';

export type LiaExpression =
  | 'neutral'
  | 'happy'
  | 'teasing'
  | 'empathetic'
  | 'thinking'
  | 'listening'
  | 'explaining'
  | 'surprised';

export type LiaBanterLevel = 'doux' | 'taquin' | 'sans_filtre';

export type LiaBoardSubject =
  | 'biologie'
  | 'physique'
  | 'chimie'
  | 'maths'
  | 'geographie'
  | 'histoire'
  | 'informatique'
  | 'autre';

export type LiaBoardComplexity = 'simple' | 'standard' | 'detaille';

export interface LiaVectorShape {
  id: string;
  kind: 'rect' | 'circle' | 'ellipse' | 'line' | 'arrow' | 'path' | 'polygon' | 'text';
  stepIndex?: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rx?: number;
  cx?: number;
  cy?: number;
  r?: number;
  ry?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  points?: string;
  d?: string;
  text?: string;
  label?: string;
  hotspotId?: string;
  fontSize?: number;
  fontWeight?: 'normal' | 'semibold' | 'bold';
  textAnchor?: 'start' | 'middle' | 'end';
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  dashed?: boolean;
  opacity?: number;
  animatedFlow?: boolean;
}

export interface LiaBoardHotspot {
  id: string;
  number: number;
  stepIndex: number;
  label: string;
  xPct: number;
  yPct: number;
  shortRole: string;
  explanation: string;
  accentColor?: string;
}

export interface LiaBoardStep {
  stepIndex: number;
  title: string;
  spokenText: string;
  keyFact?: string;
  focusHotspotIds: string[];
  highlightShapeIds: string[];
}

export interface LiaBoardPayload {
  boardId: string;
  cacheKey: string;
  topic: string;
  title: string;
  subject: LiaBoardSubject;
  complexity: LiaBoardComplexity;
  summary: string;
  detectedLevel?: string;
  imageCaption?: string;
  concreteExample?: string;
  visualMode: 'diagram' | 'hybrid';
  imagePrompt?: string;
  imageDataUrl?: string;
  viewBoxWidth: number;
  viewBoxHeight: number;
  canvasBg: string;
  shapes: LiaVectorShape[];
  hotspots: LiaBoardHotspot[];
  steps: LiaBoardStep[];
  scientificNote?: string;
  pedagogicalCheck?: {
    relevant: boolean;
    verifiedSubject: string;
    confidence: number;
    checksPassed: string[];
  };
  createdAtMs?: number;
}

export interface LiaMessage {
  id: string;
  ownerId: string;
  role: 'user' | 'assistant';
  text: string;
  messageType?: 'text' | 'voice';
  audioUrl?: string;
  audioMimeType?: string;
  voiceName?: LiaVoiceName;
  voiceDuration?: number;
  speechStyle?: string;
  imageUrl?: string;
  svgArt?: string;
  board?: LiaBoardPayload;
  createdAt: Timestamp | Date;
}

export interface StickerPrefs {
  ownerId: string;
  recentIds: string[];
  favoriteIds: string[];
  updatedAt: Timestamp | Date;
}

export interface VisionSceneItem {
  timestamp: string;
  title: string;
  visualNotes: string;
  movementNotes?: string;
  transitionNotes: string;
}

export interface BluwUpObservableErrorItem {
  timestamp: string;
  category: string;
  severity: 'mineure' | 'modérée' | 'majeure';
  description: string;
  fixSuggestion: string;
}

export interface PrunelleVisionReport {
  title: string;
  sourceLabel: string;
  analysisCoverage?: 'full_video_audio' | 'direct_video_stream' | 'keyframes_visual_only';
  contextAndTopic?: string;
  overallScore: number;
  summary: string;
  strengths: string[];
  weaknesses: string[];
  observableErrors?: BluwUpObservableErrorItem[];
  scenes: VisionSceneItem[];
  pacingAndEditing: string;
  visualQuality: string;
  hookAnalysis: string;
  improvements: string[];
  suggestedHashtags: string[];
  conclusion: string;
  limitationsNote?: string;
}

export interface PrunelleVisionAnalysis {
  id: string;
  ownerId: string;
  sourceType: 'upload' | 'link';
  sourceLabel: string;
  title: string;
  overallScore: number;
  summary: string;
  reportJson: string;
  createdAt: Timestamp | Date;
}

export type UserMemoryType = 'preference' | 'fact' | 'habit' | 'goal' | 'relationship';
export type UserMemorySource = 'text' | 'voice' | 'manual' | 'migrated';

export interface LiaMemoryItem {
  id: string;
  ownerId: string;
  category: string;
  fact: string;
  memoryType?: UserMemoryType;
  importance?: number; // 1..5
  tags?: string[];
  source?: UserMemorySource;
  lastRecalledAt?: Timestamp | Date;
  createdAt: Timestamp | Date;
  updatedAt?: Timestamp | Date;
}

export type UserMemoryItem = LiaMemoryItem;

export type LiaCompanionTone = 'auto' | 'pote' | 'taquin' | 'pose';

export interface LiaCompanionPrefs {
  ownerId: string;
  memoryConsent: boolean;
  consentAsked: boolean;
  preferredNickname: string;
  toneStyle: LiaCompanionTone;
  allowPlayfulTeasing: boolean;
  banterLevel?: LiaBanterLevel;
  honestAdvice: boolean;
  avatarGender?: LiaAvatarPersona;
  personaChosen?: boolean;
  voiceName?: LiaVoiceName;
  lowRamMode?: boolean;
  updatedAt: Timestamp | Date;
}

export interface LiaVideoScene {
  sceneNumber: number;
  durationSec: number;
  title: string;
  narration: string;
  cameraMotion: 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right' | 'drift';
  palette: [string, string, string];
  svgScene: string;
}

export interface LiaVideoStoryboard {
  title: string;
  aspectRatio: '16:9' | '9:16';
  totalDurationSec: number;
  styleSummary: string;
  scenes: LiaVideoScene[];
}

export interface LiaVideoItem {
  id: string;
  ownerId: string;
  prompt: string;
  aspectRatio: '16:9' | '9:16';
  durationSec: number;
  title: string;
  storyboardJson: string;
  createdAt: Timestamp | Date;
}

export type NotificationEventType =
  | 'message'
  | 'voice'
  | 'incoming_call'
  | 'missed_call'
  | 'channel_subscriber'
  | 'status_reaction'
  | 'status_reply'
  | 'channel_post'
  | 'channel_status'
  | 'birthday'
  | 'contact_request'
  | 'security_alert'
  | 'account_activity';

export interface NotificationPreferences {
  enabled: boolean;
  messages: boolean;
  voice: boolean;
  calls: boolean;
  channels: boolean;
  statuses: boolean;
  birthdays: boolean;
  activity: boolean;
  soundEnabled: boolean;
}

export interface AppNotificationItem {
  id: string;
  recipientId: string;
  senderId: string;
  senderName: string;
  senderPhotoURL?: string;
  type: NotificationEventType;
  title: string;
  body: string;
  targetSection?: AppSection;
  targetId?: string;
  read: boolean;
  createdAt: Timestamp | Date;
}

export type BirthdayAnimationStyle =
  | 'balloons'
  | 'confetti'
  | 'cake_candles'
  | 'luminous_stars'
  | 'fireworks'
  | 'gifts'
  | 'gold_shimmer'
  | 'flowers'
  | 'sparkling_lights'
  | 'modern_3d_festive';

export type LiaEngineMode = 'online' | 'offline' | 'auto';

export type LiaOfflineBackend = 'android_llama_cpp' | 'wasm_wllama' | 'unavailable';

export type LiaOfflineModelStatus =
  | 'unavailable'
  | 'downloading'
  | 'paused'
  | 'verifying'
  | 'downloaded'
  | 'ready'
  | 'error';

export type LiaOfflineModelId =
  | 'qwen2.5-0.5b-instruct-q4_k_m'
  | 'qwen2.5-1.5b-instruct-q4_k_m'
  | 'qwen3-1.7b-q4_k_m'
  | 'qwen2.5-3b-instruct-q4_k_m';

export interface LiaOfflineModelSpec {
  id: LiaOfflineModelId;
  name: string;
  shortName: string;
  quant: string;
  sizeBytes: number;
  sizeLabel: string;
  minFreeRamMb: number;
  recommendedTotalRamMb: number;
  minStorageFreeMb: number;
  hfRepo: string;
  hfFilename: string;
  downloadUrl: string;
  sha256: string;
  licenseId: string;
  licenseNote: string;
  commercialAllowed: boolean;
  wasmSafe: boolean;
  androidRecommended: boolean;
  isDefaultGalaxyA32: boolean;
  contextLength: number;
  descriptionFr: string;
  tags: string[];
}

export interface LiaOfflineModelLocalState {
  modelId: LiaOfflineModelId;
  status: LiaOfflineModelStatus;
  downloadedBytes: number;
  totalBytes: number;
  progressPct: number;
  speedBps: number;
  verifiedSha256?: string;
  remoteSha256?: string;
  updateAvailable?: boolean;
  errorMessage?: string;
  localPathOrKey?: string;
  updatedAt: number;
}

export type LiaKnowledgePackId =
  | 'francais'
  | 'mathematiques'
  | 'sciences'
  | 'informatique'
  | 'culture_generale'
  | 'histoire_geographie'
  | 'langues';

export interface LiaKnowledgeChunk {
  id: string;
  packId: LiaKnowledgePackId;
  title: string;
  keywords: string[];
  content: string;
}

export interface LiaKnowledgePackMeta {
  id: LiaKnowledgePackId;
  title: string;
  subtitle: string;
  categoryEmoji: string;
  estimatedBytes: number;
  chunkCount: number;
  version: string;
  descriptionFr: string;
}

export interface LiaKnowledgePackBundle extends LiaKnowledgePackMeta {
  sha256: string;
  chunks: LiaKnowledgeChunk[];
}

export interface LiaKnowledgePackLocalState {
  packId: LiaKnowledgePackId;
  installed: boolean;
  downloading: boolean;
  progressPct: number;
  sizeBytes: number;
  version: string;
  sha256?: string;
  updatedAt: number;
  error?: string;
}

export interface LiaOfflineDeviceCapabilities {
  platform: 'android' | 'web';
  isNativeAndroid: boolean;
  nativeLlamaCompiled: boolean;
  backend: LiaOfflineBackend;
  totalRamMb: number;
  availableRamMb: number;
  lowMemoryThresholdMb: number;
  cpuCores: number;
  storageFreeMb: number;
  storageTotalMb: number;
  isGalaxyA32Tier: boolean;
  recommendedModelId: LiaOfflineModelId;
  offlineTtsAvailable: boolean;
  offlineTtsVoicesCount: number;
  offlineSttAvailable: boolean;
  frenchVoicePackInstalled: boolean;
}

export interface LiaOfflineEncryptedMemoryItem {
  id: string;
  category: string;
  fact: string;
  memoryType: UserMemoryType;
  importance: number;
  source: 'offline_text' | 'offline_voice' | 'manual';
  createdAt: number;
  updatedAt: number;
  recalledCount: number;
}

export interface LiaOfflineInferenceMetrics {
  backend: LiaOfflineBackend;
  modelId: LiaOfflineModelId;
  tokensGenerated: number;
  elapsedMs: number;
  tokensPerSec: number;
  ragChunksUsed: number;
  memoriesUsed: number;
}

