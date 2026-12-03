import { BANQUE } from './questions.js';
import { JEUX, LISTES_DEPART, PARCOURS, SORTIES } from './jeux.js';
import * as C from './core.js';
import {
  deriverCle, exporterCle, importerCle, chiffrer, dechiffrer, versB64, aleatoire,
  creerInvitation, lireInvitation,
} from './crypto.js';
import { DepotGitHub, DepotDemo, Espace } from './store.js';

const VERSION = '6';
const PARAMS = new URLSearchParams(location.search);
const DEMO = PARAMS.get('demo');
// En démo seulement, ?jour=AAAA-MM-JJ simule une autre date pour tester le passage des jours.
const aujourdhui = () => (DEMO && /^\d{4}-\d{2}-\d{2}$/.test(PARAMS.get('jour') || '') ? PARAMS.get('jour') : C.dateLocale());
const CLE_CONFIG = DEMO ? `nd.config.demo${DEMO}` : 'nd.config';
const racine = document.getElementById('app');
const toast = document.getElementById('toast');

// Navigation : chaque écran a son adresse (#/nous/liste/films), ce qui fait marcher le bouton retour du téléphone.
const VUES = ['jour', 'questions', 'histoire', 'nous', 'reglages'];
function lireRoute() {
  const morceaux = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map((x) => {
    try { return decodeURIComponent(x); } catch { return x; }
  });
  const [vue, sous = null, id = null] = morceaux;
  return VUES.includes(vue) ? { vue, sous, id } : { vue: 'jour', sous: null, id: null };
}
const adresse = (r) => `#/${[r.vue, r.sous, r.id].filter(Boolean).map(encodeURIComponent).join('/')}`;

// État de l'app. Tout repart de zéro à la déconnexion.
const etatInitial = () => ({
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
});
const S = etatInitial();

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
const CLE_BIENVENUE = `nd.bienvenue.${DEMO || ''}`;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const idHasard = () => [...aleatoire(5)].map((o) => o.toString(16).padStart(2, '0')).join('');

const moi = () => S.personnes.find((p) => p.id === S.config?.moi);
const autre = () => S.personnes.find((p) => p.id !== S.config?.moi);
const nomDe = (id) => S.personnes.find((p) => p.id === id)?.nom || '?';
const jourDe = (date) => S.mois[C.moisDe(date)]?.data?.jours?.[date] || null;
const pl = (n, un, plusieurs) => (n > 1 ? plusieurs : un);
const ouvert = (cle) => (S.ouverts.has(cle) ? 'open' : '');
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
  const [p, a, mc, mpr, dt, pe, po, mo, le, li, pa, ca] = await Promise.all([
    S.espace.lire('personnes.json'),
    S.espace.lire('ajouts.json'),
    S.espace.lire(`mois/${m}.json`),
    S.espace.lire(`mois/${mp}.json`),
    S.espace.lire('dates.json'),
    S.espace.lire('pensees.json'),
    S.espace.lire('points.json'),
    S.espace.lire('moments.json'),
    S.espace.lire('lettres.json'),
    S.espace.lire('listes.json'),
    S.espace.lire('parcours.json'),
    S.espace.lire('cadeaux.json'),
  ]);
  S.personnes = p?.data?.personnes || [];
  S.ajouts = a?.data?.questions || [];
  S.dates = dt?.data?.dates || [];
  S.pensees = pe?.data?.pensees || [];
  S.points = po?.data?.points || {};
  S.moments = mo?.data?.moments || [];
  S.lettres = le?.data?.lettres || [];
  S.listes = li?.data?.listes || null;
  S.parcours = pa?.data || { actif: null, termines: [] };
  S.cadeaux = ca?.data?.idees || [];
  S.mois[m] = mc || videMois();
  S.mois[mp] = mpr || videMois();
  if (!S.plusAncien || S.plusAncien > mp) S.plusAncien = mp;
  if (moi()) await assurerQuestion();
}

