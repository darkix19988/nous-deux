import { BANQUE } from './questions.js';
import * as C from './core.js';
import {
  deriverCle, exporterCle, importerCle, chiffrer, dechiffrer, versB64, aleatoire,
  creerInvitation, lireInvitation,
} from './crypto.js';
import { DepotGitHub, DepotDemo, Espace } from './store.js';

const VERSION = '2';
const PARAMS = new URLSearchParams(location.search);
const DEMO = PARAMS.get('demo');
// En démo seulement, ?jour=AAAA-MM-JJ simule une autre date pour tester le passage des jours.
const aujourdhui = () => (DEMO && /^\d{4}-\d{2}-\d{2}$/.test(PARAMS.get('jour') || '') ? PARAMS.get('jour') : C.dateLocale());
const CLE_CONFIG = DEMO ? `nd.config.demo${DEMO}` : 'nd.config';
const racine = document.getElementById('app');
const toast = document.getElementById('toast');

const S = {
  config: null,
  espace: null,
  personnes: [],
  ajouts: [],
  dates: [],
  pensees: [],
  points: {},
  mois: {},
  plusAncien: null,
  aujourdhui: aujourdhui(),
  ajoutDate: false,
  vue: 'jour',
  date: null, // jour ouvert depuis le journal
  edition: false,
  etapeAccueil: 'choix',
  invitation: null,
  occupe: false,
};

// Stockage local : la config (dépôt, jeton, clé) et les brouillons. Tout passe par try/catch.
function lireLocal(cle) {
  try { return JSON.parse(localStorage.getItem(cle)); } catch { return null; }
}
function ecrireLocal(cle, valeur) {
  try {
    if (valeur == null) localStorage.removeItem(cle);
    else localStorage.setItem(cle, JSON.stringify(valeur));
  } catch { /* stockage indisponible */ }
}
const sauverConfig = () => ecrireLocal(CLE_CONFIG, S.config);
const cleBrouillon = (date) => `nd.brouillon.${DEMO || ''}.${date}`;
const CLE_PENSEES_VUES = `nd.pensees.vues.${DEMO || ''}`;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const idHasard = () => [...aleatoire(5)].map((o) => o.toString(16).padStart(2, '0')).join('');

const moi = () => S.personnes.find((p) => p.id === S.config?.moi);
const autre = () => S.personnes.find((p) => p.id !== S.config?.moi);
const nomDe = (id) => S.personnes.find((p) => p.id === id)?.nom || '?';
const jourDe = (date) => S.mois[C.moisDe(date)]?.data?.jours?.[date] || null;
const heure = (iso) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

let minuteurToast;
function signaler(texte, erreur = false) {
  toast.textContent = texte;
  toast.className = `toast visible${erreur ? ' erreur' : ''}`;
  clearTimeout(minuteurToast);
  minuteurToast = setTimeout(() => { toast.className = 'toast'; }, erreur ? 6000 : 2500);
}

async function travail(fn) {
  if (S.occupe) return;
  S.occupe = true;
  afficher();
  try {
    await fn();
  } catch (e) {
    console.error(e);
    signaler(e.message || 'Une erreur est survenue.', true);
  } finally {
    S.occupe = false;
    afficher();
  }
}

// Données

function depotCourant(repo = S.config.repo, jeton = S.config.jeton) {
  return DEMO ? new DepotDemo() : new DepotGitHub(repo, jeton);
}

async function connecter() {
  S.espace = new Espace(depotCourant(), await importerCle(S.config.cle));
  await charger();
}

const videMois = () => ({ data: { jours: {} }, sha: null });

async function charger() {
  S.aujourdhui = aujourdhui();
  const m = C.moisDe(S.aujourdhui);
  const mp = C.moisPrecedent(m);
  const [p, a, mc, mpr, dt, pe, po] = await Promise.all([
    S.espace.lire('personnes.json'),
    S.espace.lire('ajouts.json'),
    S.espace.lire(`mois/${m}.json`),
    S.espace.lire(`mois/${mp}.json`),
    S.espace.lire('dates.json'),
    S.espace.lire('pensees.json'),
    S.espace.lire('points.json'),
  ]);
  S.personnes = p?.data?.personnes || [];
  S.ajouts = a?.data?.questions || [];
  S.dates = dt?.data?.dates || [];
  S.pensees = pe?.data?.pensees || [];
  S.points = po?.data?.points || {};
  S.mois[m] = mc || videMois();
  S.mois[mp] = mpr || videMois();
  if (!S.plusAncien || S.plusAncien > mp) S.plusAncien = mp;
  if (moi()) await assurerQuestion();
}

async function assurerQuestion() {
  const date = S.aujourdhui;
  if (jourDe(date)?.q) return;
  const m = C.moisDe(date);
  const prises = new Set();
  for (const f of Object.values(S.mois)) {
    for (const j of Object.values(f.data?.jours || {})) if (j.q) prises.add(j.q.id);
  }
  const choix = C.choisirQuestion(date, BANQUE, S.ajouts, prises);
  S.mois[m] = await S.espace.modifier(`mois/${m}.json`, (d) => {
    d ||= { jours: {} };
    if (d.jours[date]?.q) return null; // l'autre téléphone l'a déjà posée
    d.jours[date] = { ...(d.jours[date] || {}), q: choix, r: d.jours[date]?.r || {} };
    return d;
  }, 'question du jour') || videMois();
  if (jourDe(date)?.q?.id === choix.id && choix.id.startsWith('a')) {
    const res = await S.espace.modifier('ajouts.json', (d) => {
      const q = d?.questions?.find((x) => x.id === choix.id);
      if (!q || q.pour) return null;
      q.pour = date;
      return d;
    }, 'question utilisée');
    if (res) S.ajouts = res.data.questions;
  }
}

