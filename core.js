// Logique pure (sans DOM ni réseau) : dates, choix de la question du jour, séries. Testée dans tests/.

const deux = (n) => String(n).padStart(2, '0');

export function dateLocale(d = new Date()) {
  return `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}`;
}

export const moisDe = (date) => date.slice(0, 7);

export function moisPrecedent(mois) {
  let [a, m] = mois.split('-').map(Number);
  m -= 1;
  if (m === 0) { m = 12; a -= 1; }
  return `${a}-${deux(m)}`;
}

export function numeroJour(date) {
  const [a, m, j] = date.split('-').map(Number);
  return Math.round(Date.UTC(a, m - 1, j) / 864e5);
}

export function jourPrecedent(date) {
  const d = new Date(numeroJour(date) * 864e5 - 864e5);
  return `${d.getUTCFullYear()}-${deux(d.getUTCMonth() + 1)}-${deux(d.getUTCDate())}`;
}

// Ordre de passage des questions de la banque : un mélange fixe, identique sur les deux téléphones.
function mulberry32(graine) {
  return () => {
    graine |= 0; graine = (graine + 0x6d2b79f5) | 0;
    let t = Math.imul(graine ^ (graine >>> 15), 1 | graine);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ordres = new Map();
export function ordreBanque(n, graine = 2412) {
  const cle = `${n}:${graine}`;
  if (!ordres.has(cle)) {
    const hasard = mulberry32(graine);
    const p = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) {
      const k = Math.floor(hasard() * (i + 1));
      [p[i], p[k]] = [p[k], p[i]];
    }
    ordres.set(cle, p);
  }
  return ordres.get(cle);
}

export function questionBanque(date, banque) {
  const n = banque.length;
  const idx = ordreBanque(n)[((numeroJour(date) % n) + n) % n];
  return { id: `b${idx}`, texte: banque[idx] };
}

// Une question ajoutée par l'un de vous passe avant la banque, la plus ancienne d'abord.
export function choisirQuestion(date, banque, ajouts = [], dejaPrises = new Set()) {
  const libre = ajouts
    .filter((a) => !a.pour && !dejaPrises.has(a.id))
    .sort((a, b) => a.le.localeCompare(b.le))[0];
  if (libre) return { id: libre.id, texte: libre.texte, par: libre.par };
  return questionBanque(date, banque);
}

export function etatJour(jour, moi, autre) {
  const r = jour?.r || {};
  const jaiRepondu = Boolean(moi && r[moi]);
  const autreARepondu = Boolean(autre && r[autre]);
  return { jaiRepondu, autreARepondu, voirAutre: jaiRepondu && autreARepondu, complet: jaiRepondu && autreARepondu };
}

// Série : jours d'affilée où vous avez répondu tous les deux. Aujourd'hui compte s'il est complet,
// sinon la série part d'hier (elle n'est pas perdue tant que la journée n'est pas finie).
export function serie(trouverJour, ids, aujourdhui) {
  if (ids.length < 2) return 0;
  const complet = (d) => ids.every((id) => trouverJour(d)?.r?.[id]);
  let d = complet(aujourdhui) ? aujourdhui : jourPrecedent(aujourdhui);
  let n = 0;
  while (complet(d)) { n += 1; d = jourPrecedent(d); }
  return n;
}

const fmtJour = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const fmtJourAn = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export function formatDate(date, aujourdhui = dateLocale()) {
  const d = new Date(numeroJour(date) * 864e5);
  const memeAnnee = date.slice(0, 4) === aujourdhui.slice(0, 4);
  return (memeAnnee ? fmtJour : fmtJourAn).format(d);
}

export function nomDuJour(date, aujourdhui = dateLocale()) {
  if (date === aujourdhui) return 'Aujourd’hui';
  if (date === jourPrecedent(aujourdhui)) return 'Hier';
  const f = formatDate(date, aujourdhui);
  return f.charAt(0).toUpperCase() + f.slice(1);
}

export function ajouterJours(date, n) {
  const d = new Date((numeroJour(date) + n) * 864e5);
  return `${d.getUTCFullYear()}-${deux(d.getUTCMonth() + 1)}-${deux(d.getUTCDate())}`;
}

export const joursEntre = (a, b) => numeroJour(b) - numeroJour(a);

// 0 = dimanche, 1 = lundi… 6 = samedi (le 1er janvier 1970 était un jeudi).
export const jourSemaine = (date) => (((numeroJour(date) + 4) % 7) + 7) % 7;

const bissextile = (a) => (a % 4 === 0 && a % 100 !== 0) || a % 400 === 0;

// Prochaine fois qu'une date importante tombe, à partir d'aujourd'hui inclus.
// Une date annuelle (anniversaire) revient chaque année ; le 29 février passe au 28 les autres années.
export function prochaineOccurrence(dateRef, annuel, aujourdhui) {
  if (dateRef >= aujourdhui) return { date: dateRef, ans: 0 };
  if (!annuel) return null;
  const [a, m, j] = dateRef.split('-').map(Number);
  const an = Number(aujourdhui.slice(0, 4));
  for (const y of [an, an + 1]) {
    const jj = m === 2 && j === 29 && !bissextile(y) ? 28 : j;
    const d = `${y}-${deux(m)}-${deux(jj)}`;
    if (d >= aujourdhui) return { date: d, ans: y - a };
  }
  return null;
}

export function datesAVenir(dates, aujourdhui) {
  return dates
    .map((d) => {
      const o = prochaineOccurrence(d.date, d.annuel, aujourdhui);
      return o ? { ...d, prochaine: o.date, ans: o.ans, dans: joursEntre(aujourdhui, o.date) } : null;
    })
    .filter(Boolean)
    .sort((x, y) => x.dans - y.dans || x.titre.localeCompare(y.titre));
}

export function libelleDans(n) {
  if (n === 0) return 'aujourd’hui';
  if (n === 1) return 'demain';
  return `dans ${n} jours`;
}

// Point de la semaine : ouvert le dimanche, et rattrapable le lundi et le mardi.
// Sa clé est la date du dimanche.
export function fenetrePoint(date) {
  const js = jourSemaine(date);
  return js <= 2 ? ajouterJours(date, -js) : null;
}

// Devine sa réponse : chacun peut parier sur la réponse de l'autre, que l'autre juge ensuite.
// Résultat par personne qui a deviné : bien vus, presque, ratés, et total jugé.
export function scorePronostics(jours, ids) {
  const score = Object.fromEntries(ids.map((id) => [id, { oui: 0, presque: 0, non: 0, total: 0 }]));
  for (const j of jours) {
    for (const [id, d] of Object.entries(j?.devine || {})) {
      if (!score[id] || !d.verdict || !(d.verdict in score[id])) continue;
      score[id][d.verdict] += 1;
      score[id].total += 1;
    }
  }
  return score;
}

// Lettre pour plus tard : scellée jusqu'à sa date, pour tout le monde, y compris la personne qui l'a écrite.
export function etatLettre(lettre, moi, aujourdhui) {
  const ouverte = lettre.ouverture <= aujourdhui;
  const pourMoi = lettre.pour === 'nous' || lettre.par !== moi;
  return {
    ouverte,
    pourMoi,
    dans: ouverte ? 0 : joursEntre(aujourdhui, lettre.ouverture),
    aLire: ouverte && pourMoi && !lettre.lue?.[moi],
  };
}

const fmtLong = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
export const formatDateLongue = (date) => fmtLong.format(new Date(numeroJour(date) * 864e5));

// Ajoute des mois en restant dans le mois visé (31 janvier + 1 mois = 28 ou 29 février).
export function ajouterMois(date, n) {
  const [a, m, j] = date.split('-').map(Number);
  const cible = new Date(Date.UTC(a, m - 1 + n, 1));
  const dernier = new Date(Date.UTC(cible.getUTCFullYear(), cible.getUTCMonth() + 1, 0)).getUTCDate();
  return `${cible.getUTCFullYear()}-${deux(cible.getUTCMonth() + 1)}-${deux(Math.min(j, dernier))}`;
}

// Mois de debut à fin inclus, du plus récent au plus ancien.
export function moisEntre(debut, fin) {
  const r = [];
  for (let m = fin; m >= debut; m = moisPrecedent(m)) r.push(m);
  return r;
}

// Mots trop courants pour dire quelque chose de vous.
const MOTS_VIDES = new Set(`
avec pour dans mais plus tout tous toute toutes comme fait faire fais être avoir cette ceci cela celle celui ceux
elle elles nous vous leur leurs notre votre sont était étais étaient suis sera serait serais aussi alors donc très
trop bien encore même mêmes quand quoi quel quelle quels quelles parce depuis après avant sans sous chez entre vers
moins beaucoup rien jamais toujours souvent chose choses juste vraiment avais avait aurait aurais pourrait pourrais
peut peux veux veut voudrais faut dire tellement quelque quelques autre autres voilà dont puis déjà ensemble font
avons avez ont aime aimes aiment aimer cest quil quon jai tout tous fois dans etre
`.split(/\s+/).filter(Boolean));

export function motsFrequents(textes, n = 10) {
  const compte = new Map();
  for (const t of textes) {
    for (const brut of String(t).toLowerCase().match(/\p{L}+/gu) || []) {
      if (brut.length < 4 || MOTS_VIDES.has(brut)) continue;
      compte.set(brut, (compte.get(brut) || 0) + 1);
    }
  }
  return [...compte.entries()].filter(([, c]) => c > 1).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n);
}

