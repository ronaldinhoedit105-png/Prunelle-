import type {
  LiaKnowledgePackId,
  LiaKnowledgePackMeta,
  LiaOfflineModelId,
  LiaOfflineModelSpec,
} from '../types/prunelle';

export const LIA_OFFLINE_MODELS: ReadonlyArray<LiaOfflineModelSpec> = [
  {
    id: 'qwen2.5-0.5b-instruct-q4_k_m',
    name: 'Qwen 2.5 · 0.5B Instruct (Q4_K_M)',
    shortName: 'Qwen2.5 0.5B',
    quant: 'Q4_K_M',
    sizeBytes: 491_400_032,
    sizeLabel: '469 Mo',
    minFreeRamMb: 750,
    recommendedTotalRamMb: 3072,
    minStorageFreeMb: 900,
    hfRepo: 'Qwen/Qwen2.5-0.5B-Instruct-GGUF',
    hfFilename: 'qwen2.5-0.5b-instruct-q4_k_m.gguf',
    downloadUrl:
      'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf',
    sha256: '74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db',
    licenseId: 'Apache-2.0',
    licenseNote: 'Licence Apache-2.0 · Usage personnel et commercial libre.',
    commercialAllowed: true,
    wasmSafe: true,
    androidRecommended: true,
    isDefaultGalaxyA32: false,
    contextLength: 2048,
    descriptionFr:
      'Ultra léger et rapide. Idéal pour téléphones 3 à 4 Go RAM, mode économie mémoire ou navigateur WebAssembly.',
    tags: ['3–4 Go RAM', 'Ultra rapide', 'Navigateur + Android', 'Apache-2.0'],
  },
  {
    id: 'qwen2.5-1.5b-instruct-q4_k_m',
    name: 'Qwen 2.5 · 1.5B Instruct (Q4_K_M)',
    shortName: 'Qwen2.5 1.5B',
    quant: 'Q4_K_M',
    sizeBytes: 1_117_320_736,
    sizeLabel: '1,04 Go',
    minFreeRamMb: 1450,
    recommendedTotalRamMb: 6144,
    minStorageFreeMb: 1800,
    hfRepo: 'Qwen/Qwen2.5-1.5B-Instruct-GGUF',
    hfFilename: 'qwen2.5-1.5b-instruct-q4_k_m.gguf',
    downloadUrl:
      'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf',
    sha256: '6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e',
    licenseId: 'Apache-2.0',
    licenseNote: 'Licence Apache-2.0 · Usage personnel et commercial libre.',
    commercialAllowed: true,
    wasmSafe: true,
    androidRecommended: true,
    isDefaultGalaxyA32: true,
    contextLength: 2048,
    descriptionFr:
      'Modèle recommandé par défaut pour Samsung Galaxy A32 4G (6 Go RAM) : excellent français, logique solide et bonne autonomie.',
    tags: ['Recommandé Galaxy A32', '6 Go RAM', 'Français fluide', 'Apache-2.0'],
  },
  {
    id: 'qwen3-1.7b-q4_k_m',
    name: 'Qwen 3 · 1.7B (Q4_K_M)',
    shortName: 'Qwen3 1.7B',
    quant: 'Q4_K_M',
    sizeBytes: 1_107_409_472,
    sizeLabel: '1,03 Go',
    minFreeRamMb: 1600,
    recommendedTotalRamMb: 6144,
    minStorageFreeMb: 1800,
    hfRepo: 'unsloth/Qwen3-1.7B-GGUF',
    hfFilename: 'Qwen3-1.7B-Q4_K_M.gguf',
    downloadUrl:
      'https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q4_K_M.gguf',
    sha256: 'b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897',
    licenseId: 'Apache-2.0',
    licenseNote: 'Licence Apache-2.0 · Usage personnel et commercial libre.',
    commercialAllowed: true,
    wasmSafe: true,
    androidRecommended: true,
    isDefaultGalaxyA32: false,
    contextLength: 2048,
    descriptionFr:
      'Génération Qwen3 compacte avec raisonnement amélioré en maths, sciences et informatique, tout en restant sous 1,1 Go.',
    tags: ['Raisonnement avancé', '6 Go RAM', 'Apache-2.0'],
  },
  {
    id: 'qwen2.5-3b-instruct-q4_k_m',
    name: 'Qwen 2.5 · 3B Instruct (Q4_K_M)',
    shortName: 'Qwen2.5 3B',
    quant: 'Q4_K_M',
    sizeBytes: 2_104_932_768,
    sizeLabel: '1,96 Go',
    minFreeRamMb: 2600,
    recommendedTotalRamMb: 6144,
    minStorageFreeMb: 3000,
    hfRepo: 'Qwen/Qwen2.5-3B-Instruct-GGUF',
    hfFilename: 'qwen2.5-3b-instruct-q4_k_m.gguf',
    downloadUrl:
      'https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf',
    sha256: '626b4a6678b86442240e33df819e00132d3ba7dddfe1cdc4fbb18e0a9615c62d',
    licenseId: 'Qwen Research License',
    licenseNote:
      'Licence Qwen Research uniquement (usage non commercial). Recommandé sur Android natif (APK) avec ≥ 2,6 Go de RAM libre.',
    commercialAllowed: false,
    wasmSafe: false,
    androidRecommended: true,
    isDefaultGalaxyA32: false,
    contextLength: 2048,
    descriptionFr:
      'Rédaction très nuancée et culture approfondie. Plus lourd (1,96 Go) : réservé aux smartphones 6–8 Go RAM avec applications fermées.',
    tags: ['Haute précision', 'Android natif', 'Non commercial'],
  },
];