async function rafraichir(silencieux = false) {
  if (!S.espace || S.occupe) return;
  if (silencieux) {
    try { await charger(); } catch { return; }
    // Pas de redessin pendant que quelqu'un tape : les données seront affichées à la prochaine action.
    const actif = document.activeElement;
    if (actif?.matches?.('textarea, input') && racine.contains(actif)) return;
    afficher();
  } else {
    await travail(async () => { await charger(); signaler('À jour'); });
  }
}

// Modifie un jour du fichier du mois. Avec optimiste, l'écran change tout de suite,
// avant la réponse de GitHub (utile pour les réactions, qui doivent paraître instantanées).
async function modifierJour(date, fn, message, optimiste = false) {
  const m = C.moisDe(date);
  if (optimiste && S.mois[m]?.data?.jours?.[date]) {
    const copie = structuredClone(S.mois[m].data);
    if (fn(copie.jours[date]) !== null) {
      S.mois[m] = { ...S.mois[m], data: copie };
      afficher();
    }
  }
  const res = await S.espace.modifier(`mois/${m}.json`, (d) => {
    const j = d?.jours?.[date];
    if (!j) throw new Error('Ce jour est introuvable, actualise l’app.');
    return fn(j) === null ? null : d;
  }, message);
  if (res) S.mois[m] = res;
}

async function repondre(date, texte) {
  await modifierJour(date, (j) => {
    j.r ||= {};
    const avant = j.r[S.config.moi];
    const maintenant = new Date().toISOString();
    j.r[S.config.moi] = avant ? { ...avant, texte, modifie: maintenant } : { texte, le: maintenant };
  }, 'réponse');
}

async function reagir(date, type) {
  await modifierJour(date, (j) => {
    j.reac ||= {};
    if (j.reac[S.config.moi] === type) delete j.reac[S.config.moi];
    else j.reac[S.config.moi] = type;
  }, 'réaction', true);
}

async function commenter(date, texte) {
  await modifierJour(date, (j) => {
    j.com ||= [];
    j.com.push({ id: idHasard(), par: S.config.moi, texte, le: new Date().toISOString() });
  }, 'message');
}

async function supprimerCommentaire(date, id) {
  await modifierJour(date, (j) => {
    const avant = (j.com || []).length;
    j.com = (j.com || []).filter((c) => !(c.id === id && c.par === S.config.moi));
    return j.com.length === avant ? null : j;
  }, 'message retiré', true);
}

async function modifierFichier(chemin, cle, fn, message) {
  const res = await S.espace.modifier(chemin, (d) => fn(d || { [cle]: cle === 'points' ? {} : [] }), message);
  return res?.data?.[cle];
}

async function penserA() {
  const liste = await modifierFichier('pensees.json', 'pensees', (d) => {
    d.pensees.push({ id: idHasard(), de: S.config.moi, le: new Date().toISOString() });
    d.pensees = d.pensees.slice(-100);
    return d;
  }, 'pensée');
  if (liste) S.pensees = liste;
}

function penseesNonVues() {
  const vues = lireLocal(CLE_PENSEES_VUES) || '';
  return S.pensees.filter((p) => p.de !== S.config.moi && p.le > vues);
}

function marquerPenseesVues() {
  const dernieres = S.pensees.filter((p) => p.de !== S.config.moi).map((p) => p.le).sort();
  if (dernieres.length) ecrireLocal(CLE_PENSEES_VUES, dernieres[dernieres.length - 1]);
}

async function modifierAjouts(fn, message) {
  const res = await S.espace.modifier('ajouts.json', (d) => {
    d ||= { questions: [] };
    return fn(d);
  }, message);
  if (res) S.ajouts = res.data.questions;
}

async function modifierPersonnes(fn) {
  const res = await S.espace.modifier('personnes.json', (d) => fn(d || { personnes: [] }), 'personnes');
  if (res) S.personnes = res.data.personnes;
}

async function chargerMoisAncien() {
  const m = C.moisPrecedent(S.plusAncien);
  S.mois[m] = (await S.espace.lire(`mois/${m}.json`)) || videMois();
  S.plusAncien = m;
}

// Mise en place d'un téléphone

async function verifierMeta(depot, cle) {
  const f = await depot.lire('meta.json');
  if (!f) throw new Error('Ce dépôt ne contient pas encore d’espace. Il faut d’abord le créer.');
  const meta = JSON.parse(f.texte);
  try { await dechiffrer(cle, meta.controle); } catch { throw new Error('Ce code secret n’ouvre pas cet espace.'); }
  return meta;
}

async function creerEspace(repo, jeton, code) {
  const depot = depotCourant(repo, jeton);
  await depot.verifierAcces();
  const existant = await depot.lire('meta.json');
  let sel; let cle; let debut;
  if (existant) {
    ({ sel, debut } = JSON.parse(existant.texte));
    cle = await deriverCle(code, sel);
    await verifierMeta(depot, cle);
  } else {
    sel = versB64(aleatoire(16));
    cle = await deriverCle(code, sel);
    debut = C.dateLocale();
    const meta = { version: 1, sel, debut, controle: await chiffrer(cle, 'nous-deux') };
    await depot.ecrire('meta.json', JSON.stringify(meta, null, 2), null, 'création de l’espace');
  }
  S.config = { repo, jeton, sel, debut, cle: await exporterCle(cle), moi: null };
  sauverConfig();
  await connecter();
}

async function rejoindreEspace(invitation, code) {
  const inv = await lireInvitation(invitation, code);
  const depot = depotCourant(inv.repo, inv.jeton);
  const meta = await verifierMeta(depot, inv.cle);
  S.config = { repo: inv.repo, jeton: inv.jeton, sel: inv.sel, debut: meta.debut, cle: await exporterCle(inv.cle), moi: null };
  sauverConfig();
  await connecter();
}

// Affichage

