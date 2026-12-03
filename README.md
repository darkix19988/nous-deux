# Nous deux

Une question par jour pour un couple, en web app à poser sur l'écran d'accueil. Chacun répond de son côté, et la réponse de l'autre se dévoile une fois qu'on a soi-même répondu.

Quatre onglets : **Aujourd'hui** (la question du jour et ce qui vous attend), **Questions** (journal, parcours, questions glissées), **Histoire** (moments, dates, lettres, bilan, livre) et **À deux** (jeux, idées de sortie, listes, idées cadeaux). Les réglages s'ouvrent par la roue en haut. Chaque écran a son adresse (`#/nous/liste/films`) : le bouton retour du téléphone fonctionne, et un point sur un onglet signale ce qui attend.

- **Questions** : 272 questions intégrées (souvenirs, projets, quotidien, pour rire), formulées sans accord masculin ou féminin. Une question ajoutée par l'un de vous passe avant, et reste une surprise pour l'autre jusqu'au jour J.
- **Journal** (onglet Questions) : les jours passés, par mois, avec la série de jours où vous avez répondu tous les deux et un filtre « À toi de répondre ». On peut répondre à une question manquée.
- **Réactions et discussion** : une fois les deux réponses visibles, on réagit à celle de l'autre (J'adore, Trop drôle, Ça me touche, Bien vu, chacune avec son nom) et on en discute en dessous.
- **Je pense à toi** : le cœur en haut de l'écran envoie un signe. L'autre voit un point sur son cœur et une ligne sur l'écran du jour, et peut renvoyer d'un geste.
- **Nos dates** (onglet Histoire, modifiables) : anniversaires de couple, retrouvailles, vacances. La plus proche s'affiche en compte à rebours sur l'écran du jour, avec le nombre d'années pour les dates annuelles.
- **Point de la semaine** : le dimanche (rattrapable lundi et mardi), chacun note la semaine à deux sur 10, avec un merci et un besoin facultatifs. Les points restent ensuite dans le journal.
- **Devine sa réponse** : avant de voir la réponse de l'autre, on peut parier dessus. Le pronostic est dévoilé avec les réponses, l'autre juge (Dans le mille, Presque, Raté), et le journal tient le score.
- **Notre histoire** (onglet Histoire) : la frise de vos moments (rencontre, voyages…), classés par année, avec une photo par moment. Un moment se modifie (texte, date, photo) ou se retire depuis « Modifier ». Les photos sont réduites (1280 px, moins de 450 Ko) puis chiffrées sur le téléphone.
- **Lettres pour plus tard** : une lettre pour l'autre ou pour vous deux, scellée jusqu'à la date choisie (dans 6 mois, 1 an, 5 ans ou une date précise), même pour la personne qui l'a écrite. Le jour venu, elle s'annonce sur l'écran du jour.
- **Parcours à deux** (onglet Questions) : Mieux se parler, Nos projets, Retour aux sources, L'argent à deux. Sept questions : chaque jour où une question est posée, elle vient du parcours, pour vous deux. Un jour sans ouvrir l'app ne fait rien sauter. Un jour déjà entamé garde sa question, le parcours commence alors le lendemain. Les questions ajoutées attendent la fin du parcours.
- **Pour ce soir** (onglet À deux) : Qui de nous deux ?, Tu préfères et Raconte-moi, des cartes mélangées à tirer en face à face sur un seul téléphone (rien n'est enregistré), et une **idée de sortie** tirée parmi 47 selon le budget, le lieu et la durée, à ajouter d'un geste à « Sorties et voyages ».
- **Nos listes** : films et séries, restos, sorties et voyages, envies, plus les listes que vous créez. On coche, on retire, et « Tirer au sort » choisit pour vous.
- **Mes idées cadeaux** : une liste que l'app ne montre qu'à la personne qui l'écrit. Elle est chiffrée avec la même clé que le reste : cachée dans l'app, pas inaccessible à quelqu'un qui déchiffrerait le dépôt lui-même.
- **Notre bilan** (onglet Histoire) : sur l'année ou depuis le début, les jours à deux, le record de série, les messages, réactions, pensées, notes moyennes des semaines, pronostics et vos mots les plus fréquents.
- **Notre livre** : votre histoire, vos questions à deux et vos lettres ouvertes, mises en page pour l'impression ou l'enregistrement en PDF.
- **Données** : dans un dépôt GitHub **privé** séparé, chiffrées dans le téléphone (AES-GCM 256, clé tirée d'un code secret par PBKDF2). GitHub ne voit que du charabia. Ce dépôt public ne contient que le code de l'app.
- **Ouverture instantanée et hors ligne** : le téléphone garde une copie des fichiers, toujours chiffrée comme sur GitHub. L'app s'affiche tout de suite avec cette copie, puis un seul appel à GitHub dit ce qui a changé, et seuls ces fichiers sont téléchargés. Sans réseau, on lit tout ce qui a déjà été vu, une bannière le signale, et les envois échouent proprement (le brouillon reste). La copie est effacée à la déconnexion.
- Sans dépendance ni étape de build. Thème clair ou sombre selon le téléphone.

## Mise en place

1. Créer un dépôt GitHub privé vide pour les réponses (ex. `nous-deux-data`).
2. Créer un jeton *fine-grained* : Settings, Developer settings, Personal access tokens, Fine-grained tokens. Accès au seul dépôt des réponses, permission **Contents : Read and write**, expiration la plus longue proposée.
3. Sur le premier téléphone : ouvrir l'app, l'ajouter à l'écran d'accueil (iPhone : Safari, Partager, « Sur l'écran d'accueil »), l'ouvrir depuis l'écran d'accueil, puis « Créer notre espace » avec le dépôt, le jeton et un code secret.
4. Réglages, « Créer une invitation », l'envoyer à l'autre par message. Donner le code secret de vive voix.
5. Sur le second téléphone : installer l'app de la même façon, « J'ai reçu une invitation », coller, taper le code secret.

Sur iPhone, l'app de l'écran d'accueil a sa propre mémoire, séparée de Safari : il faut se connecter depuis l'app installée.

Le jeton expiré se remplace en déconnectant le téléphone puis en recréant l'espace avec le même dépôt, le nouveau jeton et le même code secret. Le code secret perdu ne se récupère pas.

## Organisation des données (dépôt privé)

```
meta.json              sel et contrôle du code secret (non secrets)
personnes.json         vos deux prénoms (chiffré)
ajouts.json            questions ajoutées (chiffré)
mois/AAAA-MM.json      questions, réponses, réactions et messages du mois (chiffré)
dates.json             dates importantes (chiffré)
pensees.json           les « Je pense à toi », 100 derniers (chiffré)
points.json            points de la semaine, par dimanche (chiffré)
moments.json           frise de votre histoire (chiffré)
photos/<id>.json       une photo par fichier (chiffrée)
lettres.json           lettres pour plus tard (chiffré)
listes.json            listes à deux (chiffré)
parcours.json          parcours en cours et parcours terminés (chiffré)
cadeaux.json           idées cadeaux de chacun (chiffré)
```

Deux téléphones qui écrivent en même temps : GitHub refuse la seconde écriture, l'app relit et recommence, aucune réponse ne se perd.

## Structure

```
index.html, app.css            page et styles
app.js                         événements, navigation, démarrage
etat.js                        état de l'app, adresses des écrans, stockage local
donnees.js                     lecture, synchronisation et écriture des fichiers
vues.js                        écrans et affichage
cache.js                       copie locale des fichiers (IndexedDB)
core.js                        dates, choix de la question du jour, séries (testé)
crypto.js                      chiffrement et invitations (testé)
store.js                       API GitHub, synchronisation, mode démo, écritures concurrentes (testé)
questions.js                   banque de questions
jeux.js                        cartes des jeux, listes de départ, parcours, idées de sortie
sw.js                          ouverture hors ligne
```

À chaque mise à jour, incrémenter `CACHE` dans `sw.js` et `VERSION` dans `etat.js`. Un nouveau fichier JS s'ajoute aussi à la liste `SHELL` de `sw.js`.

Toute modification d'un fichier de l'espace passe par `modifierDonnees` (dans `donnees.js`), celle d'un jour par `modifierJour`.

## Développement

```bash
python3 -m http.server 8742
node --test tests/
```

Les suppressions passent par un panneau de confirmation en bas de l'écran. Les blocs dépliés restent ouverts d'un affichage à l'autre.

Mode démo sans GitHub : `?demo=1` et `?demo=2` dans l'adresse simulent les deux téléphones dans le même navigateur, `&jour=2026-12-03` simule une autre date, `&horsligne=1` simule l'absence de réseau.
