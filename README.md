# CRIPON EDT

Application web de réorganisation quotidienne des emplois du temps de la vie scolaire (AED et CPE).
À partir des cinq plannings hebdomadaires habituels (lundi → vendredi, un modèle par jour), la CPE
indique les absences du jour ; l'application met en évidence les créneaux non assurés, que la CPE
redistribue **à la main par glisser-déposer** (aucun changement automatique), puis enregistre le
planning de la journée et l'imprime.

> **Confidentialité.** Le dépôt ne contient que des **données fictives**. Ne déposez jamais sur GitHub
> les plannings Word réels, le cahier des charges, une sauvegarde JSON ou tout document nominatif.
> Le fichier `.gitignore` exclut déjà `*.docx`, `*.pdf` et le dossier `documents-prives/`.

---

## Sommaire

1. [Fonctionnalités](#fonctionnalités)
2. [Mise en service (une seule fois)](#mise-en-service-une-seule-fois)
3. [Premier démarrage : créneaux, postes et modèles](#premier-démarrage--créneaux-postes-et-modèles)
4. [Utilisation quotidienne](#utilisation-quotidienne)
5. [Règles et arbitrages appliqués](#règles-et-arbitrages-appliqués)
6. [Historique, années scolaires](#historique-années-scolaires)
7. [Développement et tests](#développement-et-tests)
8. [Architecture](#architecture)
9. [Sécurité](#sécurité)
10. [Limites connues](#limites-connues)

---

## Fonctionnalités

| Domaine | Ce que fait l'application |
| --- | --- |
| Connexion | Firebase Authentication par **e-mail et mot de passe** (pas de connexion Google ; lien « Mot de passe oublié ? »). **Seul l'UID autorisé** entre ; tout autre compte est déconnecté immédiatement et refusé par les règles Firestore. Session limitée à l'onglet (aucune persistance locale sur un PC partagé). |
| Modèles | Un modèle par jour, créé dans l'application (**Nouveau** : créneaux du jour, colonnes des personnes et de la CPE) et modifié avec le même éditeur que la journée. Suppression du modèle d'un jour. Versions restaurables. Couleurs des postes appliquées automatiquement. |
| Contraintes du jour | Tableau du personnel : absent(e), arrivée, départ ; CPE absente ; identité de la colonne commune du mercredi. **Appliquer les contraintes** met en évidence les créneaux non assurés. |
| Édition | **Éditeur manuel par glisser-déposer**, sans changement automatique : faire glisser une case vers une autre personne intervertit les créneaux des deux personnes sur les mêmes horaires ; **molette maintenue** pour sélectionner une partie d'un créneau ; **Maj** pour sélectionner plusieurs blocs ; **Suppr** pour vider la sélection ; **double-clic sur un en-tête** pour renommer une colonne, bouton **Remplacer** sous le nom d'un absent ; horaires de la sélection surlignés en bleu ; colonne **« À pourvoir »** à la demande ; **Masquer les absents** ; boîte à outils repliable, postes appliqués d'un clic ; toutes les colonnes tiennent dans la largeur de l'écran ; **Réinitialiser** (retour au planning de base). Aussi : texte, horaires, scinder, fusionner, copier / coller, vider, ajouter ; annuler / rétablir (Ctrl+Z / Ctrl+Y). |
| Sauvegarde | **Un planning par journée** : chaque enregistrement écrase le précédent (brouillon ou validé). Bouton **Nouveau** sous chaque jour de l'accueil pour repartir du planning de base. Historique : consultation, ouverture, suppression (corbeille rouge). |
| Impression | **Aperçu** en grand avant impression. Sur **une seule page A4** (orientation et échelle calculées automatiquement), fond blanc, **couleurs des postes** conservées, personnes absentes toute la journée masquées. |
| Paramètres | **Année scolaire**, **Personnes** (horaires par jour), **Créneaux horaires** (grille par jour), **Postes** (liste, création, suppression, couleur), **Modèles** (Nouveau, Voir/Modifier, Supprimer, Versions). |

---

## Mise en service (une seule fois)

L'application est déjà configurée pour le projet Firebase `cripon-edt` et l'UID autorisé
`o9VGJgBZ8UYoLuGt3Ir7c6QHQvs1` (voir `src/storage/config.ts` et `firestore.rules`). La configuration
web Firebase n'est pas un secret : elle identifie le projet ; la protection repose sur
l'authentification et les règles Firestore.

### 1. Firebase (console https://console.firebase.google.com, projet `cripon-edt`)

1. **Firestore Database** → *Créer une base de données* (mode production, région Europe, p. ex. `europe-west9` Paris) si ce n'est pas déjà fait.
2. **Firestore Database → Règles** : remplacer le contenu par celui du fichier [`firestore.rules`](firestore.rules), puis **Publier**.
   Variante en ligne de commande : `npx firebase login` puis `npx firebase deploy --only firestore:rules --project cripon-edt`.
3. **Authentication → Méthode de connexion** : activer **Adresse e-mail/Mot de passe** (la connexion Google n'est pas proposée par l'application).
4. **Authentication → Utilisateurs** : le compte e-mail utilisé pour se connecter doit avoir l'UID autorisé ci-dessus. Pour créer un autre compte : *Ajouter un utilisateur*, puis reporter son UID dans `src/storage/config.ts` et `firestore.rules` (voir ci-dessous).

Changer d'utilisateur autorisé : modifier l'UID **aux deux endroits** (`src/storage/config.ts` et
`firestore.rules`), republier les règles, puis redéployer. Le test `tests/security` vérifie que les
deux valeurs sont identiques.

### 2. GitHub Pages

1. Dépôt GitHub → **Settings → Pages → Build and deployment → Source : GitHub Actions**.
2. Fusionner le travail sur la branche `main` : le workflow [`.github/workflows/pages.yml`](.github/workflows/pages.yml)
   lance lint, types, tests unitaires et solveur, tests des règles Firestore, tests de bout en bout,
   puis publie la version de production.
3. Adresse : **https://criponedt88-ops.github.io/Cripon-EDT/**

---

## Premier démarrage : créneaux, postes et modèles

1. **Paramètres → Créneaux horaires** : choisir le jour, puis saisir l'heure de **fin** de chaque créneau ; elle devient automatiquement le début du créneau suivant. **Diviser** coupe un créneau en deux, **✕** le supprime (le créneau voisin s'étend), **+ Ajouter un créneau à la fin** prolonge la journée. **Copier vers les autres jours** reprend la grille sur toute la semaine. **Enregistrer**. Les créneaux servent aux **nouveaux** modèles ; les modèles existants ne changent pas.
2. **Paramètres → Postes** : liste de tous les postes (bureau, portillon, permanence…). Créer un poste, le renommer, le supprimer, choisir sa **couleur** (palette ou couleur libre). La couleur s'applique partout où le nom du poste apparaît, à l'écran et à l'impression. Les postes alimentent la boîte à outils de l'éditeur. **Enregistrer**.
3. **Paramètres → Modèles** : pour chaque jour, **Nouveau** ouvre un tableau vide avec les créneaux du jour, une colonne par personne travaillant ce jour-là (grisée en dehors de ses horaires) et la colonne CPE. Le remplir avec le même éditeur que la journée (boîte à outils, glisser-déposer, Ctrl+Z / Ctrl+Y, Suppr), puis **Écraser et enregistrer sur le modèle actuel** (ou **Enregistrer le modèle** s'il n'y en a pas). **Voir / Modifier** ouvre le modèle actuel, **Supprimer** retire le modèle du jour, **Versions** permet de restaurer une version précédente.
4. **Horaires de la CPE** et des personnes : **Paramètres → Personnes**.
   Pour une nouvelle personne : **Paramètres → Personnes → + Ajouter une personne** : nom, jours travaillés et horaires ; sa colonne est ajoutée aux plannings de base de ses jours (grisée en dehors de ses horaires).

---

## Utilisation quotidienne

1. **Accueil** : choisir le jour (le jour courant est mis en évidence, fuseau Europe/Paris) ou une autre date.
2. La fenêtre **Contraintes du jour** s'ouvre : cocher les absents, corriger arrivées et départs, cocher « CPE absente » si besoin, puis **Appliquer les contraintes**. Le planning habituel s'affiche ; les créneaux des personnes absentes sont **mis en évidence en rouge** (le compteur en haut indique combien restent non assurés). Sans absence, le planning habituel est conservé tel quel.
3. **Glisser-déposer** : maintenir le clic gauche sur un créneau mis en évidence et le lâcher dans la colonne d'une autre personne. Les éléments des deux personnes **s'intervertissent sur les mêmes horaires** : par exemple, glisser le bureau 7h40-11h00 de l'absent sur Camille donne le bureau à Camille, et les missions de Camille de 7h40 à 11h00 passent dans la colonne de l'absent (toujours en rouge), à redistribuer à leur tour. Un échange est refusé si la personne cible est hors service sur cette plage.
4. **Diviser un poste** : maintenir la **molette** enfoncée sur le début de la partie voulue (par exemple 7h40-7h55 dans le bureau 7h40-11h00), descendre jusqu'à la fin (par exemple 9h00-9h55), relâcher : la plage 7h40-9h55 est sélectionnée (pointillés). Maintenir ensuite le clic gauche dans la sélection et la glisser vers une autre personne. Échap annule la sélection.
5. **Sélection multiple** : maintenir **Maj** et cliquer plusieurs cases (Maj + clic sur un bloc déjà sélectionné le retire) ; **Maj + molette** ajoute une plage à la sélection. Les blocs sélectionnés se glissent ensemble vers une même personne (chacun garde ses horaires ; refusé si deux blocs tombent aux mêmes heures).
6. **Touche Suppr** (ou Retour arrière sur Mac) : vide le ou les blocs sélectionnés, ou la case cliquée. Les cases sombres (hors service) ne sont jamais effacées. Ctrl+Z annule.
7. **Remplacer un absent** : bouton **Remplacer** sous le nom de la personne absente toute la journée, saisir le nom du remplaçant, Entrée : ses créneaux ne sont plus considérés comme non assurés. Double-cliquer sur n'importe quel en-tête pour le renommer.
8. **À pourvoir** : ajoute à droite une colonne « À POURVOIR » (titre en rouge) où déposer les créneaux à attribuer plus tard ; ses cases s'affichent et s'impriment comme celles d'une personne (cliquer à nouveau pour retirer la colonne). Le petit bouton rond **« − »** dans l'en-tête d'une personne absente (toute la journée ou en partie) masque sa colonne, à l'écran et à l'impression ; son **initiale** apparaît alors dans un bouton rond au-dessus du tableau : cliquer dessus fait réapparaître la colonne. **Masquer les absents** masque d'un coup toutes ces colonnes (**Afficher les absents** les remet).
9. **Boîte à outils** (à droite) : cliquer une case, puis un poste (Permanence, Bureau…) : il est appliqué immédiatement. Le bouton rond « − » la replie (« + » pour la rouvrir) ; elle se rétrécit quand le jour compte beaucoup de colonnes. Double-cliquer une case pour éditer son texte, cliquer une case vide pour ajouter une mission. L'horaire de la case ou de la plage sélectionnée est surligné en bleu dans la colonne de gauche.
10. **Réinitialiser** : revient au planning de base du jour (les contraintes sont conservées ; Ctrl+Z annule).
11. **Sauvegarder** : le planning enregistré de la journée est remplacé par le nouveau. **Aperçu** : la feuille A4 telle qu'elle sera imprimée, en grand (« Page entière » ou « Pleine largeur », Échap pour fermer). **Imprimer** : une page A4 avec les couleurs des postes, sans les absents (si les couleurs n'apparaissent pas, cocher « Graphiques d'arrière-plan » dans la fenêtre d'impression).

Ne jamais saisir de **motif d'absence** : il n'est ni demandé ni enregistré.

---

## Règles et arbitrages appliqués

> L'écran du jour est un **éditeur manuel** : les règles ci-dessous ne modifient plus le planning
> automatiquement. Elles servent de référence et restent appliquées par le moteur de calcul conservé
> dans le code (tests, diagnostic). Seuls le renommage « Tours des cours » et la suppression de
> « portillon puis bus » à 16h s'appliquent automatiquement, à l'import des modèles.

Valeurs par défaut utilisées par le moteur (l'onglet de réglage a été retiré des paramètres) :

- Permanences : **3 maximum par AED** (4 en mode extrême) ; pas de permanences successives hors modèle (écart < 20 min).
- CPE : **jamais de permanence** en mode normal, **jamais le bureau du matin** (réservé aux AED), au plus **2 missions ajoutées**, pause minimale 30 min.
- Repas : **exactement un repas** par personne, 30 min minimum ; un repas de 25 min déclenche une alerte à arbitrer ; déplacer un repas exige l'autorisation.
- Mercredi : bascule de la colonne commune à 12h15. Vendredi : rangs conservés (ou forcés à 2), 2 personnes au bus de 16h.
- Priorités lexicographiques : bureau → postes obligatoires non couverts (nombre puis minutes) → minutes CPE (profil A) ou minutes AED modifiées (profil B) → missions secondaires → équilibre des permanences.
- Mode extrême (seulement s'il réduit les manques) : 4 permanences, permanence CPE possible, plafond CPE levé, bus du soir réduit — chaque concession est listée et doit être acceptée.
- Les missions non couvertes restent visibles dans la colonne **« À pourvoir »** ; une couverture masquée est une erreur bloquante.

Consignes de l'établissement (appliquées automatiquement, non réglables) :

- « Tour de cour 1 / 2 » n'existent plus : les modèles importés ou déjà enregistrés affichent **« Tours des cours »**.
- Récréations : **2 tours des cours**, dont un « et vigilance toilettes ». Midi : **2 tours des cours** jusqu'à la mise en rang. Une personne libre complète si besoin.
- **Pas d'aide bureau le midi.** Ni aide bureau ni gestion des entrées-sorties de **11h05 à 11h45** et de **12h05 à 12h10**. De **11h45 à 12h05**, toute personne sans poste défini est en aide bureau.
- Pas de « portillon puis bus » à 16h (remplacé par « Bus » à l'import).
- CPE : **jamais de passage cantine** (passage DP, réfectoire). Remplacements par ordre de priorité : portillons, tours des cours du midi, bureau de 11h à 11h45 (jamais un autre créneau de bureau), permanence en dernier recours (mode extrême).
- La personne de bureau du matin est celle qui est en permanence de 11h à 11h45. La surveillance réfectoire de 11h45 se fait avec le repas du personnel. Repas habituel des AED : 11h10-11h45.

---

## Historique, années scolaires

- **Historique** : les journées enregistrées (un planning par jour, le dernier enregistré), consultation avec les contraintes du jour (les personnes absentes toute la journée n'y apparaissent pas), **Ouvrir** pour le modifier, **corbeille rouge** pour le supprimer définitivement (le planning de base n'est pas touché).
- **Accueil → Nouveau** (sous chaque jour) : nouveau planning à partir du planning de base ; l'enregistrer remplace celui de la journée.
- **Paramètres → Année scolaire** : créer l'année suivante (en reprenant personnes, modèles, créneaux, postes et règles), activer, archiver.
- Firestore conserve les données côté serveur ; le navigateur n'en garde aucune copie (cache mémoire uniquement, session limitée à l'onglet).

Structure Firestore :

```text
settings/main
years/{2026-2027}
  people/{id}
  rules/arbitrages
  config/creneaux                        → créneaux horaires par jour
  config/postes                          → liste des postes et couleurs
  templates/{lundi..vendredi}            → pointeur vers la version courante (supprimable)
    versions/{id}                        → immuables
  days/{AAAA-MM-JJ}                      → résumé + statut (supprimable)
    versions/actuel                      → planning de la journée, écrasé à chaque sauvegarde
```

---

## Développement et tests

Prérequis : Node.js 22, Java 21 (émulateur Firestore pour les tests de sécurité).

```bash
npm install
```

```bash
npm run dev:demo
```

Démonstration hors ligne avec des **plannings fictifs** et un stockage en mémoire (aucune connexion Firebase).

```bash
npm run dev
```

Version réelle (Firebase) en local, connexion par e-mail et mot de passe.

| Commande | Rôle |
| --- | --- |
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript strict |
| `npm test` | Tests unitaires (parseur français, import Word fictif, édition, validateur, exports) et scénarios du solveur |
| `npm run test:security` | Règles Firestore dans l'émulateur : UID autorisé accepté, autre compte et anonyme refusés, versions de modèle immuables, modèle du jour, créneaux, postes et planning du jour modifiables et supprimables par le seul propriétaire |
| `npm run test:e2e` | Parcours complet dans Chromium sur la version de démonstration servie sous `/cripon-edt/` |
| `npm run build` | Build de production (`dist/`) |
| `npm run fixtures` | Régénère `tests/fixtures/jeudi.fictif.docx` (planning Word fictif) |

**Contrôle local sur les vrais plannings (facultatif).** Placer les `.docx` réels dans un dossier
`documents-prives/` **à côté** du dépôt (`../documents-prives`, hors du dépôt) : `tests/private`
les importe et génère des propositions pour vérifier l'import et le calcul. Ces tests sont ignorés
en CI et n'affichent aucun nom (sauf `SHOW_PRIVATE=1` en local).

---

## Architecture

```text
src/
  domain/        temps (minutes), rôles et couleurs, types, validateur indépendant, édition (annuler/rétablir)
  import/        lecture DOCX (JSZip + DOMParser) et normalisation en modèle
  constraints/   interprétation locale des contraintes en français
  solver/        contexte du jour (missions, liens, segments), modèle MILP, résolution lexicographique,
                 assemblage du planning, explications, Web Worker et pilote (annulation, délai)
  storage/       Firebase (auth, Firestore), dépôt mémoire (démonstration et tests)
  exports/       Word (docx) et PDF (jsPDF)
  ui/            React : accueil, journée, historique, paramètres, composants
  demo/          cinq modèles fictifs
tests/           unit, solver, security, e2e, fixtures (fictives), private (local uniquement)
```

Choix techniques : Vite + React + TypeScript, base relative et navigation par `#` (compatible
GitHub Pages sans configuration serveur), HiGHS (`highs`, WebAssembly) pour l'optimisation exacte,
aucune clé Admin SDK ni serveur : l'application est entièrement statique.

---

## Sécurité

- Accès restreint à **un seul UID**, vérifié dans l'application **et** dans les règles Firestore (qui font foi).
- Versions de modèles **immuables** (création seule) ; modèle du jour, créneaux et postes modifiables par le seul UID autorisé ; planning de la journée écrasé à chaque sauvegarde et supprimable par le seul UID autorisé ; schéma et identifiants validés par les règles ; tout autre chemin est fermé.
- Aucune persistance locale des données (cache Firestore en mémoire, session d'onglet) ; déconnexion = arrêt et nettoyage du client.
- Aucun motif d'absence enregistré ; le motif d'une exception ne doit contenir aucune donnée personnelle.
- Aucune donnée réelle dans le dépôt ni dans la CI ; le déploiement échoue si un `.docx` ou un `.pdf` se trouve dans le site publié.

---

## Limites connues

- Les **horaires de la CPE** doivent être saisis manuellement (Paramètres → Personnes).
- L'interprétation du français couvre les formulations courantes (absences, retards, départs, remplacements, ajouts, CPE absente, repas, interdictions, missions imposées, régénération) ; une phrase non comprise est signalée et doit être reformulée ou saisie via les formulaires.
- Un texte de case non reconnu est traité comme mission personnalisée : il est conservé mais n'entre pas dans le calcul de couverture.
- « Optimum prouvé » signifie optimal pour les règles modélisées ; si le délai est atteint, la meilleure solution trouvée est proposée et signalée comme telle. La CPE valide toujours le résultat.
- Un planning de journée est limité à environ 900 Kio (largement suffisant pour un planning).
- L'usage hors ligne n'est pas pris en charge en version réelle (Firestore requis pour enregistrer).