const ICONES = {
  jour: '<path d="M12 3v2M12 19v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M3 12h2M19 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4"/><circle cx="12" cy="12" r="4"/>',
  journal: '<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11M9 8h6"/>',
  questions: '<path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2.5-3 4.5M12 18h.01"/><circle cx="12" cy="12" r="9"/>',
  reglages: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  actualiser: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"/>',
  retour: '<path d="M15 18l-6-6 6-6"/>',
  cadenas: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  nous: '<circle cx="9" cy="12" r="5.5"/><circle cx="15" cy="12" r="5.5"/>',
  coeur: '<path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 7.5 2.8C19.5 15.4 12 20 12 20z"/>',
  rire: '<circle cx="12" cy="12" r="9"/><path d="M8 13.5s1.5 2.5 4 2.5 4-2.5 4-2.5M9 9.5h.01M15 9.5h.01"/>',
  emu: '<path d="M12 3.5s6 6.4 6 10.8a6 6 0 0 1-12 0c0-4.4 6-10.8 6-10.8z"/>',
  bravo: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
  calendrier: '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  meteo: '<path d="M7 19h10a4 4 0 0 0 .6-8 5.5 5.5 0 0 0-10.7 1.6A3.2 3.2 0 0 0 7 19z"/>',
  envoyer: '<path d="M4 12l16-8-6 16-2.5-6.5z"/>',
};
const icone = (nom, classe = '') => `<svg class="ic ${classe}" viewBox="0 0 24 24" aria-hidden="true">${ICONES[nom]}</svg>`;

const REACTIONS = [
  { id: 'coeur', label: 'J’adore' },
  { id: 'rire', label: 'Trop drôle' },
  { id: 'emu', label: 'Ça me touche' },
  { id: 'bravo', label: 'Bien vu' },
];
const labelReaction = (id) => REACTIONS.find((r) => r.id === id)?.label || '';

function quandCourt(iso) {
  const d = C.dateLocale(new Date(iso));
  if (d === S.aujourdhui) return `à ${heure(iso)}`;
  if (d === C.jourPrecedent(S.aujourdhui)) return `hier à ${heure(iso)}`;
  return `le ${C.formatDate(d, S.aujourdhui)}`;
}

const LOGO = `<svg class="logo" viewBox="0 0 512 512" aria-hidden="true"><rect width="512" height="512" rx="120" fill="var(--accent)"/><circle cx="206" cy="256" r="110" fill="none" stroke="#fbf1e8" stroke-width="30"/><circle cx="306" cy="256" r="110" fill="none" stroke="#fbf1e8" stroke-width="30" opacity=".7"/></svg>`;

const estInstallee = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function aideInstallation() {
  return `<details class="aide">
    <summary>Mettre l’app sur l’écran d’accueil</summary>
    <p><strong>iPhone</strong> : ouvre cette page dans Safari, touche le bouton Partager, puis « Sur l’écran d’accueil ».</p>
    <p><strong>Android</strong> : dans Chrome, menu ⋮ puis « Ajouter à l’écran d’accueil » ou « Installer l’application ».</p>
    <p>Fais-le <strong>avant</strong> de te connecter : sur iPhone, l’app de l’écran d’accueil ne voit pas ce que tu as saisi dans Safari.</p>
  </details>`;
}

function vueAccueil() {
  const installe = estInstallee();
  if (S.etapeAccueil === 'creer') {
    return `<section class="accueil">
      <button class="lien retour" data-action="accueil-choix">${icone('retour')} Retour</button>
      <h1>Créer notre espace</h1>
      <p class="sous">À faire une seule fois, sur un seul téléphone. L’autre rejoindra avec une invitation.</p>
      <form data-form="creer" class="pile" autocomplete="off">
        <label>Dépôt GitHub privé<input name="repo" required placeholder="pseudo/nous-deux-data" autocapitalize="off" spellcheck="false"></label>
        <label>Jeton GitHub<input name="jeton" type="password" required autocapitalize="off" spellcheck="false" placeholder="github_pat_…"></label>
        <label>Code secret à vous deux<input name="code" type="password" required minlength="6" autocapitalize="off" placeholder="au moins 6 caractères"></label>
        <label>Le même code, encore une fois<input name="code2" type="password" required minlength="6" autocapitalize="off"></label>
        <p class="note">Le code secret chiffre vos réponses : même GitHub ne peut pas les lire. Choisis une phrase que vous retiendrez tous les deux. Perdu, il ne se récupère pas.</p>
        <button class="btn" ${S.occupe ? 'disabled' : ''}>${S.occupe ? 'Création…' : 'Créer l’espace'}</button>
      </form>
      <details class="aide"><summary>Comment obtenir le jeton ?</summary>
        <ol>
          <li>Sur github.com : Settings, Developer settings, Personal access tokens, <em>Fine-grained tokens</em>, Generate new token.</li>
          <li>Repository access : <em>Only select repositories</em>, et choisis uniquement le dépôt privé de vos réponses.</li>
          <li>Permissions : <em>Contents</em> en <em>Read and write</em>. Rien d’autre.</li>
          <li>Expiration : la plus longue proposée. Génère, copie, colle ici.</li>
        </ol>
      </details>
    </section>`;
  }
  if (S.etapeAccueil === 'rejoindre') {
    return `<section class="accueil">
      <button class="lien retour" data-action="accueil-choix">${icone('retour')} Retour</button>
      <h1>Rejoindre l’espace</h1>
      <p class="sous">Colle l’invitation reçue, puis tape le code secret que l’autre t’a donné de vive voix.</p>
      <form data-form="rejoindre" class="pile" autocomplete="off">
        <label>Invitation<textarea name="invitation" required rows="4" spellcheck="false" autocapitalize="off" placeholder="ND1.…"></textarea></label>
        <label>Code secret<input name="code" type="password" required autocapitalize="off"></label>
        <button class="btn" ${S.occupe ? 'disabled' : ''}>${S.occupe ? 'Connexion…' : 'Rejoindre'}</button>
      </form>
    </section>`;
  }
  return `<section class="accueil centre">
    ${LOGO}
    <h1 class="titre-app">Nous deux</h1>
    <p class="sous">Une question par jour, rien que pour vous deux. Chacun répond, et la réponse de l’autre se dévoile quand on a soi-même répondu.</p>
    <div class="pile">
      <button class="btn" data-action="accueil-creer">Créer notre espace</button>
      <button class="btn secondaire" data-action="accueil-rejoindre">J’ai reçu une invitation</button>
    </div>
    ${installe ? '' : aideInstallation()}
    ${DEMO ? `<p class="note">Mode démo ${esc(DEMO)} : les données restent dans ce navigateur.</p>` : ''}
  </section>`;
}

