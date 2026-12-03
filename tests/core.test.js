import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../core.js';
import { BANQUE } from '../questions.js';
import {
  deriverCle, chiffrer, dechiffrer, exporterCle, importerCle, creerInvitation, lireInvitation, versB64, aleatoire,
  texteVersB64, b64VersTexte,
} from '../crypto.js';
import { DepotDemo, Espace } from '../store.js';

test('dates : mois précédent, jour précédent', () => {
  assert.equal(C.moisPrecedent('2026-01'), '2025-12');
  assert.equal(C.moisPrecedent('2026-12'), '2026-11');
  assert.equal(C.jourPrecedent('2026-03-01'), '2026-02-28');
  assert.equal(C.jourPrecedent('2028-03-01'), '2028-02-29');
  assert.equal(C.jourPrecedent('2027-01-01'), '2026-12-31');
});

test('format de date en français', () => {
  assert.equal(C.formatDate('2026-12-02', '2026-12-02'), 'mercredi 2 décembre');
  assert.equal(C.formatDate('2025-12-02', '2026-12-02'), 'mardi 2 décembre 2025');
  assert.equal(C.nomDuJour('2026-12-01', '2026-12-02'), 'Hier');
  assert.equal(C.nomDuJour('2026-11-30', '2026-12-02'), 'Lundi 30 novembre');
});

test('banque : pas de doublon, pas de tiret long, ponctuation finale', () => {
  assert.equal(new Set(BANQUE).size, BANQUE.length);
  for (const q of BANQUE) {
    assert.ok(!/[–—]/.test(q), q);
    assert.match(q, /[?.]$/, q);
  }
  assert.ok(BANQUE.length >= 200);
});

test('banque : une question différente chaque jour sur un cycle complet', () => {
  const n = BANQUE.length;
  const vues = new Set();
  let d = '2027-12-31';
  for (let i = 0; i < n; i++) { vues.add(C.questionBanque(d, BANQUE).id); d = C.jourPrecedent(d); }
  assert.equal(vues.size, n);
  // même question sur les deux téléphones
  assert.deepEqual(C.questionBanque('2026-12-02', BANQUE), C.questionBanque('2026-12-02', BANQUE));
});

test('les questions ajoutées passent avant, la plus ancienne d’abord', () => {
  const ajouts = [
    { id: 'a2', texte: 'B', par: 'x', le: '2026-12-02T10:00:00Z' },
    { id: 'a1', texte: 'A', par: 'y', le: '2026-12-01T10:00:00Z' },
    { id: 'a0', texte: 'Z', par: 'y', le: '2026-11-01T10:00:00Z', pour: '2026-11-02' },
  ];
  assert.equal(C.choisirQuestion('2026-12-03', BANQUE, ajouts).id, 'a1');
  assert.equal(C.choisirQuestion('2026-12-03', BANQUE, ajouts, new Set(['a1'])).id, 'a2');
  assert.match(C.choisirQuestion('2026-12-03', BANQUE, []).id, /^b\d+$/);
});

test('état du jour : la réponse de l’autre reste cachée tant que je n’ai pas répondu', () => {
  const j = { r: { x: { texte: 'oui' } } };
  assert.deepEqual(C.etatJour(j, 'y', 'x'), { jaiRepondu: false, autreARepondu: true, voirAutre: false, complet: false });
  j.r.y = { texte: 'moi aussi' };
  assert.equal(C.etatJour(j, 'y', 'x').voirAutre, true);
});

test('série de jours complets', () => {
  const jours = {
    '2026-12-02': { r: { x: 1 } },
    '2026-12-01': { r: { x: 1, y: 1 } },
    '2026-11-30': { r: { x: 1, y: 1 } },
    '2026-11-28': { r: { x: 1, y: 1 } },
  };
  assert.equal(C.serie((d) => jours[d], ['x', 'y'], '2026-12-02'), 2);
  jours['2026-12-02'].r.y = 1;
  assert.equal(C.serie((d) => jours[d], ['x', 'y'], '2026-12-02'), 3);
});