// Bilan d'une période : jours = [[date, jour], …], bornes incluses au format AAAA-MM-JJ.
export function bilan({ jours, ids, pensees = [], points = {}, depuis = '0000-00-00', jusqua = '9999-12-31' }) {
  const dans = (d) => d >= depuis && d <= jusqua;
  const js = jours.filter(([d, j]) => dans(d) && j?.q).sort((a, b) => a[0].localeCompare(b[0]));
  const parId = (v) => Object.fromEntries(ids.map((id) => [id, typeof v === 'function' ? v() : v]));
  const b = {
    questions: js.length, ensemble: 0, serieMax: 0, messages: 0,
    reponses: parId(0), reactions: {}, pensees: parId(0), notes: parId(() => []), mots: [],
  };
  const textes = [];
  let serie = 0;
  let precedent = null;
  for (const [d, j] of js) {
    const r = j.r || {};
    for (const id of ids) if (r[id]) { b.reponses[id] += 1; textes.push(r[id].texte); }
    if (ids.length && ids.every((id) => r[id])) {
      b.ensemble += 1;
      serie = precedent && ajouterJours(precedent, 1) === d ? serie + 1 : 1;
      precedent = d;
      b.serieMax = Math.max(b.serieMax, serie);
    }
    b.messages += (j.com || []).length;
    for (const t of Object.values(j.reac || {})) b.reactions[t] = (b.reactions[t] || 0) + 1;
  }
  for (const p of pensees) if (b.pensees[p.de] !== undefined && dans(p.le.slice(0, 10))) b.pensees[p.de] += 1;
  for (const [cle, pt] of Object.entries(points)) {
    if (!dans(cle)) continue;
    for (const id of ids) if (pt[id]) b.notes[id].push(pt[id].note);
  }
  b.moyennes = Object.fromEntries(ids.map((id) => {
    const n = b.notes[id];
    return [id, n.length ? Math.round((n.reduce((s, x) => s + x, 0) / n.length) * 10) / 10 : null];
  }));
  b.pronostics = scorePronostics(js.map(([, j]) => j), ids);
  b.mots = motsFrequents(textes);
  return b;
}

// Parcours à deux : la question du jour vient du parcours tant qu'il est en cours.
// Le parcours avance d'une question par jour où une question est posée : un jour sans ouverture de l'app ne saute rien.
export function etapesParcours(actif, jours) {
  if (!actif) return 0;
  return jours.filter(([date, j]) => date >= actif.debut && j?.q?.parcours?.id === actif.id).length;
}

export function questionParcours(date, actif, definitions, faites = 0) {
  if (!actif || date < actif.debut) return null;
  const def = definitions.find((p) => p.id === actif.id);
  if (!def || faites >= def.questions.length) return null;
  return { id: `p-${def.id}-${faites}`, texte: def.questions[faites], parcours: { id: def.id, jour: faites + 1, total: def.questions.length } };
}

export function parcoursFini(actif, definitions, faites) {
  const def = actif && definitions.find((p) => p.id === actif.id);
  return Boolean(def) && faites >= def.questions.length;
}

export function filtrerSorties(sorties, { budget = 'tous', lieu = 'tous', duree = 'tous' } = {}) {
  return sorties.filter((s) => (budget === 'tous' || s.budget <= Number(budget))
    && (lieu === 'tous' || s.lieu === lieu)
    && (duree === 'tous' || s.duree === duree));
}