function vueQui() {
  const places = S.personnes.length < 2;
  return `<section class="accueil">
    <h1>Qui es-tu ?</h1>
    <p class="sous">Ce téléphone retiendra ton choix.</p>
    <div class="pile">
      ${S.personnes.map((p) => `<button class="btn secondaire" data-action="etre" data-id="${esc(p.id)}">Je suis ${esc(p.nom)}</button>`).join('')}
    </div>
    ${places ? `<form data-form="nouveau" class="pile">
      <label>${S.personnes.length ? 'Ou bien, ton prénom' : 'Ton prénom'}<input name="nom" required maxlength="30" autocomplete="given-name"></label>
      <button class="btn" ${S.occupe ? 'disabled' : ''}>C’est moi</button>
    </form>` : ''}
    <button class="lien" data-action="deconnecter">Annuler et déconnecter ce téléphone</button>
  </section>`;
}

function blocAutre(j, etat) {
  const a = autre();
  if (!a) {
    return `<div class="carte attente"><p>Personne n’a encore rejoint l’espace avec toi. Envoie une invitation depuis les réglages.</p></div>`;
  }
  const r = j.r?.[a.id];
  if (!etat.autreARepondu) {
    return `<div class="carte attente"><p><strong>${esc(a.nom)}</strong> n’a pas encore répondu.</p></div>`;
  }
  if (!etat.jaiRepondu) {
    return `<div class="carte verrou">${icone('cadenas')}<p><strong>${esc(a.nom)}</strong> a répondu. Réponds à ton tour pour découvrir sa réponse.</p></div>`;
  }
  const maReac = j.reac?.[moi().id];
  const date = j.date;
  return `<div class="carte reponse autre">
    <div class="entete"><span class="qui">${esc(a.nom)}</span><span class="quand">${r.modifie ? 'modifiée' : heure(r.le)}</span></div>
    <p class="texte">${esc(r.texte)}</p>
    <div class="reactions" role="group" aria-label="Réagir à la réponse de ${esc(a.nom)}">
      ${REACTIONS.map((x) => `<button class="reac ${maReac === x.id ? 'active' : ''}" data-action="reagir" data-type="${x.id}" data-date="${date}" aria-pressed="${maReac === x.id}" aria-label="${x.label}" title="${x.label}">${icone(x.id)}</button>`).join('')}
      ${maReac ? `<span class="reac-label">${labelReaction(maReac)}</span>` : ''}
    </div>
  </div>`;
}

// La réaction que l'autre a laissée sur ma réponse.
function reactionRecue(j) {
  const a = autre();
  const t = a && j.reac?.[a.id];
  return t ? `<p class="reac-recue">${icone(t, t === 'rire' ? '' : 'plein')}<span><strong>${esc(a.nom)}</strong> : ${labelReaction(t)}</span></p>` : '';
}

function blocDiscussion(j, date) {
  const coms = j.com || [];
  const m = moi();
  return `<section class="discussion" aria-label="Discussion">
    ${coms.length ? `<div class="fil">${coms.map((c) => `<div class="bulle ${c.par === m.id ? 'moi' : 'autre'}">
        <p class="texte">${esc(c.texte)}</p>
        <span class="quand">${c.par === m.id ? '' : `${esc(nomDe(c.par))} · `}${heure(c.le)}${c.par === m.id ? ` · <button class="lien petit" data-action="suppr-com" data-id="${esc(c.id)}" data-date="${date}">Retirer</button>` : ''}</span>
      </div>`).join('')}</div>` : ''}
    <form data-form="commenter" data-date="${date}" class="saisie-com">
      <label class="cache" for="com">Ajouter un message</label>
      <textarea id="com" name="texte" rows="1" maxlength="1000" required data-brouillon="com-${date}" placeholder="${coms.length ? 'Répondre…' : 'Rebondir sur vos réponses…'}">${esc(lireLocal(cleBrouillon(`com-${date}`)) ?? '')}</textarea>
      <button class="envoi" aria-label="Envoyer le message" ${S.occupe ? 'disabled' : ''}>${icone('envoyer')}</button>
    </form>
  </section>`;
}

function blocPensees() {
  const a = autre();
  const nv = penseesNonVues();
  if (!a || !nv.length) return '';
  const derniere = nv[nv.length - 1];
  const fois = nv.length > 1 ? ` ${nv.length} fois` : '';
  return `<div class="carte pensee">
    ${icone('coeur', 'plein')}
    <div>
      <p><strong>${esc(a.nom)}</strong> a pensé à toi${fois}</p>
      <p class="note">${nv.length > 1 ? 'la dernière fois ' : ''}${quandCourt(derniere.le)}</p>
    </div>
    <div class="actions">
      <button class="lien petit" data-action="pensee-vue">OK</button>
      <button class="btn petit" data-action="pensee-retour">Moi aussi</button>
    </div>
  </div>`;
}

