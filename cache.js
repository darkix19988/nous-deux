// Copie des fichiers du dépôt sur le téléphone, toujours chiffrés comme sur GitHub.
// L'app s'ouvre ainsi tout de suite, se lit sans réseau et ne télécharge que ce qui a changé.
// IndexedDB, un enregistrement par fichier : { cle: '<espace>|<chemin>', texte, sha }.
// Si IndexedDB est indisponible (navigation privée), tout passe par le réseau comme avant.

const BASE = 'nous-deux';
const MAGASIN = 'fichiers';
let base = null;

function ouvrir() {
  if (!base) {
    base = new Promise((ok) => {
      try {
        const req = indexedDB.open(BASE, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(MAGASIN, { keyPath: 'cle' });
        req.onsuccess = () => ok(req.result);
        req.onerror = () => ok(null);
      } catch {
        ok(null);
      }
    });
  }
  return base;
}

export class Cache {
  constructor(espace) {
    this.espace = espace;
  }

  cle(chemin) {
    return `${this.espace}|${chemin}`;
  }

  async operation(mode, fn) {
    const db = await ouvrir();
    if (!db) return null;
    return new Promise((ok) => {
      try {
        const tx = db.transaction(MAGASIN, mode);
        const req = fn(tx.objectStore(MAGASIN));
        tx.oncomplete = () => ok(req.result ?? null);
        tx.onerror = () => ok(null);
        tx.onabort = () => ok(null);
      } catch {
        ok(null);
      }
    });
  }

  lire(chemin) {
    return this.operation('readonly', (m) => m.get(this.cle(chemin)));
  }

  ecrire(chemin, texte, sha) {
    return this.operation('readwrite', (m) => m.put({ cle: this.cle(chemin), texte, sha }));
  }

  oublier(chemin) {
    return this.operation('readwrite', (m) => m.delete(this.cle(chemin)));
  }

  // À la déconnexion : plus rien de cet espace ne reste sur le téléphone.
  vider() {
    return this.operation('readwrite', (m) => m.delete(IDBKeyRange.bound(`${this.espace}|`, `${this.espace}|￿`)));
  }
}
