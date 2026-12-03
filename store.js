// Accès aux données. DepotGitHub parle à l'API GitHub (dépôt privé), DepotDemo imite le même
// comportement dans le navigateur pour tester sans jeton (?demo=1 et ?demo=2 dans l'adresse).
// Espace chiffre tout et règle les écritures simultanées des deux téléphones.

import { chiffrer, dechiffrer, chiffrerOctets, dechiffrerOctets, texteVersB64, b64VersTexte } from './crypto.js';

export class ErreurDepot extends Error {
  constructor(message, statut) {
    super(message);
    this.statut = statut;
  }
}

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
  constructor(cle = 'nd.demo.depot') {
    this.cle = cle;
  }

  tout() {
    try { return JSON.parse(localStorage.getItem(this.cle)) || {}; } catch { return {}; }
  }

  async verifierAcces() {}

  async lire(chemin) {
    await pause(120);
    const f = this.tout()[chemin];
    return f ? { ...f } : null;
  }

  async ecrire(chemin, texte, sha) {
    await pause(160);
    const t = this.tout();
    if ((t[chemin]?.sha || null) !== (sha || null)) throw new ErreurDepot('conflit', 409);
    const n = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    t[chemin] = { texte, sha: n };
    localStorage.setItem(this.cle, JSON.stringify(t));
    return n;
  }

  async supprimer(chemin) {
    await pause(120);
    const t = this.tout();
    delete t[chemin];
    localStorage.setItem(this.cle, JSON.stringify(t));
  }
}

export class Espace {
  constructor(depot, cle) {
    this.depot = depot;
    this.cle = cle;
  }

  async lire(chemin) {
    const f = await this.depot.lire(chemin);
    if (!f) return null;
    return { data: await dechiffrer(this.cle, JSON.parse(f.texte)), sha: f.sha };
  }

  // Photos : un fichier par photo, écrit une seule fois, donc sans risque de conflit.
  async ecrirePhoto(chemin, octets) {
    const contenu = JSON.stringify(await chiffrerOctets(this.cle, octets));
    await this.depot.ecrire(chemin, contenu, null, 'photo');
  }

  async lirePhoto(chemin) {
    const f = await this.depot.lire(chemin);
    if (!f) return null;
    return dechiffrerOctets(this.cle, JSON.parse(f.texte));
  }

  async supprimer(chemin, message) {
    const f = await this.depot.lire(chemin);
    if (f) await this.depot.supprimer(chemin, f.sha, message);
  }

  // fn reçoit une copie des données à jour (ou null) et renvoie les nouvelles, ou null s'il n'y a rien à changer.
  // Si l'autre téléphone a écrit entre-temps, GitHub refuse : on relit et on recommence.
  async modifier(chemin, fn, message) {
    for (let essai = 0; essai < 5; essai++) {
      const f = await this.lire(chemin);
      const apres = fn(f ? structuredClone(f.data) : null);
      if (apres == null) return f;
      const contenu = JSON.stringify(await chiffrer(this.cle, apres));
      try {
        const sha = await this.depot.ecrire(chemin, contenu, f?.sha, message);
        return { data: apres, sha };
      } catch (e) {
        if (e.statut !== 409) throw e;
        await pause(300 + Math.random() * 900);
      }
    }
    throw new ErreurDepot('Vos deux téléphones écrivent en même temps. Réessaie dans un instant.', 409);
  }
}