test('chiffrement : aller-retour, mauvaise clé refusée', async () => {
  const sel = versB64(aleatoire(16));
  const cle = await deriverCle('  notre phrase secrète ', sel);
  const e = await chiffrer(cle, { texte: 'Écrit avec des accents, et des « guillemets ».' });
  assert.deepEqual(await dechiffrer(cle, e), { texte: 'Écrit avec des accents, et des « guillemets ».' });
  // espaces autour du code ignorés, clé exportable puis réimportable
  const meme = await importerCle(await exporterCle(await deriverCle('notre phrase secrète', sel)));
  assert.equal((await dechiffrer(meme, e)).texte.length > 0, true);
  const autre = await deriverCle('autre phrase', sel);
  await assert.rejects(() => dechiffrer(autre, e));
  assert.equal(b64VersTexte(texteVersB64('été ♥')), 'été ♥');
});

test('invitation : se lit avec le bon code seulement', async () => {
  const sel = versB64(aleatoire(16));
  const cle = await deriverCle('code123', sel);
  const inv = await creerInvitation(cle, sel, 'moi/depot', 'github_pat_x');
  assert.ok(inv.startsWith('ND1.'));
  const lu = await lireInvitation(`  ${inv}\n`, 'code123');
  assert.equal(lu.repo, 'moi/depot');
  assert.equal(lu.jeton, 'github_pat_x');
  await assert.rejects(() => lireInvitation(inv, 'mauvais'), /ne correspond pas/);
  await assert.rejects(() => lireInvitation('n’importe quoi', 'code123'), /incomplète/);
});

test('écritures simultanées : aucune réponse perdue', async () => {
  const memoire = new Map();
  globalThis.localStorage = { getItem: (k) => memoire.get(k) ?? null, setItem: (k, v) => memoire.set(k, String(v)), removeItem: (k) => memoire.delete(k) };
  const cle = await deriverCle('code123', versB64(aleatoire(16)));
  const a = new Espace(new DepotDemo('test'), cle);
  const b = new Espace(new DepotDemo('test'), cle);
  await a.modifier('mois/2026-12.json', () => ({ jours: { '2026-12-02': { q: { id: 'b1', texte: 'Q' }, r: {} } } }), 'q');
  const repondre = (esp, id) => esp.modifier('mois/2026-12.json', (d) => { d.jours['2026-12-02'].r[id] = { texte: id }; return d; }, 'r');
  await Promise.all([repondre(a, 'x'), repondre(b, 'y')]);
  const final = await a.lire('mois/2026-12.json');
  assert.deepEqual(Object.keys(final.data.jours['2026-12-02'].r).sort(), ['x', 'y']);
  // le dépôt ne contient que du chiffré
  assert.ok(!memoire.get('test').includes('2026-12-02'));
});

test('jours de la semaine et fenêtre du point hebdo', () => {
  assert.equal(C.jourSemaine('2026-12-06'), 0); // dimanche
  assert.equal(C.jourSemaine('2026-12-03'), 4); // jeudi
  assert.equal(C.fenetrePoint('2026-12-06'), '2026-12-06');
  assert.equal(C.fenetrePoint('2026-12-08'), '2026-12-06'); // mardi : rattrapage
  assert.equal(C.fenetrePoint('2026-12-09'), null); // mercredi : fermé
  assert.equal(C.fenetrePoint('2027-01-04'), '2027-01-03');
  assert.equal(C.ajouterJours('2026-12-31', 1), '2027-01-01');
});

test('dates importantes : prochaine occurrence et compte à rebours', () => {
  assert.deepEqual(C.prochaineOccurrence('2023-12-20', true, '2026-12-03'), { date: '2026-12-20', ans: 3 });
  assert.deepEqual(C.prochaineOccurrence('2023-03-10', true, '2026-12-03'), { date: '2027-03-10', ans: 4 });
  assert.deepEqual(C.prochaineOccurrence('2024-02-29', true, '2027-01-10'), { date: '2027-02-28', ans: 3 });
  assert.deepEqual(C.prochaineOccurrence('2026-12-24', false, '2026-12-03'), { date: '2026-12-24', ans: 0 });
  assert.equal(C.prochaineOccurrence('2026-11-01', false, '2026-12-03'), null);
  assert.deepEqual(C.prochaineOccurrence('2026-12-03', true, '2026-12-03'), { date: '2026-12-03', ans: 0 });
  const l = C.datesAVenir([
    { id: 1, titre: 'Vacances', date: '2027-02-10', annuel: false },
    { id: 2, titre: 'Nous', date: '2024-12-05', annuel: true },
    { id: 3, titre: 'Passé', date: '2026-01-01', annuel: false },
  ], '2026-12-03');
  assert.deepEqual(l.map((d) => [d.id, d.dans, d.ans]), [[2, 2, 2], [1, 69, 0]]);
  assert.equal(C.libelleDans(0), 'aujourd’hui');
  assert.equal(C.libelleDans(1), 'demain');
  assert.equal(C.libelleDans(12), 'dans 12 jours');
});

