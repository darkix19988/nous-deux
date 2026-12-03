// Chiffrement des données : sans le code secret partagé, le dépôt ne contient que du charabia.
// AES-GCM 256 bits, clé dérivée du code secret par PBKDF2 (SHA-256).

const te = new TextEncoder();
const td = new TextDecoder();
const ITERATIONS = 310000;

export function versB64(octets) {
  let s = '';
  for (let i = 0; i < octets.length; i += 0x8000) {
    s += String.fromCharCode.apply(null, octets.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

export function depuisB64(b64) {
  const s = atob(String(b64).replace(/\s/g, ''));
  const o = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) o[i] = s.charCodeAt(i);
  return o;
}

export const texteVersB64 = (t) => versB64(te.encode(t));
export const b64VersTexte = (b) => td.decode(depuisB64(b));
export const aleatoire = (n) => crypto.getRandomValues(new Uint8Array(n));
export const normaliserCode = (code) => String(code).normalize('NFC').trim();

export async function deriverCle(code, selB64) {
  const base = await crypto.subtle.importKey('raw', te.encode(normaliserCode(code)), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: depuisB64(selB64), iterations: ITERATIONS },
    base,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt'],
  );
}

export async function exporterCle(cle) {
  return versB64(new Uint8Array(await crypto.subtle.exportKey('raw', cle)));
}

export async function importerCle(b64) {
  return crypto.subtle.importKey('raw', depuisB64(b64), 'AES-GCM', true, ['encrypt', 'decrypt']);
}

export async function chiffrer(cle, valeur) {
  const iv = aleatoire(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, cle, te.encode(JSON.stringify(valeur)));
  return { iv: versB64(iv), ct: versB64(new Uint8Array(ct)) };
}

export async function dechiffrer(cle, { iv, ct }) {
  const clair = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: depuisB64(iv) }, cle, depuisB64(ct));
  return JSON.parse(td.decode(clair));
}

// Octets bruts (photos) : même chiffrement, sans passer par JSON.
export async function chiffrerOctets(cle, octets) {
  const iv = aleatoire(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, cle, octets);
  return { iv: versB64(iv), ct: versB64(new Uint8Array(ct)) };
}

export async function dechiffrerOctets(cle, { iv, ct }) {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: depuisB64(iv) }, cle, depuisB64(ct)));
}

// Invitation : le dépôt et le jeton, chiffrés avec la clé de l'espace.
// Le texte peut passer par message : sans le code secret (dit de vive voix), il ne sert à rien.
const PREFIXE = 'ND1.';

export async function creerInvitation(cle, sel, repo, jeton) {
  const e = await chiffrer(cle, { repo, jeton });
  return PREFIXE + texteVersB64(JSON.stringify({ s: sel, ...e }));
}

export async function lireInvitation(invitation, code) {
  let brut;
  try {
    brut = JSON.parse(b64VersTexte(String(invitation).trim().replace(/^ND1\./, '')));
  } catch {
    throw new Error('Cette invitation est incomplète. Recopie-la en entier.');
  }
  const cle = await deriverCle(code, brut.s);
  try {
    const { repo, jeton } = await dechiffrer(cle, { iv: brut.iv, ct: brut.ct });
    return { repo, jeton, cle, sel: brut.s };
  } catch {
    throw new Error('Ce code secret ne correspond pas à cette invitation.');
  }
}