function blocProchaineDate() {
  const d = C.datesAVenir(S.dates, S.aujourdhui)[0];
  if (!d || d.dans > 60) return '';
  const ans = d.ans > 0 ? ` · <span class="nowrap">${d.ans} an${d.ans > 1 ? 's' : ''}</span>` : '';
  return `<button class="rappel-date ${d.dans === 0 ? 'jour-j' : ''}" data-action="vue" data-vue="nous">
    ${icone('calendrier')}<span><strong>${esc(d.titre)}</strong>${ans}</span><span class="dans">${C.libelleDans(d.dans)}</span>
  </button>`;
}

function blocPoint() {
  const cle = C.fenetrePoint(S.aujourdhui);
  if (!cle) return '';
  return cartePoint(cle, true);
}

function cartePoint(cle, saisie) {
  const m = moi();
  const a = autre();
  const p = S.points[cle] || {};
  const mien = p[m.id];
  const sien = a && p[a.id];
  const titre = `<div class="entete"><span class="qui">${icone('meteo')} Le point de la semaine</span>${saisie ? '' : `<span class="quand">semaine du ${esc(C.formatDate(C.ajouterJours(cle, -6), S.aujourdhui))}</span>`}</div>`;
  if (!mien) {
    if (!saisie) return '';
    return `<form class="carte point" data-form="point" data-cle="${cle}">
      ${titre}
      <p class="sous">Comment s’est passée votre semaine à deux ?${cle !== S.aujourdhui ? ' Il est encore temps de répondre.' : ''}</p>
      <fieldset class="notes"><legend>Ta note pour notre semaine</legend>
        ${Array.from({ length: 10 }, (_, i) => `<label class="chip"><input type="radio" name="note" value="${i + 1}" required><span>${i + 1}</span></label>`).join('')}
      </fieldset>
      <label>Un merci pour cette semaine <span class="facultatif">facultatif</span><textarea name="merci" rows="2" maxlength="500"></textarea></label>
      <label>Ce dont tu aurais besoin la semaine prochaine <span class="facultatif">facultatif</span><textarea name="besoin" rows="2" maxlength="500"></textarea></label>
      <button class="btn" ${S.occupe ? 'disabled' : ''}>Envoyer mon point</button>
    </form>`;
  }
  const detail = (nom, x) => `<div class="point-perso">
      <div class="note-grande"><span>${x.note}</span>/10</div>
      <div><p class="qui">${esc(nom)}</p>
        ${x.merci ? `<p class="texte"><span class="etiquette">Merci :</span> ${esc(x.merci)}</p>` : ''}
        ${x.besoin ? `<p class="texte"><span class="etiquette">Besoin :</span> ${esc(x.besoin)}</p>` : ''}
      </div>
    </div>`;
  let lautre;
  if (!a) lautre = '';
  else if (!sien) lautre = `<p class="note">${esc(a.nom)} n’a pas encore fait son point.</p>`;
  else lautre = detail(a.nom, sien);
  return `<div class="carte point">${titre}${detail('Toi', mien)}${lautre}</div>`;
}

function vueJour(date) {
  const j0 = jourDe(date);
  const detail = date !== S.aujourdhui;
  const haut = detail
    ? `<button class="lien retour" data-action="fermer-jour">${icone('retour')} Journal</button>`
    : `${blocPensees()}${blocProchaineDate()}`;
  if (!j0?.q) {
    return `${haut}<p class="vide">${S.occupe ? 'Chargement de la question…' : 'Pas de question ce jour-là.'}</p>`;
  }
  const j = { ...j0, date };
  const m = moi();
  const etat = C.etatJour(j, m.id, autre()?.id);
  const mienne = j.r?.[m.id];
  const brouillon = lireLocal(cleBrouillon(date));
  const ecrire = !mienne || S.edition;
  const surprise = j.q.par ? `<p class="surprise">Question glissée par ${esc(j.q.par === m.id ? 'toi' : nomDe(j.q.par))}</p>` : '';

  const monBloc = ecrire
    ? `<form data-form="repondre" data-date="${date}" class="carte reponse moi edition">
        <label class="qui" for="rep">Ta réponse</label>
        <textarea id="rep" name="texte" rows="5" required maxlength="4000" data-brouillon="${date}" placeholder="Écris ce qui te vient…">${esc(brouillon ?? mienne?.texte ?? '')}</textarea>
        <div class="actions">
          ${S.edition ? '<button type="button" class="lien" data-action="annuler-edition">Annuler</button>' : ''}
          <button class="btn" ${S.occupe ? 'disabled' : ''}>${S.edition ? 'Enregistrer' : 'Envoyer'}</button>
        </div>
      </form>`
    : `<div class="carte reponse moi">
        <div class="entete"><span class="qui">Toi</span><button class="lien petit" data-action="editer">Modifier</button></div>
        <p class="texte">${esc(mienne.texte)}</p>
        ${etat.voirAutre ? reactionRecue(j) : ''}
      </div>`;

  return `${haut}
    <p class="date">${esc(C.nomDuJour(date, S.aujourdhui))}${detail ? '' : ` · ${esc(C.formatDate(date, S.aujourdhui))}`}</p>
    <h2 class="question">${esc(j.q.texte)}</h2>
    ${surprise}
    ${monBloc}
    ${blocAutre(j, etat)}
    ${etat.voirAutre ? blocDiscussion(j, date) : ''}
    ${detail ? '' : blocPoint()}`;
}

