// Accès aux données. DepotGitHub parle à l'API GitHub (dépôt privé), DepotDemo imite le même
// comportement dans le navigateur pour tester sans jeton (?demo=1 et ?demo=2 dans l'adresse).
// Espace chiffre tout, garde une copie sur le téléphone et règle les écritures simultanées des deux téléphones.

import { chiffrer, dechiffrer, chiffrerOctets, dechiffrerOctets, texteVersB64, b64VersTexte } from './crypto.js';

export class ErreurDepot extends Error {
  constructor(message, statut) {
    super(message);
    this.statut = statut;
  }
}

const ARBRE = '.arbre'; // nom réservé dans la copie du téléphone
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const API = 'https://api.github.com';

export class DepotGitHub {
  constructor(repo, jeton) {
    this.repo = repo;
    this.jeton = jeton;
  }

  async appel(chemin, options = {}) {
    try {
      return await fetch(`${API}${chemin}`, {
        ...options,
        cache: 'no-store',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${this.jeton}`,
          'X-GitHub-Api-Version': '2022-11-28',
          ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        },
      });
    } catch {
      throw new ErreurDepot('Pas de connexion, ou GitHub ne répond pas. Réessaie dans un instant.', 0);
    }
  }

  async verifierAcces() {
    const rep = await this.appel(`/repos/${this.repo}`);
    if (rep.status === 401) throw new ErreurDepot('GitHub refuse ce jeton : il est faux ou expiré.', 401);
    if (rep.status === 404 || rep.status === 403) {
      throw new ErreurDepot('Dépôt introuvable avec ce jeton. Vérifie le nom (pseudo/nom-du-depot) et que le jeton a bien accès à ce dépôt.', 404);
    }
    await this.controler(rep);
  }

  // Un seul appel pour connaître l'empreinte (sha) de chaque fichier du dépôt.
  // null si GitHub ne renvoie pas tout : on relit alors fichier par fichier.
  async arbre() {
    const rep = await this.appel(`/repos/${this.repo}/git/trees/HEAD?recursive=1`);
    if (rep.status === 409) return {}; // dépôt encore vide
    await this.controler(rep);
    const j = await rep.json();
    if (j.truncated || !Array.isArray(j.tree)) return null;
    const arbre = {};
    for (const e of j.tree) if (e.type === 'blob') arbre[e.path] = e.sha;
    return arbre;
  }

  async lire(chemin) {
    const rep = await this.appel(`/repos/${this.repo}/contents/${chemin}`);
    if (rep.status === 404) return null;
    await this.controler(rep);
    const j = await rep.json();
    return { texte: b64VersTexte(j.content), sha: j.sha };
  }

  async ecrire(chemin, texte, sha, message) {
    const rep = await this.appel(`/repos/${this.repo}/contents/${chemin}`, {
      method: 'PUT',
      body: JSON.stringify({ message, content: texteVersB64(texte), ...(sha ? { sha } : {}) }),
    });
    if (rep.status === 409 || rep.status === 422) throw new ErreurDepot('conflit', 409);
    await this.controler(rep);
    const j = await rep.json();
    return j.content.sha;
  }

  async supprimer(chemin, sha, message) {
    const rep = await this.appel(`/repos/${this.repo}/contents/${chemin}`, {
      method: 'DELETE',
      body: JSON.stringify({ message, sha }),
    });
    if (rep.status === 404) return;
    if (rep.status === 409 || rep.status === 422) throw new ErreurDepot('conflit', 409);
    await this.controler(rep);
  }

  async controler(rep) {
    if (rep.ok) return;
    if (rep.status === 401) {
      throw new ErreurDepot('GitHub refuse le jeton, il a peut-être expiré. Reconnecte ce téléphone depuis les réglages.', 401);
    }
    if (rep.status === 403 || rep.status === 429) {
      if (rep.headers.get('x-ratelimit-remaining') === '0' || rep.status === 429) {
        throw new ErreurDepot('Trop de requêtes vers GitHub. Réessaie dans quelques minutes.', rep.status);
      }
      throw new ErreurDepot('Le jeton n’a pas le droit d’écrire dans le dépôt. Il lui faut la permission Contents en lecture et écriture.', 403);
    }
    throw new ErreurDepot(`GitHub répond une erreur ${rep.status}. Réessaie plus tard.`, rep.status);
  }
}

export class DepotDemo {
  // coupe : simule un téléphone sans réseau (démo seulement, &horsligne=1 dans l'adresse).
  constructor(cle = 'nd.demo.depot', coupe = false) {
    this.cle = cle;
    this.coupe = coupe;
  }

  reseau() {
    if (this.coupe) throw new ErreurDepot('Pas de connexion, ou GitHub ne répond pas. Réessaie dans un instant.', 0);
  }

  tout() {
    try { return JSON.parse(localStorage.getItem(this.cle)) || {}; } catch { return {}; }
  }

  async verifierAcces() {}

  async arbre() {
    await pause(80);
    this.reseau();
    return Object.fromEntries(Object.entries(this.tout()).map(([chemin, f]) => [chemin, f.sha]));
  }

  async lire(chemin) {
    await pause(120);
    this.reseau();
    const f = this.tout()[chemin];
    return f ? { ...f } : null;
  }

  async ecrire(chemin, texte, sha) {
    await pause(160);
    this.reseau();
    const t = this.tout();
    if ((t[chemin]?.sha || null) !== (sha || null)) throw new ErreurDepot('conflit', 409);
    const n = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    t[chemin] = { texte, sha: n };
    localStorage.setItem(this.cle, JSON.stringify(t));
    return n;
  }

  async supprimer(chemin) {
    await pause(120);
    this.reseau();
    const t = this.tout();
    delete t[chemin];
    localStorage.setItem(this.cle, JSON.stringify(t));
  }
}

export class Espace {
  constructor(depot, cle, cache = null) {
    this.depot = depot;
    this.cle = cle;
    this.cache = cache;
    this.arbre = null; // chemin -> sha, connu après synchroniser()
    this.arbreConnu = null; // le dernier arbre gardé sur le téléphone, utile sans réseau
  }

  // Un appel à GitHub : on sait ensuite quels fichiers ont changé depuis la dernière ouverture.
  // L'arbre est gardé sur le téléphone : sans réseau, un fichier absent du dépôt n'est pas une erreur.
  async synchroniser() {
    try {
      this.arbre = await this.depot.arbre();
      if (this.arbre && this.cache) await this.cache.ecrire(ARBRE, JSON.stringify(this.arbre), null);
    } catch (e) {
      if (e.statut === 0 && this.cache) {
        const a = await this.cache.lire(ARBRE);
        this.arbreConnu = a ? JSON.parse(a.texte) : null;
      }
      throw e;
    }
  }

  // Le fichier brut (chiffré). La copie du téléphone sert si elle est à jour, ou s'il n'y a pas de réseau.
  async brut(chemin, reseau = false) {
    if (!reseau && this.arbre) {
      const sha = this.arbre[chemin];
      if (!sha) return null;
      const local = this.cache ? await this.cache.lire(chemin) : null;
      if (local?.sha === sha) return local;
    }
    try {
      const f = await this.depot.lire(chemin);
      if (this.cache) {
        if (f) await this.cache.ecrire(chemin, f.texte, f.sha);
        else await this.cache.oublier(chemin);
      }
      if (this.arbre) {
        if (f) this.arbre[chemin] = f.sha;
        else delete this.arbre[chemin];
      }
      return f;
    } catch (e) {
      if (e.statut === 0 && this.cache) {
        const local = await this.cache.lire(chemin);
        if (local) return local;
        if (this.arbreConnu && !this.arbreConnu[chemin]) return null; // absent du dépôt à la dernière synchronisation
      }
      throw e;
    }
  }

  async retenir(chemin, texte, sha) {
    if (this.cache) await this.cache.ecrire(chemin, texte, sha);
    if (this.arbre) this.arbre[chemin] = sha;
  }

  async lire(chemin) {
    const f = await this.brut(chemin);
    if (!f) return null;
    return { data: await dechiffrer(this.cle, JSON.parse(f.texte)), sha: f.sha };
  }

  // Seulement la copie du téléphone, sans réseau : pour afficher l'app tout de suite.
  async lireLocal(chemin) {
    const f = this.cache ? await this.cache.lire(chemin) : null;
    if (!f) return null;
    try {
      return { data: await dechiffrer(this.cle, JSON.parse(f.texte)), sha: f.sha };
    } catch {
      return null;
    }
  }

  // Photos : un fichier par photo, écrit une seule fois, donc sans risque de conflit.
  async ecrirePhoto(chemin, octets) {
    const contenu = JSON.stringify(await chiffrerOctets(this.cle, octets));
    const sha = await this.depot.ecrire(chemin, contenu, null, 'photo');
    await this.retenir(chemin, contenu, sha);
  }

  async lirePhoto(chemin) {
    const f = await this.brut(chemin);
    if (!f) return null;
    return dechiffrerOctets(this.cle, JSON.parse(f.texte));
  }

  async supprimer(chemin, message) {
    const f = await this.depot.lire(chemin);
    if (f) await this.depot.supprimer(chemin, f.sha, message);
    if (this.cache) await this.cache.oublier(chemin);
    if (this.arbre) delete this.arbre[chemin];
  }

  // fn reçoit une copie des données à jour (ou null) et renvoie les nouvelles, ou null s'il n'y a rien à changer.
  // Premier essai avec la copie du téléphone si elle est à jour. Si l'autre téléphone a écrit entre-temps,
  // GitHub refuse : on relit sur le réseau et on recommence.
  async modifier(chemin, fn, message) {
    for (let essai = 0; essai < 5; essai++) {
      const f = await this.brut(chemin, essai > 0);
      const avant = f ? await dechiffrer(this.cle, JSON.parse(f.texte)) : null;
      const apres = fn(avant ? structuredClone(avant) : null);
      if (apres == null) return f ? { data: avant, sha: f.sha } : null;
      const contenu = JSON.stringify(await chiffrer(this.cle, apres));
      try {
        const sha = await this.depot.ecrire(chemin, contenu, f?.sha, message);
        await this.retenir(chemin, contenu, sha);
        return { data: apres, sha };
      } catch (e) {
        if (e.statut !== 409) throw e;
        await pause(300 + Math.random() * 900);
      }
    }
    throw new ErreurDepot('Vos deux téléphones écrivent en même temps. Réessaie dans un instant.', 409);
  }
}
