# SuperExport — SPEC v0.6 : recherche (brouillon v2)

Statut : **BROUILLON v3** (AgP42 + Claude, 2026-11-15). Rien n'est codé.
v2 = réponses de AgP42 aux 3 questions de la v1 ; v3 = une seule fenêtre à
deux modes, règle du toucher d'un résultat (§6).

## 0. Principe

SuperExport sert d'abord à **exporter pour Copilot**. La recherche est un
bonus qui **réutilise ce que l'export produit déjà** :
- le cache privé des transcriptions Mistral (`transcripts/<fnv>.json`, une
  entrée par page `PAGEID@rev|modèle → md`) ;
- la liste des dossiers et fichiers que l'export parcourt de toute façon.

La recherche normale ne lance **jamais** ni export, ni Mistral, ni OCR. Le
seul travail fait à la demande est la **Deep search** (§3), lancée par un
bouton et interruptible.

Règles de légèreté :
- pas de base, pas de file d'attente : deux sources lues en mémoire à
  l'ouverture du panneau (quelques Mo pour ~4 000 pages) ;
- aucune nouvelle permission ;
- budget : **≈ 1 100 lignes de TypeScript** tests compris, **pas de
  nouvelle fenêtre native** (la fenêtre flottante actuelle est réutilisée) ;
  SuperSearch en compte ≈ 5 500 ;
- le code vit dans `src/core/search/` (pur, testé), `src/native/search*.ts`
  et `src/ui/search/` ; l'export n'importe rien de la recherche. Seul point de
  contact : l'export écrit l'index des noms (§2.2) en fin de scan.
- **SuperSearch n'est pas touché** et reste installé à côté.

## 1. Une fenêtre, deux modes : Export et Search

- **La fenêtre flottante actuelle sert aux deux usages**, jamais en même
  temps. Son en-tête porte un **sélecteur Export | Search** pour basculer.
- **Barre d'outils** : le bouton Export existant ouvre la fenêtre en mode
  Export ; un **nouveau bouton « Search »** (NOTE et DOC, propre icône)
  l'ouvre en mode Search. « Export new & modified » ne change pas.
- Pendant un export, le mode Search reste utilisable ; l'export continue et
  l'en-tête le signale (« Export 12/28 ») : un toucher y revient.
- Natif : aucun changement de fenêtre ; seul le composant React choisit son
  mode (un paramètre passé à l'ouverture, ou demandé par le bouton).
- États du mode Search, repris de SuperSearch : **compact** (champ seul, le
  stylo atteint la note) → **édition** (clavier, aide de syntaxe, historique,
  résultats) → après un saut, retour au compact en gardant la requête.
- Design : artefact « SuperExport floating window » (maquettes).

## 2. Ce qui est cherché

### 2.1 Le texte transcrit par Mistral
Uniquement les pages déjà transcrites (cache Mistral). Une note jamais
transcrite n'a pas de texte trouvable par la recherche normale.

### 2.2 Les noms : toute l'arborescence, toujours
**Tous les dossiers et tous les fichiers** de `/Note` et `/Document`, quel
que soit leur statut (transcrit ou non, **exclu** de l'export compris, PDF,
EPUB et autres fichiers compris).
- Mis à jour **à chaque lancement d'export** (Export, Export new & modified,
  Batch) : l'export parcourt déjà ces racines ; il écrit en plus
  `names.json` dans le dossier privé (chemin, type, date de modif). Quelques
  centaines de Ko au plus.
- Un nom correspond si chaque mot de la recherche est dans le **chemin
  complet** (dossier ou fichier), sans casse ni accents.

### 2.3 Résultats : toucher une ligne y emmène