function vueJournal() {
  const m = moi();
  const a = autre();
  const jours = [];
  for (const f of Object.values(S.mois)) {
    for (const [date, j] of Object.entries(f.data?.jours || {})) if (j.q) jours.push([date, j]);
  }
  jours.sort((x, y) => y[0].localeCompare(x[0]));
  const s = C.serie(jourDe, a ? [m.id, a.id] : [m.id], S.aujourdhui);
  const plus = S.config.debut && S.plusAncien > C.moisDe(S.config.debut);

  // Les points de la semaine s'intercalent à leur dimanche, sauf celui en cours (déjà sur l'écran du jour).
  const pointEnCours = C.fenetrePoint(S.aujourdhui);
  const plusVieux = jours.length ? jours[jours.length - 1][0] : S.aujourdhui;
  const elements = [
    ...jours.map(([date, j]) => ({ date, ordre: 1, j })),
    ...Object.keys(S.points)
      .filter((cle) => cle !== pointEnCours && cle >= plusVieux && S.points[cle][m.id])
      .map((cle) => ({ date: cle, ordre: 0, point: cle })),
  ].sort((x, y) => y.date.localeCompare(x.date) || x.ordre - y.ordre);

  const cartes = elements.map((el) => {
    if (el.point) return cartePoint(el.point, false);
    const { date, j } = el;
    const etat = C.etatJour(j, m.id, a?.id);
    let statut;
    if (etat.complet) statut = '<span class="pastille ok">Vous avez répondu tous les deux</span>';
    else if (!etat.jaiRepondu) statut = `<span class="pastille toi">${etat.autreARepondu ? `${esc(a.nom)} t’attend` : 'À toi de répondre'}</span>`;
    else statut = `<span class="pastille">${a ? `En attente de ${esc(a.nom)}` : 'En attente'}</span>`;
    const n = etat.voirAutre ? (j.com || []).length : 0;
    return `<button class="carte ligne" data-action="ouvrir" data-date="${date}">
      <span class="date">${esc(C.nomDuJour(date, S.aujourdhui))}</span>
      <span class="question petite">${esc(j.q.texte)}</span>
      <span class="pastilles">${statut}${n ? `<span class="pastille">${n} message${n > 1 ? 's' : ''}</span>` : ''}</span>
    </button>`;
  }).join('');

  return `<h2 class="titre">Journal</h2>
    ${s > 1 ? `<p class="serie">${s} jours d’affilée à répondre tous les deux</p>` : ''}
    <div class="pile">${cartes || '<p class="vide">Rien pour l’instant.</p>'}</div>
    ${plus ? `<button class="btn secondaire" data-action="plus-ancien" ${S.occupe ? 'disabled' : ''}>Voir le mois d’avant</button>` : ''}`;
}

function blocDates() {
  const avenir = C.datesAVenir(S.dates, S.aujourdhui);
  const passees = S.dates.filter((d) => !avenir.some((x) => x.id === d.id));
  const ligne = (d) => {
    const ans = d.ans > 0 ? ` · ${d.ans} an${d.ans > 1 ? 's' : ''}` : '';
    return `<li class="carte ligne-date ${d.dans === 0 ? 'jour-j' : ''}">
      <div class="compte"><span class="nombre">${d.dans === 0 ? '!' : d.dans}</span><span class="unite">${d.dans === 0 ? 'jour J' : d.dans === 1 ? 'jour' : 'jours'}</span></div>
      <div class="infos"><strong>${esc(d.titre)}</strong><span class="note">${esc(C.formatDate(d.prochaine, S.aujourdhui))}${ans}${d.annuel ? ' · chaque année' : ''}</span></div>
      <button class="lien petit" data-action="suppr-date" data-id="${esc(d.id)}" aria-label="Retirer ${esc(d.titre)}">Retirer</button>
    </li>`;
  };
  return `<h2 class="titre">Nos dates</h2>
    ${avenir.length ? `<ul class="pile liste">${avenir.map(ligne).join('')}</ul>` : '<p class="sous">Anniversaire de couple, retrouvailles, vacances : ajoutez vos dates, le compte à rebours s’affiche sur l’écran du jour.</p>'}
    ${S.ajoutDate
      ? `<form data-form="date" class="pile carte">
          <label>Quoi ?<input name="titre" required maxlength="60" placeholder="Notre anniversaire, les vacances…"></label>
          <label>Quand ?<input name="date" type="date" required></label>
          <label class="case"><input type="checkbox" name="annuel" value="1"> Revient chaque année</label>
          <div class="actions">
            <button type="button" class="lien" data-action="date-annuler">Annuler</button>
            <button class="btn" ${S.occupe ? 'disabled' : ''}>Ajouter</button>
          </div>
        </form>`
      : '<button class="btn secondaire" data-action="date-ouvrir">Ajouter une date</button>'}
    ${passees.length ? `<details class="aide"><summary>Dates passées (${passees.length})</summary>
        <ul class="liste">${passees.map((d) => `<li class="ligne-q"><span>${esc(d.titre)}, ${esc(C.formatDate(d.date, S.aujourdhui))}</span><button class="lien petit" data-action="suppr-date" data-id="${esc(d.id)}">Retirer</button></li>`).join('')}</ul>
      </details>` : ''}`;
}

function vueNous() {
  const m = moi();
  const a = autre();
  const enAttente = S.ajouts.filter((q) => !q.pour);
  const miennes = enAttente.filter((q) => q.par === m.id);
  const siennes = enAttente.filter((q) => q.par !== m.id);
  return `${blocDates()}
    <h2 class="titre espace-haut">Vos questions</h2>
    <p class="sous">Une question ajoutée passe avant celles de l’app, dès le prochain jour sans question. ${a ? `${esc(a.nom)} ne la verra que ce jour-là.` : ''}</p>
    <form data-form="ajouter" class="pile">
      <label class="cache" for="nq">Nouvelle question</label>
      <textarea id="nq" name="texte" rows="3" required maxlength="300" placeholder="Ta question…"></textarea>
      <button class="btn" ${S.occupe ? 'disabled' : ''}>Ajouter</button>
    </form>
    ${siennes.length ? `<p class="carte attente">${esc(a?.nom || 'L’autre')} a glissé ${siennes.length === 1 ? 'une question surprise' : `${siennes.length} questions surprises`}.</p>` : ''}
    ${miennes.length ? `<h3 class="soustitre">Tes questions à venir</h3>
      <ul class="pile liste">${miennes.map((q) => `<li class="carte ligne-q"><span>${esc(q.texte)}</span><button class="lien petit" data-action="suppr-q" data-id="${esc(q.id)}">Retirer</button></li>`).join('')}</ul>` : ''}`;
}

