// État de l'app, adresse des écrans, stockage local et petites aides communes.

import * as C from './core.js';
import { aleatoire } from './crypto.js';

export const VERSION = '7';
export const PARAMS = new URLSearchParams(location.search);
export const DEMO = PARAMS.get('demo');
// En démo seulement, ?jour=AAAA-MM-JJ simule une autre date pour tester le passage des jours.
export const aujourdhui = () => (DEMO && /^\d{4}-\d{2}-\d{2}$/.test(PARAMS.get('jour') || '') ? PARAMS.get('jour') : C.dateLocale());
export const CLE_CONFIG = DEMO ? `nd.config.demo${DEMO}` : 'nd.config';
export const racine = document.getElementById('app');
export const toast = document.getElementById('toast');

// Navigation : chaque écran a son adresse (#/nous/liste/films), ce qui fait marcher le bouton retour du téléphone.
export const VUES = ['jour', 'questions', 'histoire', 'nous', 'reglages'];
export function lireRoute() {
  const morceaux = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map((x) => {
    try { return decodeURIComponent(x); } catch { return x; }
  });
  const [vue, sous = null, id = null] = morceaux;
  return VUES.includes(vue) ? { vue, sous, id } : { vue: 'jour', sous: null, id: null };
}
export const adresse = (r) => `#/${[r.vue, r.sous, r.id].filter(Boolean).map(encodeURIComponent).join('/')}`;

// État de l'app. Tout repart de zéro à la déconnexion.
export const etatInitial = () => ({
  config: null,
  espace: null,
  personnes: [],
  ajouts: [],
  dates: [],
  pensees: [],
  points: {},
  moments: [],
  lettres: [],
  photos: {}, // id -> adresse locale de l'image déchiffrée
  brut: {}, // contenu de chaque fichier, tel que lu ou écrit
  mois: {},
  plusAncien: null,
  aujourdhui: aujourdhui(),
  parcours: { actif: null, termines: [] },
  cadeaux: [], // idées cadeaux : l'app n'affiche que celles de la personne connectée
  listes: null, // null tant que le fichier n'existe pas : on montre alors les listes de départ
  route: lireRoute(),
  formulaire: null, // formulaire ouvert : 'reponse', 'moment', 'moment:<id>', 'date', 'date:<id>', 'lettre', 'liste'
  ouverts: new Set(), // blocs dépliables ouverts, gardés d'un affichage à l'autre
  lettreOuverte: null,
  tirage: null,
  jeu: null, // { id, ordre, i }
  filtres: { budget: 'tous', lieu: 'tous', duree: 'tous' },
  idee: null, // idée de sortie tirée
  periode: 'annee',
  filtreJournal: 'tout',
  ongletHistoire: 'moments',
  toutCharge: false,
  etapeAccueil: 'choix',
  invitation: null,
  occupe: false,
  synchro: false, // synchronisation avec GitHub en cours, l'app reste utilisable
  horsLigne: false,
});
export const S = etatInitial();

// Stockage local : la config (dépôt, jeton, clé) et les brouillons. Tout passe par try/catch.
export function lireLocal(cle) {
  try { return JSON.parse(localStorage.getItem(cle)); } catch { return null; }
}
export function ecrireLocal(cle, valeur) {
  try {
    if (valeur == null) localStorage.removeItem(cle);
    else localStorage.setItem(cle, JSON.stringify(valeur));
  } catch { /* stockage indisponible */ }
}
export const sauverConfig = () => ecrireLocal(CLE_CONFIG, S.config);
export const cleBrouillon = (date) => `nd.brouillon.${DEMO || ''}.${date}`;
export const CLE_PENSEES_VUES = `nd.pensees.vues.${DEMO || ''}`;
export const CLE_BIENVENUE = `nd.bienvenue.${DEMO || ''}`;

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const idHasard = () => [...aleatoire(5)].map((o) => o.toString(16).padStart(2, '0')).join('');

export const moi = () => S.personnes.find((p) => p.id === S.config?.moi);
export const autre = () => S.personnes.find((p) => p.id !== S.config?.moi);
export const nomDe = (id) => S.personnes.find((p) => p.id === id)?.nom || '?';
export const jourDe = (date) => S.mois[C.moisDe(date)]?.data?.jours?.[date] || null;
export const pl = (n, un, plusieurs) => (n > 1 ? plusieurs : un);
export const ouvert = (cle) => (S.ouverts.has(cle) ? 'open' : '');
export const heure = (iso) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

export let minuteurToast;
export function signaler(texte, erreur = false) {
  toast.textContent = texte;
  toast.className = `toast visible${erreur ? ' erreur' : ''}`;
  clearTimeout(minuteurToast);
  minuteurToast = setTimeout(() => { toast.className = 'toast'; }, erreur ? 6000 : 2500);
}
