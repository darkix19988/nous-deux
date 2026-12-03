// Données : lecture, synchronisation et écriture des fichiers de l'espace.

import * as C from './core.js';
import { BANQUE } from './questions.js';
import { LISTES_DEPART, PARCOURS } from './jeux.js';
import { deriverCle, exporterCle, importerCle, chiffrer, dechiffrer, versB64, aleatoire, lireInvitation } from './crypto.js';
import { DepotGitHub, DepotDemo, Espace } from './store.js';
import { Cache } from './cache.js';
import {
  PARAMS, DEMO, aujourdhui, racine, S, lireLocal, ecrireLocal, sauverConfig, cleBrouillon, CLE_PENSEES_VUES, idHasard, moi, autre, jourDe, signaler,
} from './etat.js';
import { urlPhoto, afficher } from './vues.js';

// Données

export function depotCourant(repo = S.config.repo, jeton = S.config.jeton) {
  return DEMO ? new DepotDemo('nd.demo.depot', PARAMS.has('horsligne')) : new DepotGitHub(repo, jeton);
}

export async function nouvelEspace() {
  const cache = new Cache(DEMO ? `demo${DEMO}` : S.config.repo);
  return new Espace(depotCourant(), await importerCle(S.config.cle), cache);
}

// Fichiers de l'espace (hors mois et photos) : où ils sont, ce que l'app en garde, leur contenu de départ.
export const FICHIERS = {
  personnes: { chemin: 'personnes.json', de: (d) => d?.personnes || [], vide: () => ({ personnes: [] }) },
  ajouts: { chemin: 'ajouts.json', de: (d) => d?.questions || [], vide: () => ({ questions: [] }) },
  dates: { chemin: 'dates.json', de: (d) => d?.dates || [], vide: () => ({ dates: [] }) },
  pensees: { chemin: 'pensees.json', de: (d) => d?.pensees || [], vide: () => ({ pensees: [] }) },
  points: { chemin: 'points.json', de: (d) => d?.points || {}, vide: () => ({ points: {} }) },
  moments: { chemin: 'moments.json', de: (d) => d?.moments || [], vide: () => ({ moments: [] }) },
  lettres: { chemin: 'lettres.json', de: (d) => d?.lettres || [], vide: () => ({ lettres: [] }) },
  listes: { chemin: 'listes.json', de: (d) => d?.listes || null, vide: () => ({ listes: listesDepart() }) },
  parcours: { chemin: 'parcours.json', de: (d) => d || { actif: null, termines: [] }, vide: () => ({ actif: null, termines: [] }) },
  cadeaux: { chemin: 'cadeaux.json', de: (d) => d?.idees || [], vide: () => ({ idees: [] }) },
};

export function poser(nom, data) {
  S.brut[nom] = data;
  S[nom] = FICHIERS[nom].de(data);
}

// La seule façon de modifier un de ces fichiers. fn reçoit le contenu à jour et le modifie,
// ou renvoie null s'il n'y a rien à changer. Avec optimiste, l'écran change avant la réponse de GitHub.
export async function modifierDonnees(nom, fn, message = nom, optimiste = false) {
  const f = FICHIERS[nom];
  if (optimiste) {
    const copie = structuredClone(S.brut[nom] ?? f.vide());
    if (fn(copie) !== null) { poser(nom, copie); afficher(); }
  }
  const res = await S.espace.modifier(f.chemin, (d) => fn(d || f.vide()), message);
  if (res) poser(nom, res.data);
  return S[nom];
}

export const videMois = () => ({ data: { jours: {} }, sha: null });

// local : seulement la copie du téléphone, pour afficher tout de suite. Sinon GitHub, en ne relisant que ce qui a changé.
export async function charger(local = false) {
  S.aujourdhui = aujourdhui();
  const lire = (chemin) => (local ? S.espace.lireLocal(chemin) : S.espace.lire(chemin));
  const m = C.moisDe(S.aujourdhui);
  const mp = C.moisPrecedent(m);
  const noms = Object.keys(FICHIERS);
  const [mc, mpr, ...lus] = await Promise.all([
    lire(`mois/${m}.json`),
    lire(`mois/${mp}.json`),
    ...noms.map((n) => lire(FICHIERS[n].chemin)),
  ]);
  noms.forEach((n, i) => poser(n, lus[i]?.data ?? null));
  S.mois[m] = mc || videMois();
  S.mois[mp] = mpr || videMois();
  if (!S.plusAncien || S.plusAncien > mp) S.plusAncien = mp;
  if (!local && !S.horsLigne && moi()) await assurerQuestion();
}

// Un appel à GitHub pour savoir ce qui a changé, puis seulement ces fichiers.
// Sans réseau, l'app continue avec la copie du téléphone.
export async function synchroniser() {
  try {
    await S.espace.synchroniser();
    S.horsLigne = false;
  } catch (e) {
    if (e.statut !== 0) throw e;
    S.horsLigne = true;
  }
  await charger();
}