function vueReglages() {
  const m = moi();
  return `<h2 class="titre">Réglages</h2>
    <form data-form="renommer" class="pile carte">
      <label>Ton prénom<input name="nom" required maxlength="30" value="${esc(m.nom)}"></label>
      <button class="btn secondaire" ${S.occupe ? 'disabled' : ''}>Enregistrer</button>
    </form>
    <div class="pile carte">
      <h3 class="soustitre">Inviter l’autre téléphone</h3>
      <p class="note">L’invitation contient l’accès au dépôt, chiffré avec votre code secret. Envoie-la par message, et donne le code secret de vive voix.</p>
      ${S.invitation
        ? `<textarea readonly rows="4" class="invitation" data-select>${esc(S.invitation)}</textarea>
           <div class="actions">
             ${navigator.share ? '<button class="btn secondaire" data-action="partager-invit">Partager</button>' : ''}
             <button class="btn" data-action="copier-invit">Copier</button>
           </div>`
        : `<button class="btn secondaire" data-action="creer-invit">Créer une invitation</button>`}
    </div>
    ${estInstallee() ? '' : `<div class="carte">${aideInstallation()}</div>`}
    <div class="pile carte">
      <button class="btn danger" data-action="deconnecter">Déconnecter ce téléphone</button>
      <p class="note">Les réponses restent dans le dépôt. Pour revenir, il faudra une invitation et le code secret.</p>
    </div>
    <p class="note centre">Nous deux, version ${VERSION}${DEMO ? ` · démo ${esc(DEMO)}` : ''}</p>`;
}

function afficher() {
  if (!S.config) { racine.innerHTML = vueAccueil(); return; }
  if (!S.espace) {
    racine.innerHTML = `<section class="accueil centre">${LOGO}<p class="sous">${S.occupe ? 'Connexion…' : 'Impossible de joindre GitHub.'}</p>${S.occupe ? '' : '<button class="btn" data-action="reconnecter">Réessayer</button>'}</section>`;
    return;
  }
  if (!moi()) { racine.innerHTML = vueQui(); return; }

  let contenu;
  if (S.vue === 'journal') contenu = S.date ? vueJour(S.date) : vueJournal();
  else if (S.vue === 'nous') contenu = vueNous();
  else if (S.vue === 'reglages') contenu = vueReglages();
  else contenu = vueJour(S.aujourdhui);

  const onglet = (id, label) => `<button class="onglet" data-action="vue" data-vue="${id}" ${S.vue === id ? 'aria-current="page"' : ''}>${icone(id)}<span>${label}</span></button>`;
  racine.innerHTML = `
    <header class="barre">
      <span class="marque">Nous deux</span>
      <span class="outils">
        ${autre() ? `<button class="icone-btn penser" data-action="penser" aria-label="Envoyer « Je pense à toi » à ${esc(autre().nom)}">${icone('coeur')}</button>` : ''}
        <button class="icone-btn ${S.occupe ? 'tourne' : ''}" data-action="actualiser" aria-label="Actualiser">${icone('actualiser')}</button>
      </span>
    </header>
    <main class="contenu">${contenu}</main>
    <nav class="onglets" aria-label="Navigation">
      ${onglet('jour', 'Aujourd’hui')}${onglet('journal', 'Journal')}${onglet('nous', 'À deux')}${onglet('reglages', 'Réglages')}
    </nav>`;
}

// Événements

racine.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-action]');
  if (!b) return;
  const action = b.dataset.action;
  switch (action) {
    case 'accueil-creer': S.etapeAccueil = 'creer'; afficher(); break;
    case 'accueil-rejoindre': S.etapeAccueil = 'rejoindre'; afficher(); break;
    case 'accueil-choix': S.etapeAccueil = 'choix'; afficher(); break;
    case 'vue':
      S.vue = b.dataset.vue; S.date = null; S.edition = false;
      afficher(); window.scrollTo(0, 0); break;
    case 'ouvrir': S.date = b.dataset.date === S.aujourdhui ? null : b.dataset.date; if (!S.date) S.vue = 'jour'; S.edition = false; afficher(); window.scrollTo(0, 0); break;
    case 'fermer-jour': S.date = null; S.edition = false; afficher(); break;
    case 'editer': S.edition = true; afficher(); racine.querySelector('textarea')?.focus(); break;
    case 'annuler-edition': {
      const d = S.date || S.aujourdhui;
      ecrireLocal(cleBrouillon(d), null);
      S.edition = false; afficher(); break;
    }
    case 'actualiser': rafraichir(); break;
    case 'reconnecter': travail(connecter); break;
    case 'etre':
      S.config.moi = b.dataset.id; sauverConfig();
      travail(assurerQuestion); break;
    case 'plus-ancien': travail(chargerMoisAncien); break;
    case 'reagir': travail(() => reagir(b.dataset.date, b.dataset.type)); break;
    case 'suppr-com': travail(() => supprimerCommentaire(b.dataset.date, b.dataset.id)); break;
    case 'penser':
    case 'pensee-retour':
      if (action === 'pensee-retour') marquerPenseesVues();
      travail(async () => {
        await penserA();
        signaler(`${autre()?.nom || 'L’autre'} le verra à sa prochaine ouverture`);
      });
      break;
    case 'pensee-vue': marquerPenseesVues(); afficher(); break;
    case 'date-ouvrir': S.ajoutDate = true; afficher(); racine.querySelector('form[data-form=date] input')?.focus(); break;
    case 'date-annuler': S.ajoutDate = false; afficher(); break;
    case 'suppr-date': {
      const id = b.dataset.id;
      const d = S.dates.find((x) => x.id === id);
      if (!d || !confirm(`Retirer « ${d.titre} » ?`)) return;
      travail(async () => {
        const l = await modifierFichier('dates.json', 'dates', (x) => {
          x.dates = x.dates.filter((y) => y.id !== id);
          return x;
        }, 'date retirée');
        if (l) S.dates = l;
      });
      break;
    }
    case 'suppr-q': {
      const id = b.dataset.id;
      travail(() => modifierAjouts((d) => {
        const q = d.questions.find((x) => x.id === id);
        if (!q || q.pour) return null;
        d.questions = d.questions.filter((x) => x.id !== id);
        return d;
      }, 'question retirée'));
      break;
    }
    case 'creer-invit':
      travail(async () => {
        S.invitation = await creerInvitation(S.espace.cle, S.config.sel, S.config.repo || 'demo', S.config.jeton || 'demo');
      });
      break;
    case 'copier-invit':
      try { await navigator.clipboard.writeText(S.invitation); signaler('Invitation copiée'); } catch {
        racine.querySelector('[data-select]')?.select(); signaler('Sélectionne le texte et copie-le.');
      }
      break;
    case 'partager-invit':
      try { await navigator.share({ title: 'Nous deux', text: S.invitation }); } catch { /* partage annulé */ }
      break;
    case 'deconnecter':
      if (!confirm('Déconnecter ce téléphone ? Les réponses restent dans le dépôt.')) return;
      ecrireLocal(CLE_CONFIG, null);
      Object.assign(S, { config: null, espace: null, personnes: [], ajouts: [], dates: [], pensees: [], points: {}, ajoutDate: false, mois: {}, plusAncien: null, vue: 'jour', date: null, invitation: null, etapeAccueil: 'choix' });
      afficher();
      break;
    default:
  }
});

