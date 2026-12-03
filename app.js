// Nous deux : événements, navigation et démarrage. Le reste est dans etat.js, donnees.js et vues.js.

import * as C from './core.js';
import { JEUX, LISTES_DEPART, PARCOURS, SORTIES } from './jeux.js';
import { creerInvitation } from './crypto.js';
import {
  DEMO, CLE_CONFIG, racine, lireRoute, adresse, etatInitial, S, lireLocal, ecrireLocal, sauverConfig, cleBrouillon, CLE_BIENVENUE, esc, idHasard, moi, autre, signaler,
} from './etat.js';
import {
  modifierDonnees, synchro, demarrer, assurerQuestion, rafraichir, repondre, reagir, commenter, supprimerCommentaire, penserA, deviner, juger, enregistrerMoment, supprimerMoment, lireLettre, commencerParcours, chargerTout, listesAffichees, trouverItem, marquerPenseesVues, chargerMoisAncien, creerEspace, rejoindreEspace,
} from './donnees.js';
import { attendrePhotos, afficher } from './vues.js';

async function travail(fn) {
  if (S.occupe) return;
  S.occupe = true;
  afficher();
  try {
    if (synchro) await synchro.catch(() => {}); // on écrit sur des données à jour
    await fn();
  } catch (e) {
    console.error(e);
    signaler(e.message || 'Une erreur est survenue.', true);
  } finally {
    S.occupe = false;
    afficher();
  }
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
    case 'reconnecter': demarrer(); break;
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
      travail(() => modifierDonnees('listes', (x) => {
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
      travail(() => modifierDonnees('listes', (x) => {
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
      travail(() => modifierDonnees('listes', (x) => { x.listes = x.listes.filter((y) => y.id !== l.id); return x; }, 'liste supprimée'));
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
      travail(() => modifierDonnees('lettres', (x) => {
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
        await modifierDonnees('dates', (y) => {
          y.dates = y.dates.filter((z) => z.id !== id);
          return y;
        }, 'date retirée');
      });
      break;
    }
    case 'suppr-q': {
      const id = d.id;
      travail(() => modifierDonnees('ajouts', (x) => {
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
      await S.espace?.cache?.vider(); // plus rien de l'espace ne reste sur ce téléphone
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
      travail(() => modifierDonnees('parcours', (x) => {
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
        await modifierDonnees('listes', (x) => {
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
      travail(() => modifierDonnees('cadeaux', (x) => {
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
      travail(() => modifierDonnees('cadeaux', (x) => {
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
      await modifierDonnees('personnes', (d) => {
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
      await modifierDonnees('ajouts', (d) => {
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
    travail(() => modifierDonnees('cadeaux', (d) => {
      d.idees.unshift({ id: idHasard(), par: S.config.moi, texte, le: new Date().toISOString(), offert: false });
      return d;
    }, 'idée', true));
  } else if (type === 'item') {
    const texte = v.texte.trim();
    if (!texte) return;
    const liste = f.dataset.liste;
    travail(() => modifierDonnees('listes', (d) => {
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
    travail(() => modifierDonnees('listes', (d) => { d.listes.push({ id, nom, items: [] }); return d; }, 'nouvelle liste', true));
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
      await modifierDonnees('lettres', (x) => {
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
      await modifierDonnees('dates', (x) => {
        if (id) {
          const o = x.dates.find((y) => y.id === id);
          if (!o) throw new Error('Cette date n’existe plus.');
          Object.assign(o, { titre, date: v.date, annuel: Boolean(v.annuel) });
        } else {
          x.dates.push({ id: idHasard(), titre, date: v.date, annuel: Boolean(v.annuel), par: S.config.moi });
        }
        return x;
      }, id ? 'date modifiée' : 'date ajoutée');
      S.formulaire = null;
      signaler(id ? 'Date modifiée' : 'Date ajoutée');
    });
  } else if (type === 'point') {
    const cle = f.dataset.cle;
    const note = Number(v.note);
    if (!(note >= 1 && note <= 10)) { signaler('Choisis une note de 1 à 10.', true); return; }
    travail(async () => {
      await modifierDonnees('points', (x) => {
        x.points[cle] ||= {};
        x.points[cle][S.config.moi] = { note, merci: (v.merci || '').trim(), besoin: (v.besoin || '').trim(), le: new Date().toISOString() };
        return x;
      }, 'point de la semaine');
      signaler('Point envoyé');
    });
  } else if (type === 'renommer') {
    const nom = v.nom.trim();
    if (!nom) return;
    travail(async () => {
      await modifierDonnees('personnes', (d) => {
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
  demarrer().then(() => {
    if (S.espace && S.route.vue === 'histoire' && ['bilan', 'livre'].includes(S.route.sous)) travail(chargerTout);
  });
} else afficher();
