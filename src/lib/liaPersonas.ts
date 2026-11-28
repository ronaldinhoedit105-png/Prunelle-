import type {
  LiaAvatarPersona,
  LiaBanterLevel,
  LiaCompanionPrefs,
  LiaExpression,
  LiaVoiceName,
} from '../types/prunelle';
import type { LiaFocusPhase } from '../components/lia/LiaFocusParticles3D';

export const BANTER_LEVEL_OPTIONS: ReadonlyArray<{
  id: LiaBanterLevel;
  label: string;
  desc: string;
}> = [
  {
    id: 'doux',
    label: 'Doux',
    desc: 'Humour bienveillant sans vannes piquantes',
  },
  {
    id: 'taquin',
    label: 'Taquin',
    desc: 'Piques gentilles, vannes et répartie complice',
  },
  {
    id: 'sans_filtre',
    label: 'Meilleur pote cash',
    desc: 'Vrai pote taquin, petites insultes affectueuses et franchise directe',
  },
];

export interface LiaVoiceOption {
  id: LiaVoiceName;
  label: string;
  shortName: string;
  gender: LiaAvatarPersona;
  styleLabel: string;
}

export const LIA_VOICES: ReadonlyArray<LiaVoiceOption> = [
  {
    id: 'Kore',
    label: 'Clara (Voix féminine)',
    shortName: 'Clara',
    gender: 'female',
    styleLabel: 'Douce, vive & chaleureuse',
  },
  {
    id: 'Zephyr',
    label: 'Élise (Voix féminine)',
    shortName: 'Élise',
    gender: 'female',
    styleLabel: 'Claire, expressive & complice',
  },
  {
    id: 'Puck',
    label: 'Léo (Voix masculine)',
    shortName: 'Léo',
    gender: 'male',
    styleLabel: 'Dynamique, drôle & naturel',
  },
  {
    id: 'Charon',
    label: 'Thomas (Voix masculine)',
    shortName: 'Thomas',
    gender: 'male',
    styleLabel: 'Posé, confiant & profond',
  },
  {
    id: 'Fenrir',
    label: 'Marc (Voix masculine)',
    shortName: 'Marc',
    gender: 'male',
    styleLabel: 'Calme, chaleureux & enveloppant',
  },
];

export interface LiaPersonaProfile {
  id: LiaAvatarPersona;
  title: string;
  shortName: string;
  tagline: string;
  description: string;
  defaultVoice: LiaVoiceName;
  accentHex: string;
  glowHex: string;
  badgeBgClass: string;
}

export const LIA_PERSONAS: Record<LiaAvatarPersona, LiaPersonaProfile> = {
  female: {
    id: 'female',
    title: 'LIA Fille',
    shortName: 'LIA',
    tagline: 'Complice, expressive & naturelle',
    description:
      'Robot 3D lumineux et chaleureux aux expressions faciales animées, voix féminine expressive, humour vif et écoute attentive.',
    defaultVoice: 'Kore',
    accentHex: '#DF7AC8',
    glowHex: '#58D6FF',
    badgeBgClass: 'bg-[#6B2D5C] text-white',
  },
  male: {
    id: 'male',
    title: 'LIA Garçon',
    shortName: 'LIA · Léo',
    tagline: 'Direct, chaleureux & fiable',
    description:
      'Robot 3D dynamique et spontané aux expressions faciales animées, voix masculine chaleureuse et répartie amicale.',
    defaultVoice: 'Puck',
    accentHex: '#3B82F6',
    glowHex: '#38E8FF',
    badgeBgClass: 'bg-[#1E4B8F] text-white',
  },
};

export function getDefaultVoiceForPersona(persona: LiaAvatarPersona): LiaVoiceName {
  return LIA_PERSONAS[persona].defaultVoice;
}

export function isVoiceMatchingPersona(voice: LiaVoiceName, persona: LiaAvatarPersona): boolean {
  const found = LIA_VOICES.find((v) => v.id === voice);
  return found ? found.gender === persona : true;
}

