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
