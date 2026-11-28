import { useEffect, useState } from 'react';
import type { AppLanguage } from '../types/prunelle';

const LANG_STORAGE_KEY = 'prunelle_app_language';
const LANG_EVENT = 'prunelle:language-changed';

export function getStoredLanguage(): AppLanguage {
  if (typeof window === 'undefined') return 'fr';
  try {
    const val = window.localStorage.getItem(LANG_STORAGE_KEY);
    return val === 'en' ? 'en' : 'fr';
  } catch {
    return 'fr';
  }
}

export function setStoredLanguage(lang: AppLanguage): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, lang);
    document.documentElement.lang = lang;
  } catch {
    // Ignore storage error
  }
  window.dispatchEvent(new CustomEvent<AppLanguage>(LANG_EVENT, { detail: lang }));
}

export const TRANSLATIONS = {
  fr: {
    nav: {
      chats: 'Discussions',
      contacts: 'Contacts',
      statuses: 'Statuts',
      channels: 'Chaînes',
      calls: 'Appels',
      lia: 'IA Prunelle',
      profile: 'Profil',
      settings: 'Paramètres',
      vision: 'Bluw Up',
      vault: 'Coffre',
      more: 'Plus',
    },
    settings: {
      title: 'Paramètres',
      subtitle: 'Organisés par espace dédié pour un contrôle simple et rapide.',
      back: 'Paramètres',
      logout: 'Déconnexion',
      sections: {
        compte: { title: 'Compte', desc: 'Identité, numéro de téléphone, e-mail et session' },
        confidentialite: { title: 'Confidentialité', desc: 'Visibilité, mode fantôme, confirmations et contacts' },
        securite: { title: 'Sécurité', desc: 'Biométrie, code PIN, appareils et vérification' },
        notifications: { title: 'Notifications', desc: 'Alertes système, sons et préférences par catégorie' },
        fonds: { title: 'Fonds d’écran', desc: 'Fonds animés 3D/4K, batterie et discussions' },
        apparence: { title: 'Apparence', desc: 'Thème clair/sombre, polices, couleurs et avatar IA' },
        langue: { title: 'Langue', desc: 'Langue de l’interface PRUNELLE (Français / English)' },
        stockage: { title: 'Stockage', desc: 'Cache hors ligne, synchronisation, stickers et installation' },
        lia_offline: {
          title: 'LIA Offline',
          desc: 'IA locale GGUF, packs de savoir, mémoire chiffrée et voix hors ligne',
        },
        aide: { title: 'Aide', desc: 'Guides d’utilisation, confidentialité et diagnostic' },
      },
    },
    contacts: {
      title: 'Contacts',
      subtitle: 'Ajoutez vos proches par numéro de téléphone international ou par @identifiant.',
      phonePlaceholder: 'Numéro sans le 0 initial ou complet',
      searchBtn: 'Rechercher',
      savedTitle: 'Contacts enregistrés',
      discoverTitle: 'Utilisateurs PRUNELLE',
      requestsTitle: 'Demandes reçues',
      addContact: 'Ajouter aux contacts',
      addedContact: 'Enregistré',
      startChat: 'Discuter',
      sendRequest: 'Demander',
      noSaved: 'Aucun contact enregistré pour le moment. Recherchez un numéro ci-dessus pour en ajouter.',
    },
    profile: {
      title: 'Mon Profil',
      subtitle: 'Gérez votre identité PRUNELLE, votre numéro joignable et votre style visuel.',
      save: 'Enregistrer le profil',
      phoneLabel: 'Mon numéro de téléphone (pour être trouvé sans e-mail)',
      savePhone: 'Enregistrer mon numéro',
    },
    common: {
      online: 'En ligne',
      offline: 'Hors ligne',
      loading: 'Chargement...',
    },
  },
  en: {
    nav: {
      chats: 'Chats',
      contacts: 'Contacts',
      statuses: 'Statuses',
      channels: 'Channels',
      calls: 'Calls',
      lia: 'Prunelle AI',
      profile: 'Profile',
      settings: 'Settings',
      vision: 'Bluw Up',
      vault: 'Vault',
      more: 'More',
    },
    settings: {
      title: 'Settings',
      subtitle: 'Dedicated workspaces for quick, clutter-free control.',
      back: 'Settings',
      logout: 'Sign out',
      sections: {
        compte: { title: 'Account', desc: 'Identity, phone number, email and active session' },
        confidentialite: { title: 'Privacy', desc: 'Discoverability, ghost mode, receipts and contact policy' },
        securite: { title: 'Security', desc: 'Biometrics, PIN lock, devices and verification badge' },
        notifications: { title: 'Notifications', desc: 'System push alerts, sounds and category toggles' },
        fonds: { title: 'Wallpapers', desc: 'Animated 3D/4K backgrounds, battery and chat themes' },
        apparence: { title: 'Appearance', desc: 'Light/dark theme, typography, accent colors & avatar studio' },
        langue: { title: 'Language', desc: 'PRUNELLE interface language (Français / English)' },
        stockage: { title: 'Storage', desc: 'Offline cache, manual sync, custom stickers & install' },
        lia_offline: {
          title: 'LIA Offline',
          desc: 'Local GGUF AI, knowledge packs, encrypted memory & offline voice',
        },
        aide: { title: 'Help', desc: 'Feature guides, privacy overview and diagnostics' },
      },
    },
    contacts: {
      title: 'Contacts',
      subtitle: 'Find and add people by international phone number or @handle.',
      phonePlaceholder: 'Phone number',
      searchBtn: 'Find',
      savedTitle: 'Saved contacts',
      discoverTitle: 'PRUNELLE directory',
      requestsTitle: 'Incoming requests',
      addContact: 'Save contact',
      addedContact: 'Saved',
      startChat: 'Message',
      sendRequest: 'Request',
      noSaved: 'No saved contacts yet. Look up a phone number above to add someone.',
    },
    profile: {
      title: 'My Profile',
      subtitle: 'Manage your PRUNELLE identity, reachable phone number and visual style.',
      save: 'Save profile',
      phoneLabel: 'My phone number (discoverable without sharing email)',
      savePhone: 'Save phone number',
    },
    common: {
      online: 'Online',
      offline: 'Offline',
      loading: 'Loading...',
    },
  },
} as const;

export function useTranslation() {
  const [language, setLanguageState] = useState<AppLanguage>(() => getStoredLanguage());

  useEffect(() => {
    const handler = (ev: Event) => {
      const next = (ev as CustomEvent<AppLanguage>).detail;
      if (next === 'fr' || next === 'en') {
        setLanguageState(next);
      } else {
        setLanguageState(getStoredLanguage());
      }
    };
    window.addEventListener(LANG_EVENT, handler);
    return () => window.removeEventListener(LANG_EVENT, handler);
  }, []);

  const setLanguage = (next: AppLanguage) => {
    setStoredLanguage(next);
    setLanguageState(next);
  };

  return {
    language,
    setLanguage,
    t: TRANSLATIONS[language],
  };
}