export let synchro = null; // synchronisation en cours, attendue par les écritures
export function synchroniserFond() {
  if (!synchro) {
    S.synchro = true;
    synchro = synchroniser().finally(() => { synchro = null; S.synchro = false; });
  }
  return synchro;
}

// Création ou arrivée sur un espace : on attend GitHub.
export async function connecter() {
  S.espace = await nouvelEspace();
  await synchroniser();
}

// Ouverture de l'app : la copie du téléphone s'affiche tout de suite, GitHub suit en arrière-plan.
export async function demarrer() {
  S.synchro = true;
  afficher();
  const espace = await nouvelEspace();
  S.espace = espace;
  try { await charger(true); } catch { /* copie illisible : on attend GitHub */ }
  afficher();
  try {
    await synchroniserFond();
  } catch (e) {
    console.error(e);
    signaler(e.message || 'GitHub ne répond pas.', true);
    if (!S.personnes.length) S.espace = null; // rien à montrer : écran « Réessayer »
  }
  afficher();
}

export async function assurerQuestion() {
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
    await modifierDonnees('ajouts', (d) => {
      const q = d.questions.find((x) => x.id === choix.id);
      if (!q || q.pour) return null;
      q.pour = date;
      return d;
    }, 'question utilisée');
  }
}

export async function rafraichir(silencieux = false) {
  if (!S.espace || S.occupe) return;
  if (!silencieux) afficher(); // l'icône tourne pendant la synchronisation
  try {
    await synchroniserFond();
    if (!silencieux) signaler(S.horsLigne ? 'Hors ligne : rien de neuf sans réseau' : 'À jour');
  } catch (e) {
    if (!silencieux) signaler(e.message || 'GitHub ne répond pas.', true);
  }
  // Pas de redessin pendant que quelqu'un tape : les données seront affichées à la prochaine action.
  const actif = document.activeElement;
  if (silencieux && actif?.matches?.('textarea, input') && racine.contains(actif)) return;
  afficher();
}

