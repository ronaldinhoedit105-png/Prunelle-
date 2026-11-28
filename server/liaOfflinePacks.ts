import crypto from 'crypto';
import type {
  LiaKnowledgeChunk,
  LiaKnowledgePackBundle,
  LiaKnowledgePackId,
} from '../src/types/prunelle.ts';
import { LIA_KNOWLEDGE_PACKS_META } from '../src/lib/liaOfflineCatalog.ts';

const PACK_CHUNKS: Record<LiaKnowledgePackId, LiaKnowledgeChunk[]> = {
  francais: [
    {
      id: 'fr_pp',
      packId: 'francais',
      title: 'Accord du participe passé (être, avoir, pronominaux)',
      keywords: ['participe', 'passe', 'accord', 'avoir', 'etre', 'cod', 'pronominal', 'orthographe'],
      content:
        "Avec l'auxiliaire être, le participe passé s'accorde en genre et en nombre avec le sujet (ex: Elles sont parties). Avec avoir, il s'accorde uniquement avec le COD si celui-ci est placé avant le verbe (ex: Les lettres que j'ai écrites ; mais J'ai écrit des lettres). Avec un verbe pronominal réfléchi ou réciproque (se laver, se parler), le pronom réfléchi suit la règle d'avoir : on cherche le COD (ex: Elles se sont lavées [COD=se avant], mais Elles se sont lavé les mains [COD=les mains après], Elles se sont parlé [COI, pas d'accord]).",
    },
    {
      id: 'fr_temps',
      packId: 'francais',
      title: 'Valeurs des temps de l’indicatif et du subjonctif',
      keywords: ['imparfait', 'passe', 'simple', 'compose', 'subjonctif', 'conditionnel', 'conjugaison'],
      content:
        "À l'indicatif, l'imparfait exprime une action durable, une habitude ou une description en arrière-plan ; le passé simple (récit littéraire) ou le passé composé (récit courant) exprime une action ponctuelle et achevée. Le plus-que-parfait marque l'antériorité par rapport à un temps du passé. Le subjonctif s'emploie après les verbes de volonté, de doute, d'émotion ou de nécessité (il faut que tu viennes, je doute qu'il sache). Le conditionnel exprime une hypothèse (si + imparfait → conditionnel présent), un souhait ou une politesse.",
    },
    {
      id: 'fr_homophones',
      packId: 'francais',
      title: 'Homophones grammaticaux fréquents',
      keywords: ['homophone', 'a', 'ou', 'et', 'est', 'ce', 'se', 'ces', 'ses', 'leur', 'leurs', 'tout'],
      content:
        "Astuces fiables : remplacer 'a' par 'avait' (verbe avoir) vs 'à' (préposition). 'Ou' (choix = ou bien) vs 'où' (lieu/temps). 'Ce' (déterminant devant nom : ce livre, ou pronom : ce que) vs 'se' (devant un verbe pronominal : il se lève). 'Ces' (démonstratif : ces jours-là) vs 'ses' (possessif : les siens). 'Leur' devant un verbe est pronom personnel invariable (je leur parle) ; devant un nom, il s'accorde au pluriel si chaque possesseur en a plusieurs ou s'il y a plusieurs objets (leurs projets).",
    },
    {
      id: 'fr_connecteurs',
      packId: 'francais',
      title: 'Connecteurs logiques pour rédiger et argumenter',
      keywords: ['connecteur', 'dissertation', 'argument', 'redaction', 'cause', 'consequence', 'opposition'],
      content:
        "Addition : de plus, en outre, par ailleurs. Opposition / concession : cependant, toutefois, néanmoins, bien que (+ subjonctif), en revanche. Cause : car, parce que, puisque, étant donné que, en raison de. Conséquence : donc, par conséquent, ainsi, de sorte que, c'est pourquoi. Illustration : par exemple, notamment, ainsi que. Conclusion : en somme, finalement, en définitive, pour conclure.",
    },
    {
      id: 'fr_figures',
      packId: 'francais',
      title: 'Principales figures de style',
      keywords: ['figure', 'style', 'metaphore', 'comparaison', 'anaphore', 'hyperbole', 'oxymore', 'ironie'],
      content:
        "Comparaison : rapproche deux éléments avec un outil (comme, tel, pareil à). Métaphore : assimilation directe sans outil (cette ville est une fourmilière). Personnification : attribuer des traits humains à une chose. Anaphore : répétition d'un mot en début de phrase. Hyperbole : exagération volontaire. Oxymore : deux mots contraires côte à côte (obscure clarté). Antithèse : opposition de deux idées dans une phrase. Litote : dire moins pour suggérer plus (je ne te hais point).",
    },
    {
      id: 'fr_lettre',
      packId: 'francais',
      title: 'Structure d’une lettre ou d’un e-mail professionnel',
      keywords: ['lettre', 'email', 'courriel', 'formel', 'motivation', 'politesse', 'objet'],
      content:
        "Un courriel ou une lettre formelle comporte : 1) Objet précis ; 2) Formule d'appel adaptée (Madame, Monsieur,) ; 3) Accroche directe exposant le motif ; 4) Développement structuré en 1 ou 2 paragraphes factuels (vous/nous) ; 5) Demande ou prochaine étape claire ; 6) Formule de politesse sobre (Je vous prie d'agréer, Madame, Monsieur, l'expression de mes salutations distinguées / Cordialement).",
    },
  ],
  mathematiques: [
    {
      id: 'math_eq2',
      packId: 'mathematiques',
      title: 'Équations du second degré et discriminant',
      keywords: ['equation', 'second', 'degre', 'discriminant', 'delta', 'racine', 'polynome'],
      content:
        "Pour ax² + bx + c = 0 (avec a ≠ 0), on calcule Δ = b² - 4ac. Si Δ > 0 : deux solutions réelles x₁ = (-b - √Δ)/(2a) et x₂ = (-b + √Δ)/(2a), factorisation a(x - x₁)(x - x₂). Si Δ = 0 : une racine double x₀ = -b/(2a), factorisation a(x - x₀)². Si Δ < 0 : aucune solution réelle. Somme des racines S = -b/a, produit P = c/a.",
    },
    {
      id: 'math_geom',
      packId: 'mathematiques',
      title: 'Théorèmes de Pythagore, Thalès et trigonométrie',
      keywords: ['pythagore', 'thales', 'triangle', 'rectangle', 'cosinus', 'sinus', 'tangente', 'trigonometrie'],
      content:
        "Pythagore : dans un triangle rectangle en A, BC² = AB² + AC² (l'hypoténuse est le côté opposé à l'angle droit). Thalès : si (MN) // (BC) avec M ∈ (AB) et N ∈ (AC), alors AM/AB = AN/AC = MN/BC. Trigonométrie (SOH-CAH-TOA) dans un triangle rectangle : sin(α) = Opposé/Hypoténuse, cos(α) = Adjacent/Hypoténuse, tan(α) = Opposé/Adjacent = sin(α)/cos(α), et cos²(α) + sin²(α) = 1.",
    },
    {
      id: 'math_pourcent',
      packId: 'mathematiques',
      title: 'Pourcentages, proportions et évolutions successives',
      keywords: ['pourcentage', 'taux', 'augmentation', 'reduction', 'proportion', 'coefficient'],
      content:
        "Prendre p % d'une quantité Q revient à multiplier par p/100. Augmenter de t % revient à multiplier par (1 + t/100). Diminuer de t % revient à multiplier par (1 - t/100). Attention aux évolutions successives : +20% puis -20% donne 1,2 × 0,8 = 0,96 soit -4%, jamais 0%. Pour retrouver la valeur initiale après une hausse de t %, on divise par (1 + t/100). Taux d'évolution global = (Valeur finale - Valeur initiale) / Valeur initiale.",
    },
    {
      id: 'math_derivees',
      packId: 'mathematiques',
      title: 'Dérivées usuelles et étude de variations',
      keywords: ['derivee', 'fonction', 'variation', 'tangente', 'exponentielle', 'logarithme'],
      content:
        "Dérivées de base : (c)' = 0 ; (xⁿ)' = n·xⁿ⁻¹ ; (√x)' = 1/(2√x) ; (1/x)' = -1/x² ; (eˣ)' = eˣ ; (ln x)' = 1/x ; (sin x)' = cos x ; (cos x)' = -sin x. Opérations : (u+v)' = u'+v' ; (u·v)' = u'v + uv' ; (u/v)' = (u'v - uv')/v² ; (f(g(x)))' = g'(x)·f'(g(x)). Si f'(x) > 0 sur un intervalle, f est strictement croissante ; si f'(x) < 0, elle est décroissante.",
    },
    {
      id: 'math_proba',
      packId: 'mathematiques',
      title: 'Probabilités et statistiques de base',
      keywords: ['probabilite', 'moyenne', 'mediane', 'ecart', 'type', 'evenement', 'esperance'],
      content:
        "La probabilité d'un événement A est comprise entre 0 et 1. P(Ā) = 1 - P(A). P(A ∪ B) = P(A) + P(B) - P(A ∩ B). Si A et B sont indépendants, P(A ∩ B) = P(A) × P(B). Probabilité conditionnelle : P_A(B) = P(A ∩ B) / P(A). En statistiques, la moyenne est sensible aux valeurs extrêmes contrairement à la médiane (qui partage l'effectif ordonné en deux moitiés égales).",
    },
    {
      id: 'math_aires',
      packId: 'mathematiques',
      title: 'Périmètres, aires et volumes essentiels',
      keywords: ['aire', 'volume', 'cercle', 'disque', 'sphere', 'cylindre', 'cone', 'pyramide'],
      content:
        "Disque de rayon R : périmètre 2πR, aire πR². Triangle : (base × hauteur)/2. Trapèze : ((B + b) × h)/2. Pavé droit : L×l×h. Cylindre de rayon R et hauteur h : volume πR²h. Cône ou pyramide : volume (Aire_base × h)/3. Sphère de rayon R : aire 4πR², volume (4/3)πR³.",
    },
  ],
  sciences: [
    {
      id: 'sci_meca',
      packId: 'sciences',
      title: 'Cinématique et lois de Newton',
      keywords: ['newton', 'force', 'vitesse', 'acceleration', 'masse', 'poids', 'gravite', 'energie'],
      content:
        "Vitesse moyenne v = d/t (en m/s, 1 m/s = 3,6 km/h). Poids P = m × g (avec g ≈ 9,81 N/kg sur Terre). 1re loi de Newton (inertie) : si la somme des forces est nulle, le corps reste immobile ou en mouvement rectiligne uniforme. 2e loi : ΣF = m × a. 3e loi (action-réaction) : F(A/B) = -F(B/A). Énergie cinétique Ec = ½ m v² (en Joules), énergie potentielle Ep = m g h.",
    },
    {
      id: 'sci_elec',
      packId: 'sciences',
      title: 'Électricité : loi d’Ohm, puissance et circuits',
      keywords: ['electricite', 'ohm', 'tension', 'intensite', 'resistance', 'puissance', 'watt', 'volt'],
      content:
        "Loi d'Ohm : U = R × I (U tension en Volts, R résistance en Ohms Ω, I courant en Ampères A). Puissance électrique : P = U × I = R × I² (en Watts W). Énergie consommée : E = P × t (en Joules si t en s, ou kWh si P en kW et t en h). En série, le courant I est identique partout et les tensions s'additionnent (R_eq = R₁ + R₂). En dérivation, la tension U est identique et les courants s'additionnent.",
    },
    {
      id: 'sci_chimie',
      packId: 'sciences',
      title: 'Atome, mole, concentration et pH',
      keywords: ['atome', 'mole', 'chimie', 'ph', 'acide', 'base', 'concentration', 'reaction'],
      content:
        "Un atome est constitué d'un noyau (protons + neutrons) et d'électrons. Numéro atomique Z = nombre de protons. Quantité de matière n = m / M (en mol, avec m en g et M masse molaire en g/mol). Concentration molaire C = n / V (mol/L). Le pH va de 0 à 14 en solution aqueuse à 25°C : pH < 7 milieu acide, pH = 7 neutre, pH > 7 basique. Lors d'une transformation chimique, la masse totale et les éléments chimiques se conservent (Lavoisier).",
    },
    {
      id: 'sci_bio',
      packId: 'sciences',
      title: 'Cellule, ADN et génétique de base',
      keywords: ['cellule', 'adn', 'arn', 'gene', 'chromosome', 'mitose', 'biologie', 'svt'],
      content:
        "Les cellules eucaryotes possèdent un noyau contenant l'ADN (chez l'humain, 23 paires soit 46 chromosomes). L'ADN est une double hélice formée de nucléotides complémentaires A-T et C-G. L'ARN messager (avec U au lieu de T) transporte le code vers les ribosomes pour synthétiser les protéines. La mitose produit deux cellules génétiquement identiques (croissance/renouvellement) ; la méiose produit les gamètes haploïdes (23 chromosomes).",
    },
    {
      id: 'sci_photo',
      packId: 'sciences',
      title: 'Photosynthèse et respiration cellulaire',
      keywords: ['photosynthese', 'respiration', 'chlorophylle', 'glucose', 'oxygene', 'co2', 'plante'],
      content:
        "Photosynthèse (dans les chloroplastes à la lumière) : 6 CO₂ + 6 H₂O + énergie lumineuse → C₆H₁₂O₆ (glucose) + 6 O₂. Elle transforme la matière minérale en matière organique et libère du dioxygène. Respiration cellulaire (dans les mitochondries) : C₆H₁₂O₆ + 6 O₂ → 6 CO₂ + 6 H₂O + énergie (ATP). Les plantes réalisent la respiration en permanence et la photosynthèse le jour.",
    },
    {
      id: 'sci_methode',
      packId: 'sciences',
      title: 'Démarche scientifique et ordres de grandeur',
      keywords: ['methode', 'hypothese', 'experience', 'mesure', 'incertitude', 'unite'],
      content:
        "Étapes d'une démarche expérimentale rigoureuse : 1) Observation et question précise ; 2) Hypothèse testable ; 3) Protocole expérimental avec variable indépendante, variable mesurée et témoin ; 4) Mesures répétées avec unités SI (m, kg, s, A, K, mol) ; 5) Analyse critique et conclusion (validation ou réfutation de l'hypothèse).",
    },
  ],
  informatique: [
    {
      id: 'info_algo',
      packId: 'informatique',
      title: 'Structures de données et complexité (Big-O)',
      keywords: ['algorithme', 'complexite', 'tableau', 'dictionnaire', 'table', 'hachage', 'arbre', 'tri'],
      content:
        "Accès tableau par index : O(1) ; recherche non triée : O(n) ; recherche dichotomique (tableau trié) : O(log n). Table de hachage (Map/Dict) : insertion et recherche moyenne O(1). Tris efficaces (Fusion, Quicksort moyen) : O(n log n) contre O(n²) pour le tri à bulles ou par insertion. Pile (LIFO : dernier entré, premier sorti) vs File (FIFO : premier entré, premier sorti).",
    },
    {
      id: 'info_web',
      packId: 'informatique',
      title: 'Architecture Web, HTTP, REST et WebSockets',
      keywords: ['http', 'https', 'rest', 'api', 'websocket', 'json', 'cors', 'statut'],
      content:
        "Méthodes HTTP : GET (lecture idempotente), POST (création/action), PUT/PATCH (mise à jour), DELETE (suppression). Codes : 2xx succès (200 OK, 201 Created, 206 Partial Content pour reprise de téléchargement Range), 3xx redirection, 4xx erreur client (400 Bad Request, 401 Unauthorized, 403 Forbidden, 404 Not Found, 429 Too Many Requests), 5xx erreur serveur. WebSocket maintient un canal bidirectionnel persistant sur TCP.",
    },
    {
      id: 'info_python_js',
      packId: 'informatique',
      title: 'Bonnes pratiques Python, JavaScript et TypeScript',
      keywords: ['python', 'javascript', 'typescript', 'async', 'promise', 'fonction', 'boucle'],
      content:
        "En TypeScript/JS moderne, privilégiez 'const' par défaut, des fonctions pures, 'async/await' avec try/catch explicite et l'annulation via AbortController. Évitez 'any' au profit d'interfaces typées. En Python, utilisez les compréhensions de listes, 'with open(...)' pour fermer les fichiers automatiquement, des environnements virtuels (venv) et des annotations de type.",
    },
    {
      id: 'info_secu',
      packId: 'informatique',
      title: 'Cybersécurité applicative essentielle',
      keywords: ['securite', 'chiffrement', 'aes', 'sha256', 'xss', 'sql', 'ssrf', 'mot de passe'],
      content:
        "Principes clés : 1) Jamais de secrets ou clés API privées dans le code client ; 2) Toujours requêtes paramétrées contre les injections SQL ; 3) Échapper les sorties UI contre XSS ; 4) Chiffrement symétrique moderne AES-256-GCM (authentifié par tag) avec vecteur d'initialisation aléatoire unique par message et dérivation de clé PBKDF2/Argon2 ; 5) Vérification d'intégrité de fichiers via empreinte SHA-256.",
    },
    {
      id: 'info_ia_locale',
      packId: 'informatique',
      title: 'Fonctionnement d’un LLM quantifié local (GGUF / llama.cpp)',
      keywords: ['llm', 'gguf', 'quantification', 'q4_k_m', 'ram', 'token', 'rag', 'llama'],
      content:
        "Un LLM local prédit le jeton (token) suivant à partir d'une fenêtre de contexte (ex: 2048 tokens) stockée en cache KV. Le format GGUF regroupe poids, vocabulaire et métadonnées dans un fichier unique mappable en mémoire (mmap). La quantification Q4_K_M compresse les poids flottants 16 bits en ~4,8 bits en moyenne, réduisant l'empreinte RAM de ~70% avec une perte minimale de qualité. Le RAG injecte des extraits vérifiés dans le prompt système pour limiter les hallucinations.",
    },
    {
      id: 'info_reseau',
      packId: 'informatique',
      title: 'Bases réseaux : IP, DNS, NAT, TCP/UDP',
      keywords: ['ip', 'dns', 'tcp', 'udp', 'nat', 'port', 'routeur', 'reseau'],
      content:
        "DNS traduit un nom de domaine en adresse IP. TCP garantit la livraison ordonnée et sans perte (HTTP, SSH), tandis qu'UDP privilégie la faible latence sans retransmission (appels audio/vidéo WebRTC, DNS). Un port identifie un service (80 HTTP, 443 HTTPS). NAT permet à plusieurs appareils d'un réseau privé (192.168.x.x) de partager une IP publique.",
    },
  ],
  culture_generale: [
    {
      id: 'cg_philo',
      packId: 'culture_generale',
      title: 'Grands repères philosophiques',
      keywords: ['philosophie', 'socrate', 'platon', 'descartes', 'kant', 'sartre', 'ethique', 'raison'],
      content:
        "Socrate : maïeutique et doute constructif (« Connais-toi toi-même »). Platon : distinction entre monde sensible et monde des Idées. Aristote : éthique de la vertu comme juste milieu. Descartes : rationalisme méthodique (« Je pense, donc je suis »). Kant : impératif catégorique (agir selon une maxime universalisable). Existentialisme (Sartre) : l'existence précède l'essence, l'humain se définit par ses choix libres et responsables.",
    },
    {
      id: 'cg_instit',
      packId: 'culture_generale',
      title: 'Institutions internationales et coopération',
      keywords: ['onu', 'unesco', 'oms', 'union', 'africaine', 'europeenne', 'droit', 'institution'],
      content:
        "L'ONU (fondée en 1945, siège à New York) vise la paix, le droit international et le développement via l'Assemblée générale, le Conseil de sécurité (5 membres permanents + 10 élus) et ses agences (UNESCO, OMS, UNICEF). L'Union Africaine (UA, siège à Addis-Abeba) coordonne l'intégration politique, économique et la paix sur le continent africain (Agenda 2063, ZLECAf).",
    },
    {
      id: 'cg_methodo',
      packId: 'culture_generale',
      title: 'Esprit critique et biais cognitifs courants',
      keywords: ['biais', 'logique', 'sophisme', 'critique', 'argumentation', 'source'],
      content:
        "Biais fréquents : biais de confirmation (ne chercher que ce qui conforte son avis), sophisme d'appel à l'autorité (croire sans preuve juste par statut), faux dilemme (réduire à deux options extrêmes), corrélation ≠ causalité. Une argumentation solide vérifie la source primaire, distingue faits mesurables et opinions, et examine la thèse adverse avec loyauté.",
    },
    {
      id: 'cg_arts',
      packId: 'culture_generale',
      title: 'Mouvements artistiques et littéraires majeurs',
      keywords: ['art', 'renaissance', 'romantisme', 'realisme', 'impressionnisme', 'negritude', 'litterature'],
      content:
        "Renaissance (XVe–XVIe) : retour aux canons antiques, perspective et humanisme. Classicisme (XVIIe) : ordre, mesure et clarté. Lumières (XVIIIe) : raison, tolérance et esprit encyclopédique. Romantisme (XIXe) : sensibilité et nature. Impressionnisme : lumière et instantanéité picturale. Négritude (Césaire, Senghor, Damas au XXe) : affirmation culturelle, dignité et émancipation littéraire.",
    },
    {
      id: 'cg_eco',
      packId: 'culture_generale',
      title: 'Notions d’économie et gestion personnelle',
      keywords: ['economie', 'inflation', 'pib', 'budget', 'epargne', 'interet', 'offre', 'demande'],
      content:
        "PIB : valeur totale des biens et services produits sur un territoire sur une période. Inflation : hausse durable et généralisée des prix réduisant le pouvoir d'achat de la monnaie. Budget sain : distinguer dépenses fixes, variables et épargne de précaution (souvent 10–20% des revenus quand possible). Intérêt composé : les intérêts générés produisent eux-mêmes des intérêts.",
    },
    {
      id: 'cg_comm',
      packId: 'culture_generale',
      title: 'Prise de parole et synthèse claire',
      keywords: ['oral', 'discours', 'synthese', 'presentation', 'convaincre', 'resume'],
      content:
        "Pour convaincre rapidement à l'oral ou à l'écrit, utilisez la structure Situation → Problème → Solution → Bénéfice concret. Limitez chaque idée à une phrase claire, donnez un exemple réel, et terminez par un appel à l'action ou une synthèse en 3 points.",
    },
  ],
  histoire_geographie: [
    {
      id: 'hg_afrique',
      packId: 'histoire_geographie',
      title: 'Grands royaumes et civilisations africaines',
      keywords: ['afrique', 'kongo', 'mali', 'songhai', 'egypte', 'koush', 'histoire', 'royaume'],
      content:
        "Avant la période coloniale, l'Afrique a connu de puissants États : Égypte antique et royaume de Koush (Nubie), Empire du Ghana, Empire du Mali (XIIIe–XIVe s., Soundiata Keïta, Kankou Moussa et centre universitaire de Tombouctou), Empire Songhaï, Royaume du Kongo (XIVe–XVIIe s., bassin du Congo, Mbanza-Kongo), Royaume Kuba et Empire Luba/Lunda.",
    },
    {
      id: 'hg_rdc',
      packId: 'histoire_geographie',
      title: 'Repères essentiels de la République Démocratique du Congo',
      keywords: ['rdc', 'congo', 'kinshasa', 'lumumba', 'independance', 'fleuve', 'province', 'geographie'],
      content:
        "La République Démocratique du Congo (RDC, capitale Kinshasa, 2 345 409 km², 2e plus vaste pays d'Afrique) est traversée par l'équateur et le fleuve Congo (4 700 km, deuxième fleuve mondial par son débit). Indépendance proclamée le 30 juin 1960 (Patrice Lumumba premier Premier ministre, Joseph Kasa-Vubu premier président). Principaux pôles : Kinshasa, Lubumbashi, Mbuji-Mayi, Kisangani, Goma, Bukavu, Matadi.",
    },
    {
      id: 'hg_contemp',
      packId: 'histoire_geographie',
      title: 'Grandes dates de l’histoire contemporaine mondiale',
      keywords: ['1914', '1918', '1939', '1945', '1960', '1989', 'guerre', 'froide', 'decolonisation'],
      content:
        "1914–1918 : Première Guerre mondiale. 1929 : crise économique mondiale. 1939–1945 : Seconde Guerre mondiale, création de l'ONU en 1945 et Déclaration universelle des droits de l'homme en 1948. 1947–1991 : Guerre froide (bipolarisation États-Unis / URSS) achevée après la chute du mur de Berlin (1989). Années 1950–1975 : vague majeure des indépendances en Afrique et en Asie (dont 17 pays africains en 1960).",
    },
    {
      id: 'hg_climat',
      packId: 'histoire_geographie',
      title: 'Zones climatiques, reliefs et grands fleuves',
      keywords: ['climat', 'equatorial', 'tropical', 'desertique', 'tempere', 'fleuve', 'amazonie', 'nil'],
      content:
        "Zones climatiques principales : équatorial (chaud et humide toute l'année, forêt dense comme le bassin du Congo et l'Amazonie), tropical (saison sèche et saison des pluies, savane), aride/désertique (Sahara, Kalahari), méditerranéen (étés secs, hivers doux), tempéré océanique/continental, et polaire. Fleuves majeurs : Nil (~6 650 km), Amazone (~6 400 km), Yangtsé, Mississippi, Congo.",
    },
    {
      id: 'hg_demog',
      packId: 'histoire_geographie',
      title: 'Démographie, urbanisation et ressources mondiales',
      keywords: ['population', 'urbanisation', 'demographie', 'ressource', 'transition', 'ville'],
      content:
        "La population mondiale dépasse 8 milliards d'habitants avec une urbanisation rapide (plus de 56% en zone urbaine). L'Afrique connaît la croissance démographique la plus dynamique et la population la plus jeune du globe. Les enjeux contemporains incluent l'accès à l'eau potable, la sécurité alimentaire, l'énergie renouvelable (hydroélectricité, solaire) et les infrastructures de transport.",
    },
    {
      id: 'hg_carto',
      packId: 'histoire_geographie',
      title: 'Coordonnées géographiques : latitude, longitude et fuseaux',
      keywords: ['latitude', 'longitude', 'equateur', 'meridien', 'greenwich', 'fuseau', 'carte'],
      content:
        "La latitude mesure la position Nord ou Sud par rapport à l'Équateur (0° à 90°). La longitude mesure la position Est ou Ouest par rapport au méridien de Greenwich (0° à 180°). La Terre tourne de 360° en 24h, soit 15° par heure (d'où les fuseaux horaires UTC). Exemple : Kinshasa est en UTC+1 (WAT), Lubumbashi/Goma en UTC+2 (CAT).",
    },
  ],
  langues: [
    {
      id: 'lang_en_temps',
      packId: 'langues',
      title: 'Anglais : les temps essentiels sans erreur',
      keywords: ['anglais', 'english', 'present', 'past', 'perfect', 'future', 'temps', 'grammaire'],
      content:
        "Present Simple (habitude, vérité générale : I work) vs Present Continuous (action en cours maintenant : I am working). Past Simple (action datée et finie : I went yesterday) vs Present Perfect (bilan ou lien avec le présent : I have already seen it ; since = point de départ, for = durée). Futur : 'will' (décision spontanée/promesse) vs 'be going to' (intention ou signe évident).",
    },
    {
      id: 'lang_en_fauxamis',
      packId: 'langues',
      title: 'Anglais : faux-amis et phrases utiles du quotidien',
      keywords: ['faux', 'amis', 'traduction', 'actually', 'library', 'eventually', 'anglais'],
      content:
        "Attention aux faux-amis français/anglais : 'actually' = en fait (pas actuellement = currently) ; 'eventually' = finalement (pas éventuellement = possibly) ; 'library' = bibliothèque (librairie = bookshop) ; 'attend' = assister à (attendre = wait for) ; 'resume' = reprendre / CV. Formules polies : 'Could you please...', 'Would you mind + -ing', 'Looking forward to hearing from you'.",
    },
    {
      id: 'lang_lingala',
      packId: 'langues',
      title: 'Lingala : salutations et expressions courantes',
      keywords: ['lingala', 'mbote', 'ndeko', 'nsango', 'malamu', 'matondo', 'kinshasa'],
      content:
        "Expressions usuelles en lingala : 'Mbote' (Bonjour / Salut), 'Mbote na yo' (Bonjour à toi), 'Sango nini ?' (Quelles nouvelles ?), 'Sango te' / 'Malamu' (Rien de spécial / Bien), 'Ozali malamu ?' (Vas-tu bien ?), 'Nazali malamu' (Je vais bien), 'Matondo' / 'Melesi' (Merci), 'Limbisa ngai' (Excuse-moi / Pardonne-moi), 'Nakolinga...' (Je veux / J'aime), 'Tokomonana' (À bientôt).",
    },
    {
      id: 'lang_swahili',
      packId: 'langues',
      title: 'Swahili : salutations et politesse de base',
      keywords: ['swahili', 'jambo', 'habari', 'asante', 'nzuri', 'karibu', 'afrique'],
      content:
        "Bases de swahili : 'Jambo' / 'Hujambo ?' (Bonjour / Comment vas-tu ? — réponse : 'Sijambo', je vais bien), 'Habari gani ?' (Quelles nouvelles ? — réponse : 'Nzuri sana', très bien), 'Asante' / 'Asante sana' (Merci beaucoup), 'Karibu' (Bienvenue / Je t'en prie), 'Pole' (Courage / Désolé), 'Tafadhali' (S'il te plaît), 'Kwaheri' (Au revoir).",
    },
    {
      id: 'lang_es',
      packId: 'langues',
      title: 'Espagnol : ser vs estar et expressions clés',
      keywords: ['espagnol', 'spanish', 'ser', 'estar', 'hola', 'gracias', 'conjugaison'],
      content:
        "En espagnol, 'ser' exprime l'identité, l'origine, la profession ou une caractéristique durable (Soy de Kinshasa, Es profesor). 'Estar' exprime la localisation géographique, l'état passager ou une émotion (Estoy en casa, Está contento). Essentiels : '¡Hola!' (Salut), 'Buenos días' (Bonjour), 'Por favor' (S'il vous plaît), 'Muchas gracias' (Merci beaucoup), '¿Cómo estás?' (Comment vas-tu ?).",
    },
    {
      id: 'lang_methode',
      packId: 'langues',
      title: 'Méthode de traduction fidèle et naturelle',
      keywords: ['traduire', 'traduction', 'registre', 'idiomatique', 'langue', 'vocabulaire'],
      content:
        "Une bonne traduction ne traduit pas mot à mot : 1) Identifier le sens global et le registre (familier, courant, soutenu) ; 2) Repérer les expressions idiomatiques et trouver leur équivalent naturel dans la langue cible ; 3) Vérifier les temps verbaux, pronoms et faux-amis ; 4) Relire la phrase obtenue à haute voix pour vérifier qu'elle sonne naturelle.",
    },
  ],
};

export function buildKnowledgePackBundle(packId: LiaKnowledgePackId): LiaKnowledgePackBundle | null {
  const meta = LIA_KNOWLEDGE_PACKS_META.find((p) => p.id === packId);
  const chunks = PACK_CHUNKS[packId];
  if (!meta || !chunks) return null;

  const payloadWithoutHash = {
    ...meta,
    chunkCount: chunks.length,
    chunks,
  };
  const serialized = JSON.stringify(payloadWithoutHash);
  const sha256 = crypto.createHash('sha256').update(serialized, 'utf8').digest('hex');

  return {
    ...payloadWithoutHash,
    estimatedBytes: Buffer.byteLength(serialized, 'utf8'),
    sha256,
  };
}

export function getAllKnowledgePackSummaries() {
  return LIA_KNOWLEDGE_PACKS_META.map((meta) => {
    const bundle = buildKnowledgePackBundle(meta.id);
    return {
      ...meta,
      estimatedBytes: bundle ? bundle.estimatedBytes : meta.estimatedBytes,
      chunkCount: bundle ? bundle.chunks.length : meta.chunkCount,
      sha256: bundle?.sha256 || '',
    };
  });
}