async function assurerQuestion() {
  const date = S.aujourdhui;
  const actif = S.parcours.actif;
  if (actif && S.plusAncien && C.moisDe(actif.debut) < S.plusAncien) await chargerDepuis(C.moisDe(actif.debut));
  let faites = C.etapesParcours(actif, tousLesJours());
  if (C.parcoursFini(actif, PARCOURS, faites)) { await cloreParcours(); faites = 0; }
  if (jourDe(date)?.q) return;
  const m = C.moisDe(date);
  const prises = new Set();
  for (const f of Object.values(S.mois)) {
    for (const j of Object.values(f.data?.jours || {})) if (j.q) prises.add(j.q.id);
  }
  const choix = C.questionParcours(date, S.parcours.actif, PARCOURS, faites) || C.choisirQuestion(date, BANQUE, S.ajouts, prises);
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

// Devine sa réponse

async function deviner(date, texte) {
  await modifierJour(date, (j) => {
    j.devine ||= {};
    j.devine[S.config.moi] = { texte, le: new Date().toISOString() };
  }, 'pronostic');
}

// C'est la personne devinée qui juge le pronostic.
async function juger(date, verdict) {
  const a = autre();
  await modifierJour(date, (j) => {
    const d = j.devine?.[a?.id];
    if (!d) return null;
    if (d.verdict === verdict) delete d.verdict;
    else d.verdict = verdict;
  }, 'verdict', true);
}

// Photos : réduites à 1280 px et moins de 450 Ko avant chiffrement, pour rester légères sur GitHub.
async function preparerPhoto(fichier) {
  const url = URL.createObjectURL(fichier);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    let max = 1280;
    let qualite = 0.82;
    let blob = null;
    for (let essai = 0; essai < 5; essai++) {
      const r = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * r);
      c.height = Math.round(img.naturalHeight * r);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', qualite));
      if (blob && blob.size <= 450000) break;
      max = Math.round(max * 0.8);
      qualite -= 0.08;
    }
    if (!blob) throw new Error();
    return new Uint8Array(await blob.arrayBuffer());
  } catch {
    throw new Error('Cette photo n’a pas pu être lue. Essaie avec une autre.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

const urlPhoto = (octets) => URL.createObjectURL(new Blob([octets], { type: 'image/jpeg' }));
const photosEnCours = new Set();

// Les photos se chargent après l'affichage, une par une, sans redessiner l'écran.
function remplirPhotos() {
  racine.querySelectorAll('img[data-photo]').forEach(async (img) => {
    const id = img.dataset.photo;
    const poser = () => racine.querySelectorAll(`img[data-photo="${id}"]`).forEach((i) => {
      i.src = S.photos[id];
      i.closest('.photo')?.classList.add('prete');
    });
    if (S.photos[id]) { poser(); return; }
    if (photosEnCours.has(id) || !S.espace) return;
    photosEnCours.add(id);
    try {
      const o = await S.espace.lirePhoto(`photos/${id}.json`);
      if (o) { S.photos[id] = urlPhoto(o); poser(); }
    } catch { /* photo illisible : la carte reste sans image */ } finally {
      photosEnCours.delete(id);
    }
  });
}

// Ancien format : photo: true, rangée sous l'id du moment. Nouveau : photo contient l'id de la photo.
const photoDe = (mo) => (mo.photo === true ? mo.id : mo.photo || null);

async function enregistrerMoment(id, v) {
  const ancien = id && S.moments.find((x) => x.id === id);
  if (id && !ancien) throw new Error('Ce moment n’existe plus.');
  let photo = ancien ? photoDe(ancien) : null;
  let aRetirer = null;
  if (v.photo && v.photo.size) {
    const o = await preparerPhoto(v.photo);
    const nouvelle = idHasard();
    await S.espace.ecrirePhoto(`photos/${nouvelle}.json`, o);
    S.photos[nouvelle] = urlPhoto(o);
    aRetirer = photo;
    photo = nouvelle;
  } else if (v.sansPhoto) {
    aRetirer = photo;
    photo = null;
  }
  const champs = { titre: v.titre.trim(), date: v.date, texte: (v.texte || '').trim(), photo: photo || false };
  const l = await modifierFichier('moments.json', 'moments', (x) => {
    if (id) {
      const m = x.moments.find((y) => y.id === id);
      if (!m) throw new Error('Ce moment n’existe plus.');
      Object.assign(m, champs, { modifie: new Date().toISOString() });
    } else {
      x.moments.push({ id: idHasard(), ...champs, par: S.config.moi, le: new Date().toISOString() });
    }
    return x;
  }, id ? 'moment modifié' : 'moment ajouté');
  if (l) S.moments = l;
  if (aRetirer) await S.espace.supprimer(`photos/${aRetirer}.json`, 'photo retirée');
}

async function supprimerMoment(id) {
  const m = S.moments.find((x) => x.id === id);
  const l = await modifierFichier('moments.json', 'moments', (x) => {
    x.moments = x.moments.filter((y) => y.id !== id);
    return x;
  }, 'moment retiré');
  if (l) S.moments = l;
  if (m && photoDe(m)) await S.espace.supprimer(`photos/${photoDe(m)}.json`, 'photo retirée');
}

// Lettres pour plus tard

async function modifierLettres(fn, message) {
  const l = await modifierFichier('lettres.json', 'lettres', fn, message);
  if (l) S.lettres = l;
}

async function lireLettre(id) {
  S.lettreOuverte = id;
  const l = S.lettres.find((x) => x.id === id);
  if (l && C.etatLettre(l, S.config.moi, S.aujourdhui).aLire) {
    await modifierLettres((x) => {
      const y = x.lettres.find((z) => z.id === id);
      if (!y || y.lue?.[S.config.moi]) return null;
      y.lue = { ...(y.lue || {}), [S.config.moi]: new Date().toISOString() };
      return x;
    }, 'lettre lue');
  }
}

// Parcours à deux

async function modifierParcours(fn, message) {
  const res = await S.espace.modifier('parcours.json', (d) => fn(d || { actif: null, termines: [] }), message);
  if (res) S.parcours = res.data;
}

async function cloreParcours() {
  await modifierParcours((d) => {
    if (!C.parcoursFini(d.actif, PARCOURS, C.etapesParcours(d.actif, tousLesJours()))) return null;
    d.termines.push({ ...d.actif, fin: S.aujourdhui });
    d.actif = null;
    return d;
  }, 'parcours terminé');
}

// Un jour déjà entamé (réponse, pronostic ou question glissée par l'un de vous) garde sa question :
// le parcours commence alors demain.
const jourEntame = (j) => Boolean(j?.q) && (Object.keys(j.r || {}).length > 0 || Object.keys(j.devine || {}).length > 0 || j.q.id.startsWith('a') || Boolean(j.q.parcours));

async function commencerParcours(id) {
  const date = S.aujourdhui;
  let debut = jourEntame(jourDe(date)) ? C.ajouterJours(date, 1) : date;
  await modifierParcours((d) => {
    if (d.actif && !C.parcoursFini(d.actif, PARCOURS, C.etapesParcours(d.actif, tousLesJours()))) throw new Error('Un parcours est déjà en cours.');
    if (d.actif) d.termines.push({ ...d.actif, fin: date });
    d.actif = { id, debut, par: S.config.moi, le: new Date().toISOString() };
    return d;
  }, 'parcours commencé');
  if (debut !== date) return debut;
  if (!jourDe(date)?.q) { await assurerQuestion(); return debut; }
  const q = C.questionParcours(date, S.parcours.actif, PARCOURS, 0);
  await modifierJour(date, (j) => {
    if (jourEntame(j)) return null;
    j.q = q;
  }, 'question du parcours');
  if (jourDe(date)?.q?.id !== q.id) {
    // L'autre a répondu entre-temps : on décale d'un jour.
    debut = C.ajouterJours(date, 1);
    await modifierParcours((d) => {
      if (d.actif?.id !== id) return null;
      d.actif.debut = debut;
      return d;
    }, 'parcours décalé');
  } else {
    ecrireLocal(cleBrouillon(date), null);
  }
  return debut;
}

// Mes idées cadeaux

async function modifierCadeaux(fn, message, optimiste = false) {
  if (optimiste) {
    const copie = { idees: structuredClone(S.cadeaux) };
    if (fn(copie) !== null) { S.cadeaux = copie.idees; afficher(); }
  }
  const res = await S.espace.modifier('cadeaux.json', (d) => fn(d || { idees: [] }), message);
  if (res) S.cadeaux = res.data.idees;
}

// Tout l'historique, pour le bilan et le livre.
async function chargerDepuis(debut) {
  const manquants = C.moisEntre(debut, C.moisDe(S.aujourdhui)).filter((m) => !S.mois[m]);
  const lus = await Promise.all(manquants.map((m) => S.espace.lire(`mois/${m}.json`)));
  manquants.forEach((m, i) => { S.mois[m] = lus[i] || videMois(); });
  if (!S.plusAncien || debut < S.plusAncien) S.plusAncien = debut;
}

async function chargerTout() {
  await chargerDepuis(C.moisDe(S.config.debut || S.aujourdhui));
  S.toutCharge = true;
}

const tousLesJours = () => Object.values(S.mois).flatMap((f) => Object.entries(f.data?.jours || {}));

// Listes à deux

const listesDepart = () => LISTES_DEPART.map((l) => ({ ...l, items: [] }));
const listesAffichees = () => S.listes || listesDepart();

async function modifierListes(fn, message, optimiste = false) {
  if (optimiste) {
    const copie = structuredClone({ listes: listesAffichees() });
    if (fn(copie) !== null) { S.listes = copie.listes; afficher(); }
  }
  const res = await S.espace.modifier('listes.json', (d) => fn(d || { listes: listesDepart() }), message);
  if (res) S.listes = res.data.listes;
}

const trouverItem = (d, liste, item) => d.listes.find((l) => l.id === liste)?.items.find((x) => x.id === item);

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
  histoire: '<path d="M12 3v18"/><circle cx="12" cy="7" r="2.2"/><circle cx="12" cy="16" r="2.2"/><path d="M14.2 7H20M4 16h5.8"/>',
  lettre: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
  devine: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.2h5c0-.9.4-1.7 1.1-2.2A6 6 0 0 0 12 3z"/>',
  coche: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16 9.8"/>',
  rond: '<circle cx="12" cy="12" r="9"/>',
  de: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 9h.01M15 9h.01M12 12h.01M9 15h.01M15 15h.01"/>',
  cartes: '<rect x="3" y="6" width="12" height="15" rx="2"/><path d="M8 3h11a2 2 0 0 1 2 2v13"/>',
  liste: '<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>',
  bilan: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  livre: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5M8 7h7"/>',
  fermer: '<path d="M6 6l12 12M18 6L6 18"/>',
  poubelle: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  sortie: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  parcours: '<path d="M6 21V4M6 4h11l-2.5 4 2.5 4H6"/>',
  cadeau: '<rect x="4" y="8" width="16" height="4" rx="1"/><path d="M5.5 12v8h13v-8M12 8v12M12 8c-1.5-3.5-5.5-3.5-5.5-1.2C6.5 8 9 8 12 8zM12 8c1.5-3.5 5.5-3.5 5.5-1.2C17.5 8 15 8 12 8z"/>',
};

const VERDICTS = [
  { id: 'oui', label: 'Dans le mille' },
  { id: 'presque', label: 'Presque' },
  { id: 'non', label: 'Raté' },
];
const labelVerdict = (id) => VERDICTS.find((v) => v.id === id)?.label || '';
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
    return `<div class="carte attente pile serre"><p>Personne n’a encore rejoint l’espace avec toi.</p><button class="btn petit" data-action="inviter">Inviter l’autre</button></div>`;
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
      ${REACTIONS.map((x) => `<button class="reac ${maReac === x.id ? 'active' : ''}" data-action="reagir" data-type="${x.id}" data-date="${date}" aria-pressed="${maReac === x.id}"><span class="reac-rond">${icone(x.id)}</span><span class="reac-nom">${x.label}</span></button>`).join('')}
    </div>
    ${monPronostic(j)}
  </div>`;
}

function monPronostic(j) {
  const d = j.devine?.[moi().id];
  if (!d) return '';
  const a = autre();
  return `<div class="prono">
    <p class="etiquette">${icone('devine')} Ton pronostic</p>
    <p class="texte">${esc(d.texte)}</p>
    ${d.verdict ? `<span class="pastille v-${d.verdict}">${esc(a.nom)} : ${labelVerdict(d.verdict)}</span>` : `<p class="note">${esc(a.nom)} n’a pas encore jugé.</p>`}
  </div>`;
}

function sonPronostic(j) {
  const a = autre();
  const d = a && j.devine?.[a.id];
  if (!d) return '';
  return `<div class="prono">
    <p class="etiquette">${icone('devine')} ${esc(a.nom)} avait deviné</p>
    <p class="texte">${esc(d.texte)}</p>
    <div class="verdicts" role="group" aria-label="Juger le pronostic de ${esc(a.nom)}">
      ${VERDICTS.map((v) => `<button class="verdict v-${v.id} ${d.verdict === v.id ? 'active' : ''}" data-action="juger" data-verdict="${v.id}" data-date="${j.date}" aria-pressed="${d.verdict === v.id}">${v.label}</button>`).join('')}
    </div>
  </div>`;
}

// Avant que les deux réponses soient visibles, on peut parier sur celle de l'autre.
function blocDevine(j, etat) {
  const a = autre();
  if (!a || etat.voirAutre) return '';
  if (j.devine?.[moi().id]) {
    return `<p class="carte attente">${icone('devine')} Ton pronostic est enregistré. Il sera dévoilé avec la réponse de ${esc(a.nom)}.</p>`;
  }
  return `<details class="carte devine" data-cle="devine-${j.date}" ${ouvert(`devine-${j.date}`)}>
    <summary>${icone('devine')} Devine ce que ${esc(a.nom)} va répondre</summary>
    <form data-form="devine" data-date="${j.date}" class="pile">
      <p class="note">Ton pronostic reste secret jusqu’à ce que vous ayez répondu tous les deux. ${esc(a.nom)} dira ensuite si tu as vu juste.</p>
      <label class="cache" for="dev">Ton pronostic</label>
      <textarea id="dev" name="texte" rows="2" required maxlength="1000" data-brouillon="dev-${j.date}" placeholder="Selon moi, ${esc(a.nom)} va répondre…">${esc(lireLocal(cleBrouillon(`dev-${j.date}`)) ?? '')}</textarea>
      <button class="btn secondaire" ${S.occupe ? 'disabled' : ''}>Parier</button>
    </form>
  </details>`;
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

// Ce qui attend sur l'écran du jour, en lignes compactes au-dessus de la question.
function blocAnnonces() {
  const lignes = [];
  const a = autre();
  const lettre = S.lettres.find((l) => C.etatLettre(l, S.config.moi, S.aujourdhui).aLire);
  if (lettre) {
    lignes.push(`<div class="annonce douce">${icone('lettre')}<span class="annonce-texte">Une lettre ${lettre.pour === 'nous' ? 'pour vous deux' : 'pour toi'} s’ouvre aujourd’hui</span><button class="btn petit" data-action="lire-lettre" data-id="${esc(lettre.id)}">Ouvrir</button></div>`);
  }
  const nv = a ? penseesNonVues() : [];
  if (nv.length) {
    const fois = nv.length > 1 ? ` ${nv.length} fois` : '';
    lignes.push(`<div class="annonce douce">${icone('coeur', 'plein')}<span class="annonce-texte"><strong>${esc(a.nom)}</strong> a pensé à toi${fois} <span class="note">${nv.length > 1 ? 'dernière fois ' : ''}${quandCourt(nv[nv.length - 1].le)}</span></span><button class="btn petit" data-action="pensee-retour">Moi aussi</button><button class="icone-btn petit" data-action="pensee-vue" aria-label="Masquer">${icone('fermer')}</button></div>`);
  }
  const d = C.datesAVenir(S.dates, S.aujourdhui)[0];
  if (d && d.dans <= 60) {
    const ans = d.ans > 0 ? ` · <span class="nowrap">${d.ans} an${d.ans > 1 ? 's' : ''}</span>` : '';
    lignes.push(`<button class="annonce ${d.dans === 0 ? 'jour-j' : ''}" data-action="onglet" data-vue="histoire" data-onglet="dates">${icone('calendrier')}<span class="annonce-texte"><strong>${esc(d.titre)}</strong>${ans}</span><span class="dans">${C.libelleDans(d.dans)}</span></button>`);
  }
  return lignes.length ? `<div class="annonces">${lignes.join('')}</div>` : '';
}

function blocBienvenue() {
  if (lireLocal(CLE_BIENVENUE)) return '';
  return `<div class="carte bienvenue pile serre">
    <p class="soustitre">Petit tour de l’app</p>
    <ul class="liste-puces">
      <li><strong>Aujourd’hui</strong> : une question par jour. La réponse de l’autre se dévoile quand tu as répondu.</li>
      <li><strong>Questions</strong> : votre journal, des parcours de 7 jours et les questions que vous glissez à l’autre.</li>
      <li><strong>Histoire</strong> : vos moments, vos dates à venir et des lettres à ouvrir plus tard.</li>
      <li><strong>À deux</strong> : jeux pour ce soir, idées de sortie, listes et idées cadeaux.</li>
      <li>Le cœur en haut envoie un «&nbsp;Je pense à toi&nbsp;». La roue ouvre les réglages.</li>
    </ul>
    <button class="btn petit" data-action="bienvenue-ok">C’est parti</button>
  </div>`;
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
    ? `<button class="lien retour" data-action="retour" data-vue="questions">${icone('retour')} Questions</button>`
    : `${blocBienvenue()}${blocAnnonces()}`;
  if (!j0?.q) {
    return `${haut}<p class="vide">${S.occupe ? 'Chargement de la question…' : 'Pas de question ce jour-là.'}</p>`;
  }
  const j = { ...j0, date };
  const m = moi();
  const etat = C.etatJour(j, m.id, autre()?.id);
  const mienne = j.r?.[m.id];
  const brouillon = lireLocal(cleBrouillon(date));
  const edition = S.formulaire === 'reponse';
  const ecrire = !mienne || edition;
  const parc = j.q.parcours && PARCOURS.find((p) => p.id === j.q.parcours.id);
  const bandeau = parc ? `<div class="bandeau-parcours">
      <p>${icone('parcours')}<span>Parcours <strong>${esc(parc.nom)}</strong> · question ${j.q.parcours.jour} sur ${j.q.parcours.total}</span></p>
      <div class="progression" role="progressbar" aria-valuemin="1" aria-valuemax="${j.q.parcours.total}" aria-valuenow="${j.q.parcours.jour}"><span style="width:${Math.round((100 * j.q.parcours.jour) / j.q.parcours.total)}%"></span></div>
    </div>` : '';
  const surprise = j.q.par ? `<p class="surprise">Question glissée par ${esc(j.q.par === m.id ? 'toi' : nomDe(j.q.par))}</p>` : '';

  const monBloc = ecrire
    ? `<form data-form="repondre" data-date="${date}" class="carte reponse moi edition">
        <label class="qui" for="rep">Ta réponse</label>
        <textarea id="rep" name="texte" rows="5" required maxlength="4000" data-brouillon="${date}" placeholder="Écris ce qui te vient…">${esc(brouillon ?? mienne?.texte ?? '')}</textarea>
        <div class="actions">
          ${edition ? `<button type="button" class="lien" data-action="annuler-edition" data-date="${date}">Annuler</button>` : ''}
          <button class="btn" ${S.occupe ? 'disabled' : ''}>${edition ? 'Enregistrer' : 'Envoyer'}</button>
        </div>
      </form>`
    : `<div class="carte reponse moi">
        <div class="entete"><span class="qui">Toi</span><button class="lien petit" data-action="editer">Modifier</button></div>
        <p class="texte">${esc(mienne.texte)}</p>
        ${etat.voirAutre ? reactionRecue(j) + sonPronostic(j) : ''}
      </div>`;

  return `${haut}
    <p class="date">${esc(C.nomDuJour(date, S.aujourdhui))}${detail ? '' : ` · ${esc(C.formatDate(date, S.aujourdhui))}`}</p>
    ${bandeau}
    <h2 class="question">${esc(j.q.texte)}</h2>
    ${surprise}
    ${monBloc}
    ${blocAutre(j, etat)}
    ${blocDevine(j, etat)}
    ${etat.voirAutre ? blocDiscussion(j, date) : ''}
    ${detail ? '' : blocPoint()}`;
}

const fmtSemaine = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', timeZone: 'UTC' });
const fmtMois = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dateUTC = (d) => new Date(`${d}T00:00:00Z`);
const majuscule = (t) => t.charAt(0).toUpperCase() + t.slice(1);

// Jours passés où l'autre a répondu et pas moi : une pastille le signale sur l'onglet Questions.
function joursQuiTAttendent() {
  const m = moi();
  const a = autre();
  if (!m || !a) return [];
  return tousLesJours().filter(([date, j]) => {
    if (!j.q || date >= S.aujourdhui) return false;
    const e = C.etatJour(j, m.id, a.id);
    return e.autreARepondu && !e.jaiRepondu;
  });
}

function ligneJour(date, j) {
  const m = moi();
  const a = autre();
  const etat = C.etatJour(j, m.id, a?.id);
  let statut = a ? `En attente de ${esc(a.nom)}` : 'En attente';
  let classe = '';
  if (etat.complet) { statut = 'Répondu à deux'; classe = 'ok'; } else if (!etat.jaiRepondu) {
    statut = etat.autreARepondu ? `${esc(a.nom)} t’attend` : 'À toi de répondre';
    classe = 'toi';
  }
  const n = etat.voirAutre ? (j.com || []).length : 0;
  const d = dateUTC(date);
  return `<li><button class="ligne-jour" data-action="ouvrir" data-date="${date}">
    <span class="jour-num"><span class="jsem">${date === S.aujourdhui ? 'auj.' : fmtSemaine.format(d)}</span><span class="jnum">${d.getUTCDate()}</span></span>
    <span class="jour-corps">
      <span class="jour-q">${esc(j.q.texte)}</span>
      <span class="jour-etat"><span class="etat ${classe}">${statut}</span>${j.q.parcours ? '<span>Parcours</span>' : ''}${n ? `<span>${n} ${pl(n, 'message', 'messages')}</span>` : ''}</span>
    </span>
  </button></li>`;
}

function lignePoint(cle) {
  const m = moi();
  const a = autre();
  const p = S.points[cle] || {};
  const resume = [`toi ${p[m.id].note}/10`, a && p[a.id] ? `${esc(a.nom)} ${p[a.id].note}/10` : ''].filter(Boolean).join(', ');
  return `<li><details class="ligne-point" data-cle="point-${cle}" ${ouvert(`point-${cle}`)}>
    <summary>${icone('meteo')}<span>Point de la semaine : ${resume}</span></summary>
    ${cartePoint(cle, false)}
  </details></li>`;
}

function vueQuestions() {
  const { sous, id } = S.route;
  if (sous === 'jour' && id) return vueJour(id);
  if (sous === 'parcours') return vueParcours();
  if (sous === 'ajouter') return vueAjouts();
  const m = moi();
  const a = autre();
  // Jamais de jour futur, même si l'horloge de l'autre téléphone est en avance.
  const jours = tousLesJours().filter(([date, j]) => j.q && date <= S.aujourdhui).sort((x, y) => y[0].localeCompare(x[0]));
  const aRepondre = jours.filter(([, j]) => !C.etatJour(j, m.id, a?.id).jaiRepondu);
  const filtre = S.filtreJournal === 'atoi' && aRepondre.length ? 'atoi' : 'tout';
  const s = C.serie(jourDe, a ? [m.id, a.id] : [m.id], S.aujourdhui);
  const plus = S.config.debut && S.plusAncien > C.moisDe(S.config.debut);

  // Les points de la semaine s'intercalent à leur dimanche, sauf celui en cours (déjà sur l'écran du jour).
  const pointEnCours = C.fenetrePoint(S.aujourdhui);
  const plusVieux = jours.length ? jours[jours.length - 1][0] : S.aujourdhui;
  const elements = filtre === 'atoi'
    ? aRepondre.map(([date, j]) => ({ date, j }))
    : [
      ...jours.map(([date, j]) => ({ date, ordre: 1, j })),
      ...Object.keys(S.points)
        .filter((cle) => cle !== pointEnCours && cle >= plusVieux && cle <= S.aujourdhui && S.points[cle][m.id])
        .map((cle) => ({ date: cle, ordre: 0, point: cle })),
    ].sort((x, y) => y.date.localeCompare(x.date) || x.ordre - y.ordre);

  let moisCourant = '';
  const lignes = elements.map((el) => {
    const mois = el.date.slice(0, 7);
    const entete = mois !== moisCourant ? `<li class="mois-titre">${majuscule(fmtMois.format(dateUTC(el.date)))}</li>` : '';
    moisCourant = mois;
    return entete + (el.point ? lignePoint(el.point) : ligneJour(el.date, el.j));
  }).join('');

  const actif = S.parcours.actif;
  const def = actif && PARCOURS.find((p) => p.id === actif.id);
  const faites = C.etapesParcours(actif, tousLesJours());
  const enCours = def && !C.parcoursFini(actif, PARCOURS, faites);
  const miennes = S.ajouts.filter((q) => !q.pour && q.par === m.id).length;
  const score = a ? C.scorePronostics(jours.map((x) => x[1]), [m.id, a.id]) : null;
  const ligneScore = score && (score[m.id].total || score[a.id].total)
    ? `<p class="score">${icone('devine')} Pronostics dans le mille : toi ${score[m.id].oui} sur ${score[m.id].total}, ${esc(a.nom)} ${score[a.id].oui} sur ${score[a.id].total}</p>`
    : '';
  const seg = (f, label) => `<button class="segment ${filtre === f ? 'actif' : ''}" data-action="journal-filtre" data-f="${f}" aria-pressed="${filtre === f}">${label}</button>`;
  return `<div class="grille-jeux deux">
      <button class="tuile-jeu" data-action="aller" data-vue="questions" data-sous="parcours">${icone('parcours')}<strong>Parcours à deux</strong><span class="note">${enCours ? `${esc(def.nom)}, ${faites ? `${faites} sur ${def.questions.length}` : 'commence demain'}` : `${PARCOURS.length} thèmes de 7 jours`}</span></button>
      <button class="tuile-jeu" data-action="aller" data-vue="questions" data-sous="ajouter">${icone('questions')}<strong>Glisser une question</strong><span class="note">${miennes ? `${miennes} à venir de ta part` : 'pour surprendre l’autre'}</span></button>
    </div>
    <h2 class="titre espace-haut">Journal</h2>
    ${s > 1 ? `<p class="serie">${s} jours d’affilée à répondre tous les deux</p>` : ''}
    ${ligneScore}
    ${aRepondre.length ? `<div class="segments">${seg('tout', 'Tout')}${seg('atoi', `À toi de répondre (${aRepondre.length})`)}</div>` : ''}
    ${lignes ? `<ul class="liste journal">${lignes}</ul>` : '<p class="vide">Rien pour l’instant.</p>'}
    ${plus && filtre === 'tout' ? `<button class="btn secondaire" data-action="plus-ancien" ${S.occupe ? 'disabled' : ''}>Voir le mois d’avant</button>` : ''}`;
}

function vueParcours() {
  return `<button class="lien retour" data-action="retour" data-vue="questions">${icone('retour')} Questions</button>
    ${blocParcours()}`;
}

function vueAjouts() {
  const m = moi();
  const a = autre();
  const enAttente = S.ajouts.filter((q) => !q.pour);
  const miennes = enAttente.filter((q) => q.par === m.id);
  const siennes = enAttente.filter((q) => q.par !== m.id);
  return `<button class="lien retour" data-action="retour" data-vue="questions">${icone('retour')} Questions</button>
    <h2 class="titre">Glisser une question</h2>
    <p class="sous">Une question glissée passe avant celles de l’app, dès le prochain jour sans question${S.parcours.actif ? ', après le parcours en cours' : ''}. ${a ? `${esc(a.nom)} ne la verra que ce jour-là.` : ''}</p>
    <form data-form="ajouter" class="pile">
      <label class="cache" for="nq">Nouvelle question</label>
      <textarea id="nq" name="texte" rows="3" required maxlength="300" placeholder="Ta question…"></textarea>
      <button class="btn" ${S.occupe ? 'disabled' : ''}>Ajouter</button>
    </form>
    ${siennes.length ? `<p class="carte attente">${esc(a?.nom || 'L’autre')} a glissé ${siennes.length === 1 ? 'une question surprise' : `${siennes.length} questions surprises`}.</p>` : ''}
    ${miennes.length ? `<h3 class="soustitre">Tes questions à venir</h3>
      <ul class="pile liste">${miennes.map((q) => `<li class="carte ligne-q"><span>${esc(q.texte)}</span><button class="lien petit" data-action="suppr-q" data-id="${esc(q.id)}">Retirer</button></li>`).join('')}</ul>` : ''}`;
}

function formDate(d = null) {
  const o = d && S.dates.find((x) => x.id === d.id);
  return `<form data-form="date" ${o ? `data-id="${esc(o.id)}"` : ''} class="pile carte">
      <label>Quoi ?<input name="titre" required maxlength="60" value="${esc(o?.titre || '')}" placeholder="Notre anniversaire, les vacances…"></label>
      <label>Quand ?<input name="date" type="date" required value="${esc(o?.date || '')}"></label>
      <label class="case"><input type="checkbox" name="annuel" value="1" ${o?.annuel ? 'checked' : ''}> Revient chaque année</label>
      <div class="actions">
        ${o ? `<button type="button" class="lien a-gauche danger-texte" data-action="suppr-date" data-id="${esc(o.id)}">Retirer</button>` : ''}
        <button type="button" class="lien" data-action="form-fermer">Annuler</button>
        <button class="btn" ${S.occupe ? 'disabled' : ''}>${o ? 'Enregistrer' : 'Ajouter'}</button>
      </div>
    </form>`;
}

function blocDates() {
  const avenir = C.datesAVenir(S.dates, S.aujourdhui);
  const passees = S.dates.filter((d) => !avenir.some((x) => x.id === d.id));
  const ligne = (d) => {
    if (S.formulaire === `date:${d.id}`) return `<li>${formDate(d)}</li>`;
    const ans = d.ans > 0 ? ` · <span class="nowrap">${d.ans} an${d.ans > 1 ? 's' : ''}</span>` : '';
    return `<li class="carte ligne-date ${d.dans === 0 ? 'jour-j' : ''}">
      <div class="compte"><span class="nombre">${d.dans === 0 ? '!' : d.dans}</span><span class="unite">${d.dans === 0 ? 'jour J' : d.dans === 1 ? 'jour' : 'jours'}</span></div>
      <div class="infos"><strong>${esc(d.titre)}</strong><span class="note">${esc(C.formatDate(d.prochaine, S.aujourdhui))}${ans}${d.annuel ? ' · <span class="nowrap">chaque année</span>' : ''}</span></div>
      <button class="lien petit" data-action="form-ouvrir" data-f="date:${esc(d.id)}">Modifier</button>
    </li>`;
  };
  return `${avenir.length ? `<ul class="pile liste">${avenir.map(ligne).join('')}</ul>` : '<p class="sous">Anniversaire de couple, retrouvailles, vacances : ajoutez vos dates, la plus proche s’affiche en compte à rebours sur l’écran du jour.</p>'}
    ${S.formulaire === 'date' ? formDate() : '<button class="btn secondaire" data-action="form-ouvrir" data-f="date">Ajouter une date</button>'}
    ${passees.length ? `<details class="aide" data-cle="dates-passees" ${ouvert('dates-passees')}><summary>Dates passées (${passees.length})</summary>
        <ul class="liste">${passees.map((d) => `<li class="ligne-q"><span>${esc(d.titre)}, ${esc(C.formatDate(d.date, S.aujourdhui))}</span><button class="lien petit" data-action="suppr-date" data-id="${esc(d.id)}">Retirer</button></li>`).join('')}</ul>
      </details>` : ''}`;
}

function formMoment(mo = null) {
  const pid = mo && photoDe(mo);
  return `<form data-form="moment" ${mo ? `data-id="${esc(mo.id)}"` : ''} class="pile carte">
      <label>Le moment<input name="titre" required maxlength="80" value="${esc(mo?.titre || '')}" placeholder="Notre rencontre, premier voyage…"></label>
      <label>La date<input name="date" type="date" required max="${S.aujourdhui}" value="${esc(mo?.date || '')}"></label>
      <label>Ce qui s’est passé <span class="facultatif">facultatif</span><textarea name="texte" rows="3" maxlength="2000">${esc(mo?.texte || '')}</textarea></label>
      <label>${pid ? 'Changer la photo' : 'Une photo'} <span class="facultatif">facultatif</span><input name="photo" type="file" accept="image/*"></label>
      ${pid ? '<label class="case"><input type="checkbox" name="sansPhoto" value="1"> Retirer la photo</label>' : ''}
      <p class="note">La photo est réduite puis chiffrée sur ton téléphone avant d’être envoyée.</p>
      <div class="actions">
        ${mo ? `<button type="button" class="lien a-gauche danger-texte" data-action="suppr-moment" data-id="${esc(mo.id)}">Retirer</button>` : ''}
        <button type="button" class="lien" data-action="form-fermer">Annuler</button>
        <button class="btn" ${S.occupe ? 'disabled' : ''}>${S.occupe ? 'Envoi…' : mo ? 'Enregistrer' : 'Ajouter'}</button>
      </div>
    </form>`;
}

function blocMoments() {
  const moments = [...S.moments];
  if (S.config.debut) moments.push({ id: 'debut', titre: 'Votre première question dans Nous deux', date: S.config.debut, fixe: true });
  moments.sort((x, y) => x.date.localeCompare(y.date) || (x.fixe ? 1 : -1));
  let annee = '';
  const frise = moments.map((mo) => {
    const an = mo.date.slice(0, 4);
    const entete = an !== annee ? `<li class="annee">${an}</li>` : '';
    annee = an;
    if (S.formulaire === `moment:${mo.id}`) return `${entete}<li class="moment">${formMoment(mo)}</li>`;
    const pid = photoDe(mo);
    return `${entete}<li class="moment ${mo.fixe ? 'fixe' : ''}">
      <div class="carte">
        <p class="date">${esc(C.formatDateLongue(mo.date))}</p>
        <h3 class="moment-titre">${esc(mo.titre)}</h3>
        ${pid ? `<div class="photo"><img data-photo="${esc(pid)}" alt="${esc(mo.titre)}"></div>` : ''}
        ${mo.texte ? `<p class="texte">${esc(mo.texte)}</p>` : ''}
        ${mo.fixe ? '' : `<button class="lien petit" data-action="form-ouvrir" data-f="moment:${esc(mo.id)}">Modifier</button>`}
      </div>
    </li>`;
  }).join('');
  return `${S.moments.length ? '' : '<p class="sous">Rencontre, premier baiser, premier voyage, emménagement : racontez votre histoire, avec une photo si vous voulez.</p>'}
    ${S.formulaire === 'moment' ? formMoment() : '<button class="btn secondaire" data-action="form-ouvrir" data-f="moment">Ajouter un moment</button>'}
    <ol class="frise">${frise}</ol>`;
}

function vueHistoire() {
  const { sous } = S.route;
  if (sous === 'bilan') return vueBilan();
  if (sous === 'livre') return vueLivre();
  const m = moi();
  const a = autre();
  const aLire = S.lettres.filter((l) => C.etatLettre(l, m.id, S.aujourdhui).aLire).length;
  const seg = (o, label) => `<button class="segment ${S.ongletHistoire === o ? 'actif' : ''}" data-action="histoire-onglet" data-o="${o}" aria-pressed="${S.ongletHistoire === o}">${label}</button>`;
  let contenu;
  if (S.ongletHistoire === 'dates') contenu = blocDates();
  else if (S.ongletHistoire === 'lettres') contenu = vueLettres(m, a);
  else contenu = blocMoments();
  return `<h2 class="titre">Notre histoire</h2>
    <div class="grille-jeux deux">
      <button class="tuile-jeu" data-action="aller" data-vue="histoire" data-sous="bilan">${icone('bilan')}<strong>Notre bilan</strong><span class="note">vos chiffres, vos mots</span></button>
      <button class="tuile-jeu" data-action="aller" data-vue="histoire" data-sous="livre">${icone('livre')}<strong>Notre livre</strong><span class="note">à imprimer ou en PDF</span></button>
    </div>
    <div class="segments espace-haut" role="group" aria-label="Partie de l’histoire">${seg('moments', 'Moments')}${seg('dates', 'Dates')}${seg('lettres', aLire ? `Lettres (${aLire})` : 'Lettres')}</div>
    ${contenu}`;
}

function vueLettres(m, a) {
  const etats = S.lettres.map((l) => ({ l, e: C.etatLettre(l, m.id, S.aujourdhui) }));
  const scellees = etats.filter((x) => !x.e.ouverte).sort((x, y) => x.l.ouverture.localeCompare(y.l.ouverture));
  const ouvertes = etats.filter((x) => x.e.ouverte).sort((x, y) => y.l.ouverture.localeCompare(x.l.ouverture));
  const pourQui = (l) => {
    const de = l.par === m.id ? 'toi' : nomDe(l.par);
    if (l.pour === 'nous') return `De ${esc(de)}, pour vous deux`;
    return l.par === m.id ? `De toi, pour ${esc(a?.nom || 'l’autre')}` : `De ${esc(de)}, pour toi`;
  };
  const demain = C.ajouterJours(S.aujourdhui, 1);
  const form = S.formulaire === 'lettre'
    ? `<form data-form="lettre" class="pile carte">
        <fieldset class="choix"><legend>Pour qui ?</legend>
          <label class="case"><input type="radio" name="pour" value="autre" checked> ${esc(a?.nom || 'L’autre')}</label>
          <label class="case"><input type="radio" name="pour" value="nous"> Nous deux</label>
        </fieldset>
        <label>Ta lettre<textarea name="texte" rows="6" required maxlength="8000" data-brouillon="lettre" placeholder="Ce que tu veux lui dire, ou vous dire, dans quelque temps…">${esc(lireLocal(cleBrouillon('lettre')) ?? '')}</textarea></label>
        <div class="pile serre">
          <span class="etiquette-champ">À ouvrir</span>
          <div class="delais">
            <button type="button" class="pastille-btn" data-action="lettre-delai" data-mois="6">Dans 6 mois</button>
            <button type="button" class="pastille-btn" data-action="lettre-delai" data-mois="12">Dans 1 an</button>
            <button type="button" class="pastille-btn" data-action="lettre-delai" data-mois="60">Dans 5 ans</button>
          </div>
          <label class="cache" for="ouv">Date d’ouverture</label>
          <input id="ouv" name="ouverture" type="date" required min="${demain}">
        </div>
        <p class="note">Une fois envoyée, la lettre reste scellée jusqu’à cette date, pour vous deux. Même toi, tu ne pourras plus la relire avant.</p>
        <div class="actions">
          <button type="button" class="lien" data-action="form-fermer">Annuler</button>
          <button class="btn" ${S.occupe ? 'disabled' : ''}>Sceller la lettre</button>
        </div>
      </form>`
    : '<button class="btn secondaire" data-action="form-ouvrir" data-f="lettre">Écrire une lettre</button>';

  const carteScellee = ({ l, e }) => `<li class="carte lettre scellee">
      ${icone('cadenas')}
      <div class="infos"><strong>${pourQui(l)}</strong>
        <span class="note">S’ouvre le ${esc(C.formatDateLongue(l.ouverture))}, ${C.libelleDans(e.dans)}</span></div>
      ${l.par === m.id ? `<button class="lien petit" data-action="suppr-lettre" data-id="${esc(l.id)}">Retirer</button>` : ''}
    </li>`;
  const carteOuverte = ({ l, e }) => {
    const ouverte = S.lettreOuverte === l.id;
    return `<li class="carte lettre ${ouverte ? 'depliee' : ''}">
      <button class="entete-lettre" data-action="${ouverte ? 'fermer-lettre' : 'lire-lettre'}" data-id="${esc(l.id)}" aria-expanded="${ouverte}">
        ${icone('lettre')}
        <span class="infos"><strong>${pourQui(l)}</strong>
          <span class="note">Écrite le ${esc(C.formatDateLongue(C.dateLocale(new Date(l.le))))}, ouverte le ${esc(C.formatDateLongue(l.ouverture))}</span></span>
        ${e.aLire ? '<span class="pastille toi">Nouvelle</span>' : ''}
      </button>
      ${ouverte ? `<p class="texte lettre-texte">${esc(l.texte)}</p>` : ''}
    </li>`;
  };

  return `<p class="sous">Une lettre scellée, qui ne s’ouvre qu’à la date choisie, même pour toi.</p>
    ${form}
    ${scellees.length ? `<ul class="pile liste">${scellees.map(carteScellee).join('')}</ul>` : ''}
    ${ouvertes.length ? `<h3 class="soustitre">Lettres ouvertes</h3><ul class="pile liste">${ouvertes.map(carteOuverte).join('')}</ul>` : ''}`;
}

function vueJeu() {
  const jeu = S.jeu && JEUX.find((x) => x.id === S.jeu.id);
  if (!jeu) return `<button class="lien retour" data-action="retour" data-vue="nous">${icone('retour')} À deux</button><p class="vide">Ce jeu n’existe pas.</p>`;
  const { ordre, i } = S.jeu;
  const fin = i >= ordre.length;
  const haut = `<div class="jeu-haut">
      <button class="lien retour" data-action="retour" data-vue="nous">${icone('retour')} Quitter</button>
      <span class="note">${fin ? ordre.length : i + 1} / ${ordre.length}</span>
    </div>
    <h2 class="titre">${esc(jeu.nom)}</h2>`;
  if (fin) {
    return `${haut}<div class="carte-jeu fin"><p>Vous avez tiré toutes les cartes.</p></div>
      <button class="btn" data-action="jeu-recommencer">Remélanger et recommencer</button>`;
  }
  const c = jeu.cartes[ordre[i]];
  const contenu = Array.isArray(c)
    ? `<p class="intro">Tu préfères…</p><p class="choix-a">${esc(c[0])}</p><p class="ou">ou</p><p class="choix-b">${esc(c[1])}</p>`
    : `<p>${esc(c)}</p>`;
  return `${haut}
    ${i === 0 ? `<p class="sous">${esc(jeu.regle)}</p>` : ''}
    <button class="carte-jeu" data-action="jeu-suivant" aria-label="Carte suivante">${contenu}</button>
    <div class="actions espace">
      <button class="lien" data-action="jeu-precedent" ${i === 0 ? 'disabled' : ''}>Précédente</button>
      <button class="btn" data-action="jeu-suivant">Carte suivante</button>
    </div>`;
}

function vueListe(id) {
  const l = listesAffichees().find((x) => x.id === id);
  if (!l) return `<button class="lien retour" data-action="retour" data-vue="nous">${icone('retour')} À deux</button><p class="vide">Cette liste n’existe plus.</p>`;
  const aFaire = l.items.filter((x) => !x.fait);
  const faits = l.items.filter((x) => x.fait).sort((a, b) => (b.faitLe || '').localeCompare(a.faitLe || ''));
  const ligne = (x) => `<li class="item ${x.fait ? 'fait' : ''}">
      <button class="cocher" data-action="cocher" data-liste="${esc(l.id)}" data-item="${esc(x.id)}" aria-pressed="${Boolean(x.fait)}" aria-label="${x.fait ? 'Remettre à faire' : 'Marquer comme fait'}">${icone(x.fait ? 'coche' : 'rond')}</button>
      <span class="item-texte">${esc(x.texte)}<span class="note"> · ${esc(x.par === S.config.moi ? 'toi' : nomDe(x.par))}</span></span>
      <button class="icone-btn petit" data-action="suppr-item" data-liste="${esc(l.id)}" data-item="${esc(x.id)}" aria-label="Retirer ${esc(x.texte)}">${icone('poubelle')}</button>
    </li>`;
  const tirage = S.tirage && aFaire.find((x) => x.id === S.tirage);
  return `<button class="lien retour" data-action="retour" data-vue="nous">${icone('retour')} À deux</button>
    <h2 class="titre">${esc(l.nom)}</h2>
    <form data-form="item" data-liste="${esc(l.id)}" class="saisie-com">
      <label class="cache" for="it">Ajouter à la liste</label>
      <input id="it" name="texte" required maxlength="120" placeholder="Ajouter…" autocomplete="off">
      <button class="envoi" aria-label="Ajouter" ${S.occupe ? 'disabled' : ''}>${icone('envoyer')}</button>
    </form>
    ${aFaire.length > 1 ? `<button class="btn secondaire avec-icone" data-action="tirer" data-liste="${esc(l.id)}">${icone('de')} Tirer au sort</button>` : ''}
    ${tirage ? `<div class="carte tirage"><p class="note">Et pourquoi pas…</p><p class="question petite">${esc(tirage.texte)}</p></div>` : ''}
    ${aFaire.length ? `<ul class="liste items">${aFaire.map(ligne).join('')}</ul>` : '<p class="vide">Rien à faire pour l’instant.</p>'}
    ${faits.length ? `<details class="aide" data-cle="faits-${esc(l.id)}" ${ouvert(`faits-${l.id}`)}><summary>Déjà fait (${faits.length})</summary><ul class="liste items">${faits.map(ligne).join('')}</ul></details>` : ''}
    <button class="lien petit danger-texte" data-action="suppr-liste" data-liste="${esc(l.id)}">Supprimer cette liste</button>`;
}

function blocParcours() {
  const actif = S.parcours.actif;
  const def = actif && PARCOURS.find((p) => p.id === actif.id);
  const faites = C.etapesParcours(actif, tousLesJours());
  if (def && !C.parcoursFini(actif, PARCOURS, faites)) {
    const total = def.questions.length;
    return `<h2 class="titre">Parcours à deux</h2>
      <div class="carte pile parcours-actif">
        <p class="soustitre">${icone('parcours')} ${esc(def.nom)}</p>
        <p class="note">${faites ? `Question ${faites} sur ${total}` : 'Commence demain'}, lancé par ${esc(actif.par === S.config.moi ? 'toi' : nomDe(actif.par))}. Une question du parcours par jour où vous ouvrez l’app : un jour sans ouverture ne fait rien sauter.</p>
        <div class="progression"><span style="width:${Math.round((100 * faites) / total)}%"></span></div>
        <button class="lien petit danger-texte" data-action="parcours-arreter">Arrêter le parcours</button>
      </div>
      <p class="sous">Les autres parcours seront disponibles à la fin de celui-ci.</p>`;
  }
  const faits = new Set(S.parcours.termines.map((t) => t.id));
  return `<h2 class="titre">Parcours à deux</h2>
    <p class="sous">Sept questions sur un même thème : pendant le parcours, la question du jour vient de lui, pour vous deux.</p>
    <ul class="pile liste">
      ${PARCOURS.map((p) => `<li><button class="carte ligne-parcours" data-action="parcours-choisir" data-id="${p.id}">
        <span class="infos"><strong>${esc(p.nom)}</strong><span class="note">${esc(p.resume)}</span></span>
        ${faits.has(p.id) ? '<span class="pastille ok">Fait</span>' : `<span class="note nowrap">${p.questions.length} jours</span>`}
      </button></li>`).join('')}
    </ul>`;
}

function blocJeux() {
  return `<h2 class="titre">Pour ce soir</h2>
    <p class="sous">Des jeux en face à face sur un seul téléphone, rien n’est enregistré. Ou une idée de sortie.</p>
    <div class="grille-jeux deux">
      ${JEUX.map((j) => `<button class="tuile-jeu" data-action="aller" data-vue="nous" data-sous="jeu" data-id="${j.id}">${icone('cartes')}<strong>${esc(j.nom)}</strong><span class="note">${j.cartes.length} cartes</span></button>`).join('')}
      <button class="tuile-jeu" data-action="aller" data-vue="nous" data-sous="sortie">${icone('sortie')}<strong>Idée de sortie</strong><span class="note">${SORTIES.length} idées</span></button>
    </div>`;
}

const LIBELLES_SORTIE = {
  budget: [['tous', 'Peu importe'], ['0', 'Gratuit'], ['1', 'Petit budget']],
  lieu: [['tous', 'Peu importe'], ['maison', 'À la maison'], ['dehors', 'Dehors']],
  duree: [['tous', 'Peu importe'], ['court', '1 ou 2 h'], ['soiree', 'Soirée'], ['journee', 'Journée']],
};
const BUDGETS = ['Gratuit', 'Petit budget', 'Pour se faire plaisir'];

function vueSortie() {
  const f = S.filtres;
  const groupe = (cle, titre) => `<div class="pile serre"><span class="etiquette-champ">${titre}</span>
      <div class="segments" role="group" aria-label="${titre}">${LIBELLES_SORTIE[cle].map(([val, label]) => `<button class="segment ${f[cle] === val ? 'actif' : ''}" data-action="filtre" data-cle="${cle}" data-val="${val}" aria-pressed="${f[cle] === val}">${label}</button>`).join('')}</div>
    </div>`;
  const choix = C.filtrerSorties(SORTIES, f);
  const idee = S.idee != null && choix.find((x) => x.id === S.idee);
  const duree = { court: 'une heure ou deux', soiree: 'une soirée', journee: 'une journée' };
  let resultat;
  if (!choix.length) resultat = '<p class="vide">Aucune idée avec ces critères. Élargissez un peu.</p>';
  else if (idee) {
    resultat = `<div class="carte tirage idee pile serre">
        <p class="note">Et si vous faisiez…</p>
        <p class="question petite">${esc(idee.texte)}</p>
        <p class="note">${BUDGETS[idee.budget]} · ${idee.lieu === 'maison' ? 'à la maison' : 'dehors'} · ${duree[idee.duree]}</p>
        <div class="actions">
          <button class="btn secondaire" data-action="idee-ajouter">Ajouter à nos envies</button>
          <button class="btn avec-icone" data-action="idee-tirer">${icone('de')} Une autre</button>
        </div>
      </div>`;
  } else resultat = `<button class="btn avec-icone" data-action="idee-tirer">${icone('de')} Une idée !</button>`;
  return `<button class="lien retour" data-action="retour" data-vue="nous">${icone('retour')} À deux</button>
    <h2 class="titre">Une idée de sortie</h2>
    <p class="sous">Choisissez vos envies du moment, l’app pioche une idée.</p>
    ${groupe('budget', 'Budget')}
    ${groupe('lieu', 'Où ?')}
    ${groupe('duree', 'Combien de temps ?')}
    ${resultat}
    ${choix.length ? `<p class="note centre">${choix.length} idée${choix.length > 1 ? 's' : ''} pour ces critères</p>` : ''}`;
}

function vueCadeaux() {
  const a = autre();
  const mes = S.cadeaux.filter((x) => x.par === S.config.moi);
  const aOffrir = mes.filter((x) => !x.offert);
  const offerts = mes.filter((x) => x.offert).sort((x, y) => (y.offertLe || '').localeCompare(x.offertLe || ''));
  const ligne = (x) => `<li class="item ${x.offert ? 'fait' : ''}">
      <button class="cocher" data-action="cadeau-offert" data-id="${esc(x.id)}" aria-pressed="${Boolean(x.offert)}" aria-label="${x.offert ? 'Remettre dans les idées' : 'Marquer comme offert'}">${icone(x.offert ? 'coche' : 'rond')}</button>
      <span class="item-texte">${esc(x.texte)}${x.offert && x.offertLe ? `<span class="note"> · offert le ${esc(C.formatDate(C.dateLocale(new Date(x.offertLe)), S.aujourdhui))}</span>` : ''}</span>
      <button class="icone-btn petit" data-action="cadeau-suppr" data-id="${esc(x.id)}" aria-label="Retirer ${esc(x.texte)}">${icone('poubelle')}</button>
    </li>`;
  return `<button class="lien retour" data-action="retour" data-vue="nous">${icone('retour')} À deux</button>
    <h2 class="titre">Mes idées cadeaux</h2>
    <p class="carte attente note-privee">${icone('cadenas')}<span>Visible seulement par toi dans l’app. Note une idée dès qu’elle te vient, ${esc(a?.nom || 'l’autre')} ne la verra pas.</span></p>
    <form data-form="cadeau" class="saisie-com">
      <label class="cache" for="cad">Nouvelle idée cadeau</label>
      <input id="cad" name="texte" required maxlength="160" placeholder="Une idée pour ${esc(a?.nom || 'l’autre')}…" autocomplete="off">
      <button class="envoi" aria-label="Ajouter" ${S.occupe ? 'disabled' : ''}>${icone('envoyer')}</button>
    </form>
    ${aOffrir.length ? `<ul class="liste items">${aOffrir.map(ligne).join('')}</ul>` : '<p class="vide">Aucune idée pour l’instant.</p>'}
    ${offerts.length ? `<details class="aide" data-cle="offerts" ${ouvert('offerts')}><summary>Déjà offert (${offerts.length})</summary><ul class="liste items">${offerts.map(ligne).join('')}</ul></details>` : ''}`;
}

function blocListes() {
  const listes = listesAffichees();
  return `<h2 class="titre espace-haut">Nos listes</h2>
    <ul class="pile liste">
      ${listes.map((l) => {
        const n = l.items.filter((x) => !x.fait).length;
        return `<li><button class="carte ligne-liste" data-action="aller" data-vue="nous" data-sous="liste" data-id="${esc(l.id)}">${icone('liste')}<span>${esc(l.nom)}</span><span class="compteur">${n}</span></button></li>`;
      }).join('')}
      <li><button class="carte ligne-liste privee" data-action="aller" data-vue="nous" data-sous="cadeaux">${icone('cadeau')}<span>Mes idées cadeaux ${icone('cadenas', 'mini')}</span><span class="compteur">${S.cadeaux.filter((x) => x.par === S.config.moi && !x.offert).length}</span></button></li>
    </ul>
    ${S.formulaire === 'liste'
      ? `<form data-form="liste" class="saisie-com">
          <label class="cache" for="nl">Nom de la nouvelle liste</label>
          <input id="nl" name="nom" required maxlength="50" placeholder="Nom de la liste" autocomplete="off">
          <button class="envoi" aria-label="Créer la liste">${icone('envoyer')}</button>
        </form>`
      : '<button class="lien" data-action="form-ouvrir" data-f="liste">Créer une autre liste</button>'}`;
}

function vueBilan() {
  const m = moi();
  const a = autre();
  const ids = a ? [m.id, a.id] : [m.id];
  const annee = S.aujourdhui.slice(0, 4);
  const [depuis, jusqua] = S.periode === 'annee' ? [`${annee}-01-01`, `${annee}-12-31`] : ['0000-01-01', '9999-12-31'];
  const b = C.bilan({ jours: tousLesJours(), ids, pensees: S.pensees, points: S.points, depuis, jusqua });
  const nb = (x) => (x == null ? '0' : x.toLocaleString('fr-FR'));
  const pl = (n, un, plusieurs) => (n > 1 ? plusieurs : un);
  const deux = (f) => (a ? `toi ${f(m.id)} · ${esc(a.nom)} ${f(a.id)}` : `toi ${f(m.id)}`);
  const reacs = Object.entries(b.reactions).sort((x, y) => y[1] - x[1]);
  const totalReacs = reacs.reduce((s2, x) => s2 + x[1], 0);
  const moments = S.moments.filter((x) => x.date >= depuis && x.date <= jusqua).length;
  const tuile = (chiffre, texte, detail = '') => `<div class="tuile"><span class="chiffre">${chiffre}</span><span class="libelle">${texte}</span>${detail ? `<span class="note">${detail}</span>` : ''}</div>`;
  const periode = (id, label) => `<button class="segment ${S.periode === id ? 'actif' : ''}" data-action="periode" data-p="${id}" aria-pressed="${S.periode === id}">${label}</button>`;
  return `<button class="lien retour" data-action="retour" data-vue="histoire">${icone('retour')} Histoire</button>
    <h2 class="titre">Notre bilan</h2>
    <div class="segments">${periode('annee', `En ${annee}`)}${periode('tout', 'Depuis le début')}</div>
    ${!S.toutCharge ? '<p class="vide">Chargement de votre historique…</p>' : `
    <div class="grille-bilan">
      ${tuile(nb(b.ensemble), pl(b.ensemble, 'jour à répondre tous les deux', 'jours à répondre tous les deux'), `sur ${nb(b.questions)} ${pl(b.questions, 'question', 'questions')}`)}
      ${tuile(nb(b.serieMax), pl(b.serieMax, 'jour d’affilée, votre record', 'jours d’affilée, votre record'))}
      ${tuile(nb(b.messages), pl(b.messages, 'message sous vos réponses', 'messages sous vos réponses'))}
      ${tuile(nb(totalReacs), pl(totalReacs, 'réaction', 'réactions'), reacs.length ? `la préférée : ${labelReaction(reacs[0][0])}` : '')}
      ${tuile(nb(Object.values(b.pensees).reduce((x, y) => x + y, 0)), '« Je pense à toi »', deux((id) => nb(b.pensees[id])))}
      ${tuile(nb(moments), pl(moments, 'moment dans votre histoire', 'moments dans votre histoire'))}
    </div>
    <div class="carte pile">
      <p class="soustitre">${icone('meteo')} Note moyenne de vos semaines</p>
      <p>${deux((id) => (b.moyennes[id] == null ? 'pas encore' : `${nb(b.moyennes[id])}/10`))}</p>
    </div>
    ${a ? `<div class="carte pile">
      <p class="soustitre">${icone('devine')} Pronostics dans le mille</p>
      <p>${deux((id) => `${b.pronostics[id].oui} sur ${b.pronostics[id].total}`)}</p>
    </div>` : ''}
    <div class="carte pile">
      <p class="soustitre">Vos mots</p>
      ${b.mots.length
        ? `<div class="mots">${b.mots.map(([mot, n], k) => `<span class="mot taille-${Math.min(3, Math.floor(k / 3) + 1)}">${esc(mot)} <span class="note">${n}</span></span>`).join('')}</div>`
        : '<p class="note">Ils apparaîtront quand vous aurez écrit un peu plus.</p>'}
    </div>`}`;
}

function vueLivre() {
  const m = moi();
  const a = autre();
  const noms = a ? `${esc(m.nom)} et ${esc(a.nom)}` : esc(m.nom);
  if (!S.toutCharge) {
    return `<button class="lien retour" data-action="retour" data-vue="histoire">${icone('retour')} Histoire</button><p class="vide">Chargement de votre historique…</p>`;
  }
  const moments = [...S.moments].sort((x, y) => x.date.localeCompare(y.date));
  const jours = tousLesJours()
    .filter(([, j]) => j.q && a && j.r?.[m.id] && j.r?.[a.id])
    .sort((x, y) => x[0].localeCompare(y[0]));
  const lettres = S.lettres.filter((l) => l.ouverture <= S.aujourdhui).sort((x, y) => x.ouverture.localeCompare(y.ouverture));
  const ordre = a ? [m, a] : [m];
  return `<div class="livre-outils pile">
      <button class="lien retour" data-action="retour" data-vue="histoire">${icone('retour')} Histoire</button>
      <h2 class="titre">Notre livre</h2>
      <p class="sous">Votre histoire, vos questions et vos lettres ouvertes, mises en page pour l’impression. Choisis « Enregistrer en PDF » dans la fenêtre d’impression pour garder un fichier, ou pour le faire imprimer.</p>
      <button class="btn avec-icone" data-action="imprimer">${icone('livre')} Imprimer ou enregistrer en PDF</button>
      <p class="note">${moments.length} moment${moments.length > 1 ? 's' : ''}, ${jours.length} question${jours.length > 1 ? 's' : ''} à deux, ${lettres.length} lettre${lettres.length > 1 ? 's' : ''}.</p>
    </div>
    <article class="livre">
      <section class="couverture">
        ${LOGO}
        <h1>Nous deux</h1>
        <p class="noms">${noms}</p>
        <p class="note">${S.config.debut ? `Depuis le ${esc(C.formatDateLongue(S.config.debut))}` : ''}</p>
      </section>
      ${moments.length ? `<section class="chapitre"><h2>Notre histoire</h2>
        ${moments.map((mo) => `<div class="livre-moment">
          <p class="date">${esc(C.formatDateLongue(mo.date))}</p>
          <h3>${esc(mo.titre)}</h3>
          ${photoDe(mo) ? `<div class="photo"><img data-photo="${esc(photoDe(mo))}" alt="${esc(mo.titre)}"></div>` : ''}
          ${mo.texte ? `<p class="texte">${esc(mo.texte)}</p>` : ''}
        </div>`).join('')}</section>` : ''}
      ${jours.length ? `<section class="chapitre"><h2>Nos questions</h2>
        ${jours.map(([d, j]) => `<div class="livre-jour">
          <p class="date">${esc(C.formatDateLongue(d))}</p>
          <h3>${esc(j.q.texte)}</h3>
          ${ordre.map((p) => `<p class="texte"><span class="qui">${esc(p.nom)}</span>${esc(j.r[p.id].texte)}</p>`).join('')}
          ${(j.com || []).length ? `<div class="livre-com">${j.com.map((c) => `<p class="texte"><span class="qui">${esc(nomDe(c.par))}</span>${esc(c.texte)}</p>`).join('')}</div>` : ''}
        </div>`).join('')}</section>` : ''}
      ${lettres.length ? `<section class="chapitre"><h2>Nos lettres</h2>
        ${lettres.map((l) => `<div class="livre-jour">
          <p class="date">Écrite par ${esc(nomDe(l.par))} le ${esc(C.formatDateLongue(C.dateLocale(new Date(l.le))))}, ouverte le ${esc(C.formatDateLongue(l.ouverture))}</p>
          <p class="texte lettre-texte">${esc(l.texte)}</p>
        </div>`).join('')}</section>` : ''}
    </article>`;
}

async function attendrePhotos() {
  remplirPhotos();
  const limite = Date.now() + 10000;
  while (Date.now() < limite) {
    const imgs = [...racine.querySelectorAll('img[data-photo]')];
    if (imgs.every((i) => i.complete && i.naturalWidth > 0)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
}

function vueNous() {
  const { sous, id } = S.route;
  if (sous === 'jeu') return vueJeu();
  if (sous === 'liste') return vueListe(id);
  if (sous === 'sortie') return vueSortie();
  if (sous === 'cadeaux') return vueCadeaux();
  return `${blocJeux()}
    ${blocListes()}`;
}

function vueReglages() {
  const m = moi();
  return `<button class="lien retour" data-action="retour" data-vue="jour">${icone('retour')} Retour</button>
    <h2 class="titre">Réglages</h2>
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

// Ce qui attend sur chaque onglet : une pastille le signale quand on est ailleurs.
function pastilles() {
  const m = moi();
  const a = autre();
  const j = jourDe(S.aujourdhui);
  const cle = C.fenetrePoint(S.aujourdhui);
  const jour = Boolean(j?.q && !j.r?.[m.id])
    || S.lettres.some((l) => C.etatLettre(l, m.id, S.aujourdhui).aLire)
    || Boolean(cle && !S.points[cle]?.[m.id])
    || Boolean(a && penseesNonVues().length);
  return { jour, questions: joursQuiTAttendent().length > 0 };
}

function afficher() {
  if (!S.config) { racine.innerHTML = vueAccueil(); return; }
  if (!S.espace) {
    racine.innerHTML = `<section class="accueil centre">${LOGO}<p class="sous">${S.occupe ? 'Connexion…' : 'Impossible de joindre GitHub.'}</p>${S.occupe ? '' : '<button class="btn" data-action="reconnecter">Réessayer</button>'}</section>`;
    return;
  }
  if (!moi()) { racine.innerHTML = vueQui(); return; }

  const { vue } = S.route;
  let contenu;
  if (vue === 'questions') contenu = vueQuestions();
  else if (vue === 'histoire') contenu = vueHistoire();
  else if (vue === 'nous') contenu = vueNous();
  else if (vue === 'reglages') contenu = vueReglages();
  else contenu = vueJour(S.aujourdhui);

  const signes = pastilles();
  const onglet = (id, label) => {
    const actif = vue === id;
    return `<button class="onglet" data-action="onglet" data-vue="${id}" ${actif ? 'aria-current="page"' : ''}>${icone(id)}<span>${label}</span>${signes[id] && !actif ? '<span class="point" aria-label="Du nouveau"></span>' : ''}</button>`;
  };
  const a = autre();
  const nv = a ? penseesNonVues().length : 0;
  racine.innerHTML = `
    <header class="barre">
      <span class="marque">Nous deux</span>
      <span class="outils">
        ${a ? `<button class="icone-btn penser ${nv ? 'nouveau' : ''}" data-action="penser" aria-label="Envoyer « Je pense à toi » à ${esc(a.nom)}">${icone('coeur', nv ? 'plein' : '')}</button>` : ''}
        <button class="icone-btn ${S.occupe ? 'tourne' : ''}" data-action="actualiser" aria-label="Actualiser">${icone('actualiser')}</button>
        <button class="icone-btn ${vue === 'reglages' ? 'actif' : ''}" data-action="aller" data-vue="reglages" aria-label="Réglages">${icone('reglages')}</button>
      </span>
    </header>
    <main class="contenu">${contenu}</main>
    <nav class="onglets" aria-label="Navigation">
      ${onglet('jour', 'Aujourd’hui')}${onglet('questions', 'Questions')}${onglet('histoire', 'Histoire')}${onglet('nous', 'À deux')}
    </nav>`;
  remplirPhotos();
}

// Événements

// Un jeu se joue dans un ordre mélangé à chaque partie.
function nouveauJeu(id) {
  const jeu = JEUX.find((x) => x.id === id);
  if (!jeu) return null;
  const ordre = jeu.cartes.map((_, k) => k);
  for (let k = ordre.length - 1; k > 0; k--) {
    const r = Math.floor(Math.random() * (k + 1));
    [ordre[k], ordre[r]] = [ordre[r], ordre[k]];
  }
  return { id, ordre, i: 0 };
}

// Navigation
const positions = new Map(); // défilement de chaque écran, retrouvé au retour

function surEntree() {
  S.formulaire = null;
  S.tirage = null;
  S.idee = null;
  const { vue, sous, id } = S.route;
  if (vue === 'nous' && sous === 'jeu' && S.jeu?.id !== id) S.jeu = nouveauJeu(id);
  if (vue === 'histoire' && ['bilan', 'livre'].includes(sous) && !S.toutCharge && S.espace) travail(chargerTout);
}

function aller(vue, sous = null, id = null, { empiler = true } = {}) {
  const cible = { vue, sous, id };
  if (adresse(cible) === adresse(S.route)) { afficher(); window.scrollTo(0, 0); return; }
  positions.set(adresse(S.route), window.scrollY);
  if (vue === 'nous' && sous === 'jeu') S.jeu = null; // nouvelle partie, nouvel ordre
  S.route = cible;
  if (empiler) history.pushState({ app: true }, '', adresse(cible));
  else history.replaceState(history.state, '', adresse(cible));
  surEntree();
  afficher();
  window.scrollTo(0, 0);
}

// Le bouton retour de l'app fait comme celui du téléphone. Sur un écran ouvert directement, il remonte d'un cran.
function retour(vue, sous = null, id = null) {
  if (history.state?.app) history.back();
  else aller(vue, sous, id, { empiler: false });
}

window.addEventListener('popstate', () => {
  fermerFeuille(false);
  positions.set(adresse(S.route), window.scrollY);
  S.route = lireRoute();
  surEntree();
  afficher();
  window.scrollTo(0, positions.get(adresse(S.route)) || 0);
});

// Panneau de confirmation, en bas de l'écran, à la place des boîtes du système.
let fermerFeuille = () => {};
function demander({ titre, texte = '', ok = 'Confirmer', danger = false }) {
  fermerFeuille(false);
  return new Promise((resoudre) => {
    const fond = document.createElement('div');
    fond.className = 'feuille-fond';
    fond.innerHTML = `<div class="feuille" role="dialog" aria-modal="true" aria-labelledby="feuille-titre">
      <h2 id="feuille-titre" class="soustitre">${esc(titre)}</h2>
      ${texte ? `<p class="sous">${esc(texte)}</p>` : ''}
      <div class="pile serre">
        <button class="btn ${danger ? 'rouge' : ''}" data-r="1">${esc(ok)}</button>
        <button class="btn secondaire" data-r="0">Annuler</button>
      </div>
    </div>`;
    const touche = (e) => { if (e.key === 'Escape') fermerFeuille(false); };
    fermerFeuille = (reponse) => {
      fermerFeuille = () => {};
      document.removeEventListener('keydown', touche);
      fond.classList.remove('visible');
      setTimeout(() => fond.remove(), 200);
      resoudre(reponse);
    };
    fond.addEventListener('click', (e) => {
      const b = e.target.closest('[data-r]');
      if (b) fermerFeuille(b.dataset.r === '1');
      else if (e.target === fond) fermerFeuille(false);
    });
    document.addEventListener('keydown', touche);
    document.body.append(fond);
    requestAnimationFrame(() => fond.classList.add('visible'));
    fond.querySelector('[data-r="1"]').focus();
  });
}

racine.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-action]');
  if (!b) return;
  const action = b.dataset.action;
  const d = b.dataset;
  switch (action) {
    case 'accueil-creer': S.etapeAccueil = 'creer'; afficher(); break;
    case 'accueil-rejoindre': S.etapeAccueil = 'rejoindre'; afficher(); break;
    case 'accueil-choix': S.etapeAccueil = 'choix'; afficher(); break;
    case 'onglet':
      if (d.onglet) S.ongletHistoire = d.onglet;
      // Toucher l'onglet où l'on est déjà ramène à son écran principal.
      if (S.route.vue === d.vue && S.route.sous && history.state?.app) history.back();
      else aller(d.vue, null, null, { empiler: false });
      break;
    case 'aller': aller(d.vue, d.sous || null, d.id || null); break;
    case 'retour': retour(d.vue, d.sous || null, d.id || null); break;
    case 'ouvrir':
      if (d.date === S.aujourdhui) aller('jour', null, null, { empiler: false });
      else aller('questions', 'jour', d.date);
      break;
    case 'editer': S.formulaire = 'reponse'; afficher(); racine.querySelector('textarea')?.focus(); break;
    case 'annuler-edition': ecrireLocal(cleBrouillon(d.date), null); S.formulaire = null; afficher(); break;
    case 'form-ouvrir': {
      S.formulaire = d.f;
      afficher();
      const type = d.f.split(':')[0];
      const form = racine.querySelector(`form[data-form="${type}"]`);
      if (d.f.includes(':')) form?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      else form?.querySelector('input[name=titre], input[name=nom], textarea')?.focus();
      break;
    }
    case 'form-fermer': S.formulaire = null; afficher(); break;
    case 'actualiser': rafraichir(); break;
    case 'reconnecter': travail(connecter); break;
    case 'etre':
      S.config.moi = d.id; sauverConfig();
      travail(assurerQuestion); break;
    case 'plus-ancien': travail(chargerMoisAncien); break;
    case 'reagir': travail(() => reagir(d.date, d.type)); break;
    case 'suppr-com': travail(() => supprimerCommentaire(d.date, d.id)); break;
    case 'penser':
    case 'pensee-retour':
      if (action === 'pensee-retour') marquerPenseesVues();
      travail(async () => {
        await penserA();
        signaler(`${autre()?.nom || 'L’autre'} le verra à sa prochaine ouverture`);
      });
      break;
    case 'pensee-vue': marquerPenseesVues(); afficher(); break;
    case 'bienvenue-ok': ecrireLocal(CLE_BIENVENUE, true); afficher(); break;
    case 'jeu-suivant': if (S.jeu) S.jeu.i = Math.min(S.jeu.i + 1, S.jeu.ordre.length); afficher(); break;
    case 'jeu-precedent': if (S.jeu) S.jeu.i = Math.max(0, S.jeu.i - 1); afficher(); break;
    case 'jeu-recommencer': S.jeu = nouveauJeu(S.jeu?.id); afficher(); window.scrollTo(0, 0); break;
    case 'cocher': {
      const { liste, item } = d;
      travail(() => modifierListes((x) => {
        const it = trouverItem(x, liste, item);
        if (!it) return null;
        it.fait = !it.fait;
        it.faitLe = it.fait ? new Date().toISOString() : null;
        return x;
      }, 'liste', true));
      if (S.tirage === item) S.tirage = null;
      break;
    }
    case 'suppr-item': {
      const { liste, item } = d;
      travail(() => modifierListes((x) => {
        const l = x.listes.find((y) => y.id === liste);
        if (!l || !l.items.some((y) => y.id === item)) return null;
        l.items = l.items.filter((y) => y.id !== item);
        return x;
      }, 'liste', true));
      break;
    }
    case 'tirer': {
      const l = listesAffichees().find((x) => x.id === d.liste);
      const choix = l.items.filter((x) => !x.fait && x.id !== S.tirage);
      if (choix.length) S.tirage = choix[Math.floor(Math.random() * choix.length)].id;
      afficher(); break;
    }
    case 'suppr-liste': {
      const l = listesAffichees().find((x) => x.id === d.liste);
      if (!l || !(await demander({ titre: `Supprimer la liste « ${l.nom} » ?`, texte: 'Tout son contenu sera perdu, pour vous deux.', ok: 'Supprimer', danger: true }))) return;
      retour('nous');
      travail(() => modifierListes((x) => { x.listes = x.listes.filter((y) => y.id !== l.id); return x; }, 'liste supprimée'));
      break;
    }
    case 'periode': S.periode = d.p; afficher(); break;
    case 'imprimer':
      signaler('Préparation des photos…');
      await attendrePhotos();
      window.print();
      break;
    case 'juger': travail(() => juger(d.date, d.verdict)); break;
    case 'suppr-moment': {
      const mo = S.moments.find((x) => x.id === d.id);
      if (!mo || !(await demander({ titre: `Retirer « ${mo.titre} » ?`, texte: 'Le moment et sa photo seront retirés de votre histoire, pour vous deux.', ok: 'Retirer', danger: true }))) return;
      S.formulaire = null;
      travail(() => supprimerMoment(mo.id));
      break;
    }
    case 'lettre-delai': {
      const champ = racine.querySelector('form[data-form=lettre] input[name=ouverture]');
      if (champ) champ.value = C.ajouterMois(S.aujourdhui, Number(d.mois));
      racine.querySelectorAll('[data-action=lettre-delai]').forEach((x) => x.classList.toggle('active', x === b));
      break;
    }
    case 'lire-lettre':
      S.ongletHistoire = 'lettres';
      if (S.route.vue !== 'histoire' || S.route.sous) aller('histoire', null, null, { empiler: false });
      await travail(() => lireLettre(d.id));
      racine.querySelector('.lettre.depliee')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      break;
    case 'fermer-lettre': S.lettreOuverte = null; afficher(); break;
    case 'suppr-lettre': {
      const l = S.lettres.find((x) => x.id === d.id);
      if (!l || l.par !== S.config.moi || !(await demander({ titre: 'Retirer cette lettre ?', texte: 'Elle sera perdue, même pour toi.', ok: 'Retirer', danger: true }))) return;
      travail(() => modifierLettres((x) => {
        x.lettres = x.lettres.filter((y) => y.id !== l.id);
        return x;
      }, 'lettre retirée'));
      break;
    }
    case 'suppr-date': {
      const id = d.id;
      const x = S.dates.find((y) => y.id === id);
      if (!x || !(await demander({ titre: `Retirer « ${x.titre} » ?`, ok: 'Retirer', danger: true }))) return;
      S.formulaire = null;
      travail(async () => {
        const l = await modifierFichier('dates.json', 'dates', (y) => {
          y.dates = y.dates.filter((z) => z.id !== id);
          return y;
        }, 'date retirée');
        if (l) S.dates = l;
      });
      break;
    }
    case 'suppr-q': {
      const id = d.id;
      travail(() => modifierAjouts((x) => {
        const q = x.questions.find((y) => y.id === id);
        if (!q || q.pour) return null;
        x.questions = x.questions.filter((y) => y.id !== id);
        return x;
      }, 'question retirée'));
      break;
    }
    case 'creer-invit':
      travail(async () => {
        S.invitation = await creerInvitation(S.espace.cle, S.config.sel, S.config.repo || 'demo', S.config.jeton || 'demo');
      });
      break;
    case 'inviter':
      aller('reglages');
      if (!S.invitation) {
        travail(async () => {
          S.invitation = await creerInvitation(S.espace.cle, S.config.sel, S.config.repo || 'demo', S.config.jeton || 'demo');
        });
      }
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
      if (!(await demander({ titre: 'Déconnecter ce téléphone ?', texte: 'Les réponses restent dans le dépôt. Pour revenir, il faudra une invitation et le code secret.', ok: 'Déconnecter', danger: true }))) return;
      ecrireLocal(CLE_CONFIG, null);
      Object.assign(S, etatInitial(), { route: { vue: 'jour', sous: null, id: null } });
      history.replaceState({ app: false }, '', '#/jour');
      afficher();
      break;
    case 'parcours-choisir': {
      const p = PARCOURS.find((x) => x.id === d.id);
      if (!p || !(await demander({ titre: `Commencer « ${p.nom} » ?`, texte: `Pendant ${p.questions.length} jours, la question du jour viendra de ce parcours, pour vous deux. Vos questions glissées attendront la fin.`, ok: 'Commencer' }))) return;
      travail(async () => {
        const debut = await commencerParcours(p.id);
        signaler(debut === S.aujourdhui ? 'Parcours lancé : première question aujourd’hui' : 'Parcours lancé : première question demain');
      });
      break;
    }
    case 'parcours-arreter': {
      const def = PARCOURS.find((x) => x.id === S.parcours.actif?.id);
      if (!def || !(await demander({ titre: `Arrêter « ${def.nom} » ?`, texte: 'Les questions reviendront à la normale dès demain.', ok: 'Arrêter', danger: true }))) return;
      travail(() => modifierParcours((x) => {
        if (!x.actif) return null;
        x.actif = null;
        return x;
      }, 'parcours arrêté'));
      break;
    }
    case 'filtre': S.filtres[d.cle] = d.val; afficher(); break;
    case 'idee-tirer': {
      const choix = C.filtrerSorties(SORTIES, S.filtres).filter((x) => x.id !== S.idee);
      if (choix.length) S.idee = choix[Math.floor(Math.random() * choix.length)].id;
      afficher(); break;
    }
    case 'idee-ajouter': {
      const idee = SORTIES.find((x) => x.id === S.idee);
      if (!idee) return;
      const depart = LISTES_DEPART.find((x) => x.id === 'sorties');
      const cible = listesAffichees().find((x) => x.id === 'sorties');
      if (cible?.items.some((x) => !x.fait && x.texte === idee.texte)) { signaler(`Déjà dans « ${cible.nom} »`); return; }
      travail(async () => {
        await modifierListes((x) => {
          let l = x.listes.find((y) => y.id === 'sorties');
          if (!l) { l = { ...depart, items: [] }; x.listes.push(l); }
          if (l.items.some((y) => !y.fait && y.texte === idee.texte)) return null;
          l.items.unshift({ id: idHasard(), texte: idee.texte, fait: false, par: S.config.moi, le: new Date().toISOString() });
          return x;
        }, 'liste', true);
        signaler(`Ajoutée à « ${cible?.nom || depart.nom} »`);
      });
      break;
    }
    case 'cadeau-offert': {
      const id = d.id;
      travail(() => modifierCadeaux((x) => {
        const y = x.idees.find((z) => z.id === id && z.par === S.config.moi);
        if (!y) return null;
        y.offert = !y.offert;
        y.offertLe = y.offert ? new Date().toISOString() : null;
        return x;
      }, 'idée', true));
      break;
    }
    case 'cadeau-suppr': {
      const id = d.id;
      travail(() => modifierCadeaux((x) => {
        if (!x.idees.some((z) => z.id === id && z.par === S.config.moi)) return null;
        x.idees = x.idees.filter((z) => z.id !== id);
        return x;
      }, 'idée', true));
      break;
    }
    case 'histoire-onglet': S.ongletHistoire = d.o; S.formulaire = null; afficher(); break;
    case 'journal-filtre': S.filtreJournal = d.f; afficher(); break;
    default:
  }
});