export function normalizeCompanionPrefs(
  raw?: Partial<Omit<LiaCompanionPrefs, 'ownerId' | 'updatedAt'>> | null,
  fallbackVoice?: LiaVoiceName
): Omit<LiaCompanionPrefs, 'ownerId' | 'updatedAt'> {
  const avatarGender: LiaAvatarPersona = raw?.avatarGender === 'male' ? 'male' : 'female';
  const defaultVoice = getDefaultVoiceForPersona(avatarGender);
  const candidateVoice = raw?.voiceName || fallbackVoice;
  const validVoice =
    candidateVoice && LIA_VOICES.some((v) => v.id === candidateVoice)
      ? candidateVoice
      : defaultVoice;

  const allowTeasing = raw?.allowPlayfulTeasing !== false;
  const banterLevel: LiaBanterLevel =
    raw?.banterLevel === 'doux' || raw?.banterLevel === 'taquin' || raw?.banterLevel === 'sans_filtre'
      ? raw.banterLevel
      : allowTeasing
      ? 'taquin'
      : 'doux';

  return {
    memoryConsent: Boolean(raw?.memoryConsent),
    consentAsked: Boolean(raw?.consentAsked),
    preferredNickname: typeof raw?.preferredNickname === 'string' ? raw.preferredNickname.slice(0, 40) : '',
    toneStyle:
      raw?.toneStyle === 'pote' || raw?.toneStyle === 'taquin' || raw?.toneStyle === 'pose'
        ? raw.toneStyle
        : 'auto',
    allowPlayfulTeasing: allowTeasing,
    banterLevel,
    honestAdvice: raw?.honestAdvice !== false,
    avatarGender,
    personaChosen: Boolean(raw?.personaChosen),
    voiceName: validVoice,
    lowRamMode: Boolean(raw?.lowRamMode),
  };
}

export function detectConversationExpression(
  text: string,
  phase: LiaFocusPhase,
  isExplaining = false
): LiaExpression {
  if (phase === 'listening') return 'listening';
  if (phase === 'generating') return 'thinking';

  const t = (text || '').toLowerCase();
  if (!t.trim()) return isExplaining && phase === 'speaking' ? 'explaining' : 'neutral';

  if (
    /[😜😉😏😂🤣]|\b(haha|mdr|ptdr|taquin|blague|sarcasme|sérieux là|génie|flemmard|avoue)\b/.test(
      t
    )
  ) {
    return 'teasing';
  }
  if (
    /\b(triste|désolé|courage|difficile|stress|angoisse|mal|soutien|comprends|respire|calme|pleur|solitude|peur|blessé|inquiet|désolée)\b/.test(
      t
    )
  ) {
    return 'empathetic';
  }
  if (
    /\b(wahou|incroyable|sérieusement|énorme|dingue)\b|!{2,}/.test(t)
  ) {
    return 'surprised';
  }
  if (
    isExplaining ||
    /\b(étape|schéma|parce que|c'est-à-dire|fonctionne|exemple|d'abord|ensuite|donc|concrètement)\b/.test(
      t
    )
  ) {
    if (phase === 'speaking') return 'explaining';
  }
  if (
    /[😊😄🎉✨❤️]|\b(génial|super|bravo|cool|top|content|heureux|heureuse|carrément|j'adore|nickel)\b/.test(
      t
    )
  ) {
    return 'happy';
  }

  return phase === 'speaking' ? 'happy' : 'neutral';
}

export function broadcastLiaPrefsUpdated(
  uid: string,
  prefs: Omit<LiaCompanionPrefs, 'ownerId' | 'updatedAt'>
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`prunelle_lia_voice_${uid}`, prefs.voiceName || getDefaultVoiceForPersona(prefs.avatarGender || 'female'));
  } catch {
    // Ignore storage error
  }
  window.dispatchEvent(
    new CustomEvent('prunelle:lia-prefs-updated', {
      detail: { uid, prefs },
    })
  );
}