// Modifie un jour du fichier du mois. Avec optimiste, l'écran change tout de suite,
// avant la réponse de GitHub (utile pour les réactions, qui doivent paraître instantanées).
export async function modifierJour(date, fn, message, optimiste = false) {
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

export async function repondre(date, texte) {
  await modifierJour(date, (j) => {
    j.r ||= {};
    const avant = j.r[S.config.moi];
    const maintenant = new Date().toISOString();
    j.r[S.config.moi] = avant ? { ...avant, texte, modifie: maintenant } : { texte, le: maintenant };
  }, 'réponse');
}

export async function reagir(date, type) {
  await modifierJour(date, (j) => {
    j.reac ||= {};
    if (j.reac[S.config.moi] === type) delete j.reac[S.config.moi];
    else j.reac[S.config.moi] = type;
  }, 'réaction', true);
}

export async function commenter(date, texte) {
  await modifierJour(date, (j) => {
    j.com ||= [];
    j.com.push({ id: idHasard(), par: S.config.moi, texte, le: new Date().toISOString() });
  }, 'message');
}

export async function supprimerCommentaire(date, id) {
  await modifierJour(date, (j) => {
    const avant = (j.com || []).length;
    j.com = (j.com || []).filter((c) => !(c.id === id && c.par === S.config.moi));
    return j.com.length === avant ? null : j;
  }, 'message retiré', true);
}

export async function penserA() {
  await modifierDonnees('pensees', (d) => {
    d.pensees.push({ id: idHasard(), de: S.config.moi, le: new Date().toISOString() });
    d.pensees = d.pensees.slice(-100);
    return d;
  }, 'pensée');
}

// Devine sa réponse

export async function deviner(date, texte) {
  await modifierJour(date, (j) => {
    j.devine ||= {};
    j.devine[S.config.moi] = { texte, le: new Date().toISOString() };
  }, 'pronostic');
}

// C'est la personne devinée qui juge le pronostic.
export async function juger(date, verdict) {
  const a = autre();
  await modifierJour(date, (j) => {
    const d = j.devine?.[a?.id];
    if (!d) return null;
    if (d.verdict === verdict) delete d.verdict;
    else d.verdict = verdict;
  }, 'verdict', true);
}

// Photos : réduites à 1280 px et moins de 450 Ko avant chiffrement, pour rester légères sur GitHub.
export async function preparerPhoto(fichier) {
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

// Ancien format : photo: true, rangée sous l'id du moment. Nouveau : photo contient l'id de la photo.
export const photoDe = (mo) => (mo.photo === true ? mo.id : mo.photo || null);

export async function enregistrerMoment(id, v) {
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
  await modifierDonnees('moments', (x) => {
    if (id) {
      const m = x.moments.find((y) => y.id === id);
      if (!m) throw new Error('Ce moment n’existe plus.');
      Object.assign(m, champs, { modifie: new Date().toISOString() });
    } else {
      x.moments.push({ id: idHasard(), ...champs, par: S.config.moi, le: new Date().toISOString() });
    }
    return x;
  }, id ? 'moment modifié' : 'moment ajouté');
  if (aRetirer) await S.espace.supprimer(`photos/${aRetirer}.json`, 'photo retirée');
}

export async function supprimerMoment(id) {
  const m = S.moments.find((x) => x.id === id);
  await modifierDonnees('moments', (x) => {
    x.moments = x.moments.filter((y) => y.id !== id);
    return x;
  }, 'moment retiré');
  if (m && photoDe(m)) await S.espace.supprimer(`photos/${photoDe(m)}.json`, 'photo retirée');
}

// Lettres pour plus tard

export async function lireLettre(id) {
  S.lettreOuverte = id;
  const l = S.lettres.find((x) => x.id === id);
  if (l && C.etatLettre(l, S.config.moi, S.aujourdhui).aLire) {
    await modifierDonnees('lettres', (x) => {
      const y = x.lettres.find((z) => z.id === id);
      if (!y || y.lue?.[S.config.moi]) return null;
      y.lue = { ...(y.lue || {}), [S.config.moi]: new Date().toISOString() };
      return x;
    }, 'lettre lue');
  }
}

// Parcours à deux

export async function cloreParcours() {
  await modifierDonnees('parcours', (d) => {
    if (!C.parcoursFini(d.actif, PARCOURS, C.etapesParcours(d.actif, tousLesJours()))) return null;
    d.termines.push({ ...d.actif, fin: S.aujourdhui });
    d.actif = null;
    return d;
  }, 'parcours terminé');
}

// Un jour déjà entamé (réponse, pronostic ou question glissée par l'un de vous) garde sa question :
// le parcours commence alors demain.
export const jourEntame = (j) => Boolean(j?.q) && (Object.keys(j.r || {}).length > 0 || Object.keys(j.devine || {}).length > 0 || j.q.id.startsWith('a') || Boolean(j.q.parcours));

export async function commencerParcours(id) {
  const date = S.aujourdhui;
  let debut = jourEntame(jourDe(date)) ? C.ajouterJours(date, 1) : date;
  await modifierDonnees('parcours', (d) => {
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
    await modifierDonnees('parcours', (d) => {
      if (d.actif?.id !== id) return null;
      d.actif.debut = debut;
      return d;
    }, 'parcours décalé');
  } else {
    ecrireLocal(cleBrouillon(date), null);
  }
  return debut;
}

// Tout l'historique, pour le bilan et le livre.
export async function chargerDepuis(debut) {
  const manquants = C.moisEntre(debut, C.moisDe(S.aujourdhui)).filter((m) => !S.mois[m]);
  const lus = await Promise.all(manquants.map((m) => S.espace.lire(`mois/${m}.json`)));
  manquants.forEach((m, i) => { S.mois[m] = lus[i] || videMois(); });
  if (!S.plusAncien || debut < S.plusAncien) S.plusAncien = debut;
}

export async function chargerTout() {
  await chargerDepuis(C.moisDe(S.config.debut || S.aujourdhui));
  S.toutCharge = true;
}

export const tousLesJours = () => Object.values(S.mois).flatMap((f) => Object.entries(f.data?.jours || {}));

// Listes à deux

export const listesDepart = () => LISTES_DEPART.map((l) => ({ ...l, items: [] }));
export const listesAffichees = () => S.listes || listesDepart();

export const trouverItem = (d, liste, item) => d.listes.find((l) => l.id === liste)?.items.find((x) => x.id === item);

export function penseesNonVues() {
  const vues = lireLocal(CLE_PENSEES_VUES) || '';
  return S.pensees.filter((p) => p.de !== S.config.moi && p.le > vues);
}

export function marquerPenseesVues() {
  const dernieres = S.pensees.filter((p) => p.de !== S.config.moi).map((p) => p.le).sort();
  if (dernieres.length) ecrireLocal(CLE_PENSEES_VUES, dernieres[dernieres.length - 1]);
}

export async function chargerMoisAncien() {
  const m = C.moisPrecedent(S.plusAncien);
  S.mois[m] = (await S.espace.lire(`mois/${m}.json`)) || videMois();
  S.plusAncien = m;
}

// Mise en place d'un téléphone

export async function verifierMeta(depot, cle) {
  const f = await depot.lire('meta.json');
  if (!f) throw new Error('Ce dépôt ne contient pas encore d’espace. Il faut d’abord le créer.');
  const meta = JSON.parse(f.texte);
  try { await dechiffrer(cle, meta.controle); } catch { throw new Error('Ce code secret n’ouvre pas cet espace.'); }
  return meta;
}

export async function creerEspace(repo, jeton, code) {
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

export async function rejoindreEspace(invitation, code) {
  const inv = await lireInvitation(invitation, code);
  const depot = depotCourant(inv.repo, inv.jeton);
  const meta = await verifierMeta(depot, inv.cle);
  S.config = { repo: inv.repo, jeton: inv.jeton, sel: inv.sel, debut: meta.debut, cle: await exporterCle(inv.cle), moi: null };
  sauverConfig();
  await connecter();
}