// Les blocs dépliables gardent leur état d'un affichage à l'autre.
racine.addEventListener('toggle', (e) => {
  const cle = e.target.dataset?.cle;
  if (!cle) return;
  if (e.target.open) S.ouverts.add(cle);
  else S.ouverts.delete(cle);
}, true);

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
      S.formulaire = null;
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
  } else if (type === 'cadeau') {
    const texte = v.texte.trim();
    if (!texte) return;
    travail(() => modifierCadeaux((d) => {
      d.idees.unshift({ id: idHasard(), par: S.config.moi, texte, le: new Date().toISOString(), offert: false });
      return d;
    }, 'idée', true));
  } else if (type === 'item') {
    const texte = v.texte.trim();
    if (!texte) return;
    const liste = f.dataset.liste;
    travail(() => modifierListes((d) => {
      const l = d.listes.find((x) => x.id === liste);
      if (!l) throw new Error('Cette liste n’existe plus.');
      l.items.unshift({ id: idHasard(), texte, fait: false, par: S.config.moi, le: new Date().toISOString() });
      return d;
    }, 'liste', true));
  } else if (type === 'liste') {
    const nom = v.nom.trim();
    if (!nom) return;
    const id = idHasard();
    S.formulaire = null;
    travail(() => modifierListes((d) => { d.listes.push({ id, nom, items: [] }); return d; }, 'nouvelle liste', true));
  } else if (type === 'devine') {
    const texte = v.texte.trim();
    if (!texte) return;
    const date = f.dataset.date;
    travail(async () => {
      await deviner(date, texte);
      ecrireLocal(cleBrouillon(`dev-${date}`), null);
      signaler('Pronostic enregistré');
    });
  } else if (type === 'moment') {
    if (!v.titre.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(v.date)) return;
    const id = f.dataset.id || null;
    travail(async () => {
      await enregistrerMoment(id, v);
      S.formulaire = null;
      signaler(id ? 'Moment modifié' : 'Moment ajouté à votre histoire');
    });
  } else if (type === 'lettre') {
    const texte = v.texte.trim();
    if (!texte) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.ouverture) || v.ouverture <= S.aujourdhui) {
      signaler('Choisis une date d’ouverture dans le futur.', true);
      return;
    }
    travail(async () => {
      await modifierLettres((x) => {
        x.lettres.push({ id: idHasard(), par: S.config.moi, pour: v.pour === 'nous' ? 'nous' : 'autre', texte, ouverture: v.ouverture, le: new Date().toISOString(), lue: {} });
        return x;
      }, 'lettre scellée');
      ecrireLocal(cleBrouillon('lettre'), null);
      S.formulaire = null;
      signaler('Lettre scellée');
    });
  } else if (type === 'date') {
    const titre = v.titre.trim();
    if (!titre || !/^\d{4}-\d{2}-\d{2}$/.test(v.date)) return;
    const id = f.dataset.id || null;
    travail(async () => {
      const l = await modifierFichier('dates.json', 'dates', (x) => {
        if (id) {
          const o = x.dates.find((y) => y.id === id);
          if (!o) throw new Error('Cette date n’existe plus.');
          Object.assign(o, { titre, date: v.date, annuel: Boolean(v.annuel) });
        } else {
          x.dates.push({ id: idHasard(), titre, date: v.date, annuel: Boolean(v.annuel), par: S.config.moi });
        }
        return x;
      }, id ? 'date modifiée' : 'date ajoutée');
      if (l) S.dates = l;
      S.formulaire = null;
      signaler(id ? 'Date modifiée' : 'Date ajoutée');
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
history.replaceState({ app: false }, '', adresse(S.route));
surEntree();
if (S.config) {
  travail(async () => {
    await connecter();
    if (S.route.vue === 'histoire' && ['bilan', 'livre'].includes(S.route.sous)) await chargerTout();
  });
} else afficher();