Deux groupes, dans cet ordre :
1. **Noms** : dossiers puis fichiers.
   - un **fichier** (note, PDF, EPUB) → s'ouvre **là où il a été laissé**
     (dernière page ouverte : comportement normal du Supernote quand aucune
     page n'est demandée) ;
   - un **dossier** → ouvre le gestionnaire de fichiers du Supernote sur ce
     dossier. Device-gate : vérifier que le Supernote accepte d'ouvrir un
     dossier ; sinon, à défaut, la ligne n'est pas touchable et affiche son
     chemin (pas de filtre implicite).
2. **Texte** (le mot a été trouvé sur une page) : groupé par note, `p. 12`,
   extrait d'environ 120 caractères avec les mots surlignés, `modifiée
   depuis` si la page a changé après sa transcription. Toucher → la note
   s'ouvre **à cette page** (PAGEID → numéro actuel, calculé au moment du
   saut, suit insertions et déplacements).

Device-gate : `openNoteAt` sans numéro de page doit rouvrir à la dernière
page lue (à vérifier ; sinon lire la dernière page dans le fichier).

60 résultats texte max (« + N autres »). Une note renommée ou déplacée depuis
sa transcription : texte affiché « note introuvable », sans saut ; son
nouveau nom reste trouvable via §2.2.

## 3. Deep search (à la demande)

Bouton **Deep search** au bas des résultats (toujours visible quand une
requête est active). Avec barre de progression et **Stop** ; rien n'est
gardé une fois le panneau fermé (« sans indexer »).

1. **Noms frais** : reparcourt `/Note` et `/Document` pour trouver les
   dossiers et fichiers apparus depuis le dernier export ; met
   `names.json` à jour au passage (c'est gratuit et utile).
2. **Texte Supernote** : lit le texte de reconnaissance stocké dans les
   `.note` (RECOGNTEXT, comme pour `_SupernoteOCR.txt`) des notes qui n'ont
   **pas** de transcription Mistral pour la page, **exclues comprises**.
   Aucune reconnaissance n'est relancée : une page écrite sans
   reconnaissance en temps réel n'a pas ce texte et reste introuvable.
   Résultats marqués **« texte Supernote »**, même forme que §2.3.

Device-gate : mesurer la durée de l'étape 2 sur toute la bibliothèque. On
saute les notes non modifiées depuis la dernière Deep search de la session.
Si c'est > 30 s, on parcourt d'abord le dossier de la note ouverte, puis le
reste.

## 4. Repris / laissé de côté

| SuperSearch | v0.6 |
|---|---|
| Panneau flottant compact / édition, position mémorisée | **oui** (mode Search de la fenêtre) |
| Saut direct à la page | **oui** |
| Résultats groupés par note + extrait surligné | **oui** |
| Grammaire : mots (ET), `"phrase"`, `=mot`, `a\|b`, `!mot`, `n:`, `f:` | **oui** |
| Sans casse ni accents par défaut | **oui** |
| Historique (5 dernières recherches) | **oui** |
| Moteur d'indexation, OCR local, Read/Redo, titres | non : l'export indexe |
| Gestionnaire (bibliothèque, vue page, corrections, verrous) | non |
| `kw:` `star:` `type:` `src:` `approx:` `after:` `sort:` `case:`, chips | non |
| Suivi des renommages | non (le nom reste trouvable) |

## 5. Découpage

A. `src/core/search/` : `query.ts` (grammaire réduite, depuis
   `smartQuery.ts`), `search.ts` (texte + noms, extraits, regroupement,
   depuis `librarySearch.ts`), tests.
B. Bouton Search + sélecteur Export | Search dans la fenêtre existante ;
   device-gates : ouverture d'un dossier, ouverture sans page.
C. `src/native/searchSource.ts` : lecture du cache, `names.json` (écrit par
   le scan d'export), PAGEID → page, `modifiée depuis`.
D. `src/ui/search/SearchPanel.tsx`.
E. Deep search (noms frais + RECOGNTEXT), progression, Stop ; device-gate
   durée.
F. tsc + lint + jest, relecture, build 0.6.0, essai sur la Manta.

## 6. Décisions (AgP42, 2026-11-15)

1. Surface : **une seule fenêtre flottante à deux modes** (Export, Search),
   un bouton de barre d'outils par mode, un sélecteur pour basculer. Les deux
   n'ont pas besoin d'être visibles en même temps.
2. Texte : **seulement ce qui a été transcrit par Mistral**. Les **noms de
   dossiers et fichiers** sont toujours trouvables (index mis à jour à
   l'export). **Deep search** à la demande : noms frais + texte Supernote
   non indexé, notes exclues comprises.
3. **SuperSearch reste installé à côté, on n'y touche pas.**
4. **Toucher un résultat y emmène** : fichier → dernière page ouverte ;
   page trouvée par un mot → cette page ; dossier → ce dossier.
5. **Résultats** : liste complète avec barre de défilement ; au-delà de
   **150 résultats**, la liste s'arrête et demande d'affiner. La fenêtre
   agrandie est **redimensionnable** (poignée en bas à droite, taille
   mémorisée, comme SuperSearch).
6. **Barre compacte minimale**, gardée à l'écran au quotidien : six points
   pour déplacer · mini champ (dernière recherche + nombre de résultats) · ✕.
   Le bouton Search de la barre d'outils ouvre cette barre ; toucher le champ
   agrandit la fenêtre et ouvre le clavier ; après un saut, retour à la
   barre ; dans la grande fenêtre, « — » réduit en barre.
7. **Mode Export en deux parties** : « Note ouverte » (pages, nom, Export
   this note) et « Toutes les notes nouvelles et modifiées » (nombre de
   notes, pages à transcrire, durée et coût estimés, bouton **Export new &
   modified**). **Batch export** passe dans les Réglages.
8. **Coins arrondis** (3 px) de la fenêtre et des boutons.

Design : artefact « SuperExport floating window »
(https://claude.ai/artifact/YYf9EAm1C44vd2PGgZeHWY), version 7.
9. **Progression des exports conservée** : pendant un export, le mode Export
   affiche la liste des notes (Done / barre / Waiting), l'étape, la barre de
   la note en cours, le total, le temps restant et Stop ; le sélecteur montre
   « Export 3/7 ». Passer en Search ou fermer la fenêtre n'arrête pas
   l'export. Fin : résumé, Retry si échec, Close (inchangé).

## 7. v0.6.0 (2026-11-15) — livrée sur la Manta

- Moteur pur `src/core/search/{query,search}.ts` (11 tests), données
  `src/native/searchSource.ts`, vue `src/ui/search/SearchView.tsx`, mode de
  la fenêtre `src/native/panelMode.ts`, 3ᵉ bouton (id 102,
  `assets/icon-search.png`).
- Le cache Mistral garde désormais l'index de page (`p`) ; les anciennes
  entrées affichent `p. ?` jusqu'à leur place lue dans le pied du fichier
  (~3 petites lectures par note, gardées 30 s).
- `names.json` (privé) : rafraîchi au début de chaque export et par la Deep
  search ; « NEW » = absent de la liste précédente.
- **Dossier touché** : aucune API connue pour ouvrir le gestionnaire de
  fichiers du Supernote sur un dossier → la recherche se restreint à ce
  dossier (`f:"…"`). À revoir si une API apparaît.
- Fichier sans page : `openNoteAt(path, 0)` (pas d'extra `page`) — à
  vérifier : doit rouvrir à la dernière page lue.
- Coins 3 px (thème + cadre natif `CORNER_RADIUS_PX = 6f`).
- UI en anglais, comme le reste du plugin.

## 8. v0.7.0 (2026-11-15) — retours de AgP42 sur la 0.6.0

1. **Un seul bouton** dans la barre d'outils, « Export & Search » (NOTE et
   DOC, icône d'origine) : il ouvre la fenêtre dans le dernier mode utilisé.
   Les boutons « Export new & modified » et « Search » disparaissent (leurs
   icônes aussi).
2. **Coins à 6 dp** partout : boutons, champs, sélecteur, étiquettes, et le
   cadre natif de la fenêtre (`CORNER_RADIUS_PX = 12f`).
3. **Fin d'export : un bouton OK** (plus de Close ni de New export) qui
   revient au formulaire, la fenêtre reste ouverte. Retry reste en cas d'échec.