test('pronostics : score par personne, verdicts jugés seulement', () => {
  const jours = [
    { devine: { x: { texte: 'a', verdict: 'oui' }, y: { texte: 'b', verdict: 'non' } } },
    { devine: { x: { texte: 'c', verdict: 'presque' } } },
    { devine: { x: { texte: 'd' } } },
    {},
  ];
  const s = C.scorePronostics(jours, ['x', 'y']);
  assert.deepEqual(s.x, { oui: 1, presque: 1, non: 0, total: 2 });
  assert.deepEqual(s.y, { oui: 0, presque: 0, non: 1, total: 1 });
});

test('lettres pour plus tard : scellées jusqu’à leur date', () => {
  const l = { par: 'x', pour: 'autre', ouverture: '2027-12-20' };
  assert.deepEqual(C.etatLettre(l, 'y', '2026-12-03'), { ouverte: false, pourMoi: true, dans: 382, aLire: false });
  assert.equal(C.etatLettre(l, 'y', '2027-12-20').aLire, true);
  assert.equal(C.etatLettre(l, 'x', '2027-12-20').aLire, false); // l'auteur peut la relire, mais n'est pas destinataire
  assert.equal(C.etatLettre({ ...l, pour: 'nous' }, 'x', '2027-12-21').aLire, true);
  assert.equal(C.etatLettre({ ...l, lue: { y: '2027-12-20' } }, 'y', '2027-12-25').aLire, false);
});

test('photos : chiffrement d’octets aller-retour', async () => {
  const { chiffrerOctets, dechiffrerOctets } = await import('../crypto.js');
  const cle = await deriverCle('code123', versB64(aleatoire(16)));
  const octets = new Uint8Array(200000).map((_, i) => (i * 31) % 256);
  const e = await chiffrerOctets(cle, octets);
  assert.deepEqual(await dechiffrerOctets(cle, e), octets);
});

test('ajout de mois et date longue', () => {
  assert.equal(C.ajouterMois('2026-12-03', 6), '2027-06-03');
  assert.equal(C.ajouterMois('2026-12-03', 60), '2031-12-03');
  assert.equal(C.ajouterMois('2027-01-31', 1), '2027-02-28');
  assert.equal(C.ajouterMois('2028-01-31', 1), '2028-02-29');
  assert.equal(C.formatDateLongue('2024-06-12'), '12 juin 2024');
});

test('mois entre deux dates, du plus récent au plus ancien', () => {
  assert.deepEqual(C.moisEntre('2026-11', '2027-02'), ['2027-02', '2027-01', '2026-12', '2026-11']);
  assert.deepEqual(C.moisEntre('2026-12', '2026-12'), ['2026-12']);
});

test('mots fréquents : sans les petits mots, au moins deux fois', () => {
  const m = C.motsFrequents(['La montagne avec toi, toujours la montagne.', 'Montagne et voyage, voyage encore.', 'Une seule fois : Japon']);
  assert.deepEqual(m, [['montagne', 3], ['voyage', 2]]);
});