export const DEFAULT_OFFLINE_MODEL_ID: LiaOfflineModelId = 'qwen2.5-1.5b-instruct-q4_k_m';

export const LIA_KNOWLEDGE_PACKS_META: ReadonlyArray<LiaKnowledgePackMeta> = [
  {
    id: 'francais',
    title: 'Français',
    subtitle: 'Orthographe, grammaire, conjugaison, rédaction et stylistique',
    categoryEmoji: '📘',
    estimatedBytes: 18_500,
    chunkCount: 6,
    version: '1.0.0',
    descriptionFr:
      'Accords des participes passés, temps composés, connecteurs logiques, dissertation, lettre formelle et figures de style.',
  },
  {
    id: 'mathematiques',
    title: 'Mathématiques',
    subtitle: 'Algèbre, géométrie, probabilités, fonctions et trigonométrie',
    categoryEmoji: '📐',
    estimatedBytes: 18_200,
    chunkCount: 6,
    version: '1.0.0',
    descriptionFr:
      'Équations du 1er et 2e degré, Pythagore, Thalès, dérivées usuelles, pourcentages et probabilités.',
  },
  {
    id: 'sciences',
    title: 'Sciences',
    subtitle: 'Physique, chimie, biologie, SVT et démarche scientifique',
    categoryEmoji: '🔬',
    estimatedBytes: 18_400,
    chunkCount: 6,
    version: '1.0.0',
    descriptionFr:
      'Lois de Newton, électricité (U=RI), tableau périodique, cellule, génétique, photosynthèse et énergie.',
  },
  {
    id: 'informatique',
    title: 'Informatique',
    subtitle: 'Algorithmique, Python, JavaScript, Web, réseaux et sécurité',
    categoryEmoji: '💻',
    estimatedBytes: 18_600,
    chunkCount: 6,
    version: '1.0.0',
    descriptionFr:
      'Complexité algorithmique, structures de données, bases SQL/HTTP/TCP-IP, bonnes pratiques cybersécurité et IA locale.',
  },
  {
    id: 'culture_generale',
    title: 'Culture générale',
    subtitle: 'Philosophie, arts, institutions, méthodologie et esprit critique',
    categoryEmoji: '🌍',
    estimatedBytes: 17_900,
    chunkCount: 6,
    version: '1.0.0',
    descriptionFr:
      'Grands courants philosophiques, institutions internationales (ONU, UA, UE), architecture, littérature et logique argumentative.',
  },
  {
    id: 'histoire_geographie',
    title: 'Histoire & Géographie',
    subtitle: 'Afrique & RDC, monde contemporain, repères climatiques et cartes',
    categoryEmoji: '🗺️',
    estimatedBytes: 18_800,
    chunkCount: 6,
    version: '1.0.0',
    descriptionFr:
      'Civilisations africaines, histoire contemporaine de la RDC et du monde, zones climatiques, fleuves et géopolitique.',
  },
  {
    id: 'langues',
    title: 'Langues',
    subtitle: 'Anglais courant, lingala, swahili, espagnol et traduction',
    categoryEmoji: '🗣️',
    estimatedBytes: 18_300,
    chunkCount: 6,
    version: '1.0.0',
    descriptionFr:
      'Temps anglais essentiels, faux-amis, expressions utiles en lingala, swahili et espagnol, et méthode de traduction fidèle.',
  },
];

export function getOfflineModelSpec(modelId: string): LiaOfflineModelSpec | undefined {
  return LIA_OFFLINE_MODELS.find((m) => m.id === modelId);
}

export function getKnowledgePackMeta(packId: string): LiaKnowledgePackMeta | undefined {
  return LIA_KNOWLEDGE_PACKS_META.find((p) => p.id === packId);
}

export function isValidKnowledgePackId(packId: string): packId is LiaKnowledgePackId {
  return LIA_KNOWLEDGE_PACKS_META.some((p) => p.id === packId);
}

export function recommendModelForDevice(totalRamMb: number, availableRamMb: number): LiaOfflineModelId {
  if (totalRamMb <= 4200 || (availableRamMb > 0 && availableRamMb < 1300)) {
    return 'qwen2.5-0.5b-instruct-q4_k_m';
  }
  return 'qwen2.5-1.5b-instruct-q4_k_m';
}

export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 o';
  if (bytes < 1024) return `${Math.round(bytes)} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} Go`;
}