racine.addEventListener('submit', (e) => {
  e.preventDefault();
  document.activeElement?.blur();
  const f = e.target;
  const v = Object.fromEntries(new FormData(f));
  const type = f.dataset.form;
  if (type === 'creer') {
    if (v.code !== v.code2) { signaler('Les deux codes secrets ne sont pas identiques.', true); return; }
    travail(() => creerEspace(v.repo.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\/$/, ''), v.jeton.trim(), v.code));
  } else if (type === 'rejoindre') {
    travail(() => rejoindreEspace(v.invitation, v.code));
  } else if (type === 'nouveau') {
    const nom = v.nom.trim();
    if (!nom) return;
    const id = idHasard();
    travail(async () => {
      await modifierPersonnes((d) => {
        if (d.personnes.length >= 2) throw new Error('Cet espace a déjà ses deux personnes.');
        d.personnes.push({ id, nom });
        return d;
      });
      S.config.moi = id;
      sauverConfig();
      await assurerQuestion();
    });
  } else if (type === 'repondre') {
    const texte = v.texte.trim();
    if (!texte) return;
    const date = f.dataset.date;
    travail(async () => {
      await repondre(date, texte);
      ecrireLocal(cleBrouillon(date), null);
      S.edition = false;
      signaler('Réponse envoyée');
    });
  } else if (type === 'ajouter') {
    const texte = v.texte.trim();
    if (!texte) return;
    travail(async () => {
      await modifierAjouts((d) => {
        d.questions.push({ id: `a${idHasard()}`, texte, par: S.config.moi, le: new Date().toISOString() });
        return d;
      }, 'question ajoutée');
      signaler('Question ajoutée');
    });
  } else if (type === 'commenter') {
    const texte = v.texte.trim();
    if (!texte) return;
    const date = f.dataset.date;
    travail(async () => {
      await commenter(date, texte);
      ecrireLocal(cleBrouillon(`com-${date}`), null);
    });
  } else if (type === 'date') {
    const titre = v.titre.trim();
    if (!titre || !/^\d{4}-\d{2}-\d{2}$/.test(v.date)) return;
    travail(async () => {
      const l = await modifierFichier('dates.json', 'dates', (x) => {
        x.dates.push({ id: idHasard(), titre, date: v.date, annuel: Boolean(v.annuel), par: S.config.moi });
        return x;
      }, 'date ajoutée');
      if (l) S.dates = l;
      S.ajoutDate = false;
      signaler('Date ajoutée');
    });
  } else if (type === 'point') {
    const cle = f.dataset.cle;
    const note = Number(v.note);
    if (!(note >= 1 && note <= 10)) { signaler('Choisis une note de 1 à 10.', true); return; }
    travail(async () => {
      const l = await modifierFichier('points.json', 'points', (x) => {
        x.points[cle] ||= {};
        x.points[cle][S.config.moi] = { note, merci: (v.merci || '').trim(), besoin: (v.besoin || '').trim(), le: new Date().toISOString() };
        return x;
      }, 'point de la semaine');
      if (l) S.points = l;
      signaler('Point envoyé');
    });
  } else if (type === 'renommer') {
    const nom = v.nom.trim();
    if (!nom) return;
    travail(async () => {
      await modifierPersonnes((d) => {
        const p = d.personnes.find((x) => x.id === S.config.moi);
        if (!p || p.nom === nom) return null;
        p.nom = nom;
        return d;
      });
      signaler('Prénom enregistré');
    });
  }
});

racine.addEventListener('input', (e) => {
  const d = e.target.dataset?.brouillon;
  if (d) ecrireLocal(cleBrouillon(d), e.target.value);
});

racine.addEventListener('focusin', (e) => {
  if (e.target.matches('[data-select]')) e.target.select();
});

// Retour sur l'app : on relit les réponses, et on passe au jour suivant après minuit.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.espace && moi()) rafraichir(true);
});

if ('serviceWorker' in navigator && !DEMO) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

S.config = lireLocal(CLE_CONFIG);
if (S.config) travail(connecter);
else afficher();