test('bilan d’une période', () => {
  const r = (t) => ({ texte: t, le: '2026-12-01T10:00:00Z' });
  const jours = [
    ['2026-12-01', { q: {}, r: { x: r('soleil plage'), y: r('soleil') }, com: [{}, {}], reac: { x: 'coeur', y: 'coeur' } }],
    ['2026-12-02', { q: {}, r: { x: r('plage'), y: r('montagne') }, reac: { y: 'rire' } }],
    ['2026-12-03', { q: {}, r: { x: r('neige') } }],
    ['2026-12-04', { q: {}, r: { x: r('a'), y: r('b') }, devine: { x: { verdict: 'oui' } } }],
    ['2025-06-01', { q: {}, r: { x: r('ancien'), y: r('ancien') } }],
  ];
  const b = C.bilan({
    jours, ids: ['x', 'y'], depuis: '2026-01-01', jusqua: '2026-12-31',
    pensees: [{ de: 'x', le: '2026-12-02T08:00:00Z' }, { de: 'y', le: '2025-01-01T08:00:00Z' }],
    points: { '2026-11-29': { x: { note: 8 }, y: { note: 9 } }, '2026-12-06': { x: { note: 7 } } },
  });
  assert.equal(b.questions, 4);
  assert.equal(b.ensemble, 3);
  assert.equal(b.serieMax, 2);
  assert.equal(b.messages, 2);
  assert.deepEqual(b.reponses, { x: 4, y: 3 });
  assert.deepEqual(b.reactions, { coeur: 2, rire: 1 });
  assert.deepEqual(b.pensees, { x: 1, y: 0 });
  assert.deepEqual(b.moyennes, { x: 7.5, y: 9 });
  assert.equal(b.pronostics.x.oui, 1);
  assert.deepEqual(b.mots, [['plage', 2], ['soleil', 2]]);
});

test('jeux : cartes sans doublon ni tiret long', async () => {
  const { JEUX } = await import('../jeux.js');
  for (const jeu of JEUX) {
    const textes = jeu.cartes.map((c) => (Array.isArray(c) ? c.join(' / ') : c));
    assert.equal(new Set(textes).size, textes.length, jeu.id);
    for (const t of textes) assert.ok(!/[–—]/.test(t), t);
    assert.ok(jeu.cartes.length >= 30, jeu.id);
  }
});

test('parcours : une question par jour posé, sans saut, puis fin', async () => {
  const { PARCOURS } = await import('../jeux.js');
  const actif = { id: 'parler', debut: '2026-12-10' };
  const jour = (k) => ({ q: { id: `p-parler-${k}`, parcours: { id: 'parler', jour: k + 1, total: 7 } } });
  assert.equal(C.questionParcours('2026-12-09', actif, PARCOURS, 0), null);
  const q1 = C.questionParcours('2026-12-10', actif, PARCOURS, 0);
  assert.deepEqual(q1.parcours, { id: 'parler', jour: 1, total: 7 });
  assert.equal(q1.id, 'p-parler-0');
  // Deux jours posés, puis trois jours sans ouverture : la troisième question vient quand même.
  const jours = [['2026-12-10', jour(0)], ['2026-12-11', jour(1)], ['2026-12-09', { q: { id: 'b1' } }], ['2026-12-01', jour(5)]];
  assert.equal(C.etapesParcours(actif, jours), 2);
  assert.equal(C.questionParcours('2026-12-15', actif, PARCOURS, 2).parcours.jour, 3);
  assert.equal(C.questionParcours('2026-12-20', actif, PARCOURS, 7), null);
  assert.equal(C.parcoursFini(actif, PARCOURS, 6), false);
  assert.equal(C.parcoursFini(actif, PARCOURS, 7), true);
  assert.equal(C.parcoursFini(null, PARCOURS, 7), false);
  assert.equal(C.etapesParcours(null, jours), 0);
});

test('contenus : parcours et sorties bien formés, sans doublon avec la banque', async () => {
  const { PARCOURS, SORTIES } = await import('../jeux.js');
  const banque = new Set(BANQUE);
  const toutes = PARCOURS.flatMap((p) => p.questions);
  assert.equal(new Set(toutes).size, toutes.length);
  for (const q of toutes) { assert.ok(!banque.has(q), q); assert.ok(!/[–—]/.test(q), q); }
  for (const p of PARCOURS) assert.equal(p.questions.length, 7);
  for (const s of SORTIES) {
    assert.ok([0, 1, 2].includes(s.budget) && ['maison', 'dehors'].includes(s.lieu) && ['court', 'soiree', 'journee'].includes(s.duree), s.texte);
  }
  assert.equal(new Set(SORTIES.map((s) => s.texte)).size, SORTIES.length);
  assert.equal(C.filtrerSorties(SORTIES, { budget: '0', lieu: 'maison' }).every((s) => s.budget === 0 && s.lieu === 'maison'), true);
  assert.ok(C.filtrerSorties(SORTIES, { budget: '1' }).some((s) => s.budget === 0));
  for (const b of ['0', '1', '2']) for (const l of ['maison', 'dehors']) {
    assert.ok(C.filtrerSorties(SORTIES, { budget: b, lieu: l }).length > 0, `${b} ${l}`);
  }
});

test('copie locale : un appel pour savoir ce qui a changé, lecture hors ligne, copie périmée sans perte', async () => {
  const memoire = new Map();
  globalThis.localStorage = { getItem: (k) => memoire.get(k) ?? null, setItem: (k, v) => memoire.set(k, String(v)), removeItem: (k) => memoire.delete(k) };
  const { ErreurDepot } = await import('../store.js');
  class CacheMemoire {
    constructor() { this.m = new Map(); }
    async lire(c) { return this.m.get(c) ?? null; }
    async ecrire(c, texte, sha) { this.m.set(c, { texte, sha }); }
    async oublier(c) { this.m.delete(c); }
  }
  // Dépôt qui compte les lectures réseau et peut simuler une coupure.
  class DepotCompte extends DepotDemo {
    constructor() { super('copie'); this.lectures = 0; this.coupe = false; }
    async lire(c) {
      if (this.coupe) throw new ErreurDepot('Pas de connexion', 0);
      this.lectures++;
      return super.lire(c);
    }
    async arbre() {
      if (this.coupe) throw new ErreurDepot('Pas de connexion', 0);
      return super.arbre();
    }
  }
  const cle = await deriverCle('code commun', versB64(aleatoire(16)));
  const a = new Espace(new DepotDemo('copie'), cle, new CacheMemoire());
  const depotB = new DepotCompte();
  const b = new Espace(depotB, cle, new CacheMemoire());

  await a.modifier('listes.json', () => ({ listes: ['films'] }), 'test');
  await a.modifier('jamais-lu.json', () => ({ x: 1 }), 'test');
  await b.synchroniser();
  assert.deepEqual((await b.lire('listes.json')).data, { listes: ['films'] });
  assert.equal(depotB.lectures, 1);
  assert.equal(await b.lire('absent.json'), null);
  assert.equal(depotB.lectures, 1, 'un fichier absent de l’arbre ne coûte aucun appel');

  // Rien n'a changé : la copie du téléphone suffit.
  await b.synchroniser();
  await b.lire('listes.json');
  assert.equal(depotB.lectures, 1);

  // L'autre téléphone écrit : seul ce fichier est relu.
  await a.modifier('listes.json', (d) => ({ listes: [...d.listes, 'restos'] }), 'test');
  await b.synchroniser();
  assert.deepEqual((await b.lire('listes.json')).data.listes, ['films', 'restos']);
  assert.equal(depotB.lectures, 2);

  // Copie périmée au moment d'écrire : GitHub refuse, on relit, rien ne se perd.
  await a.modifier('listes.json', (d) => ({ listes: [...d.listes, 'envies'] }), 'test');
  await b.modifier('listes.json', (d) => ({ listes: [...d.listes, 'voyages'] }), 'test');
  assert.deepEqual((await a.lire('listes.json')).data.listes, ['films', 'restos', 'envies', 'voyages']);

  // Sans réseau : la dernière copie connue.
  depotB.coupe = true;
  b.arbre = null;
  await assert.rejects(() => b.synchroniser());
  assert.deepEqual((await b.lire('listes.json')).data.listes, ['films', 'restos', 'envies', 'voyages']);
  assert.deepEqual((await b.lireLocal('listes.json')).data.listes, ['films', 'restos', 'envies', 'voyages']);
  await assert.rejects(() => b.lire('jamais-lu.json'), /connexion/);
  assert.equal(await b.lire('absent.json'), null, 'absent du dépôt à la dernière synchronisation');
});
