# SuperIndex 1.3 — réglages rangés, PDF simplifiés, .md personnalisable, coller dans une note

Décisions du 23 nov. 2026 (retours après la 1.2.2). Complète `SPEC-1.2.md`.

## 1. PDF : le fichier entier, une seule requête

- Comme SmartNoteAI : le PDF entier part en **une** requête `/v1/ocr`
  (base64 en flux depuis le natif). Plus de découpage par pages.
- Plus de réglage « Ask first above N pages » ni de PDF en attente dans
  l'onglet Export : un PDF nouveau ou modifié part au prochain export.
- Le nombre de pages n'est lu que pour le coût affiché dans le journal.

## 2. PDF manuscrits → Mistral Medium

- Dans « Which notes and documents », un dossier de `Document/` ou un PDF peut
  être marqué **✍ handwriting** (deuxième case de la ligne). Un PDF marqué, ou
  dans un dossier marqué, est lu **page par page** comme une note : la page est
  rendue en PNG sur la tablette (PdfRenderer), puis envoyée au modèle des notes
  (Medium par défaut) avec le prompt et le glossaire.
- Chaque page lue est gardée (clé : signature du PDF + page) : un arrêt ne fait
  rien repayer, un PDF inchangé n'est jamais renvoyé.
- Moteur dans l'en-tête : le modèle des notes.

## 3. Glossaires éditables dans le plugin

- `glossary.txt` (notes, PDF manuscrits, audio) et `audio-glossary.txt` (audio
  seul) sont dans `MyStyle/Plugins/SuperIndex/`. Les deux s'éditent dans le
  plugin (pages Transcript des notes et de l'audio) : un champ, un bouton Save,
  le fichier est écrit. Le fichier relu avant d'écrire (on peut aussi l'éditer
  depuis un PC).
- Un `glossary.txt` vide ne masque plus le champ des réglages : il n'y a plus
  qu'une source, le fichier (le champ ancien y est recopié une fois s'il est
  vide).

## 4. Build the .md — le même pour les 3

Une seule logique pour notes, documents et audio : chaque fichier est un
**modèle** (champs d'en-tête, titre, introduction, sections) rendu selon des
**règles** par type :

- **Champs d'en-tête** à cocher (liste propre à chaque type ; `title` toujours).
- **Introduction** (la ligne « > This transcript is the reference… ») oui/non.
- **Pages vides** gardées ou retirées (notes, PDF).
- **Lien vers l'image de la page** oui/non (notes avec PNG).
- **Modèle** optionnel : `template-notes.md`, `template-docs.md`,
  `template-audio.md` dans `MyStyle/Plugins/SuperIndex/`, éditables dans le
  plugin. Variables : `{{front}}` `{{title}}` `{{intro}}` `{{body}}` et chaque
  champ (`{{note_modified}}`, `{{exported_at}}`…). Sans modèle :
  `{{front}}\n# {{title}}\n\n{{intro}}\n{{body}}`.
- Les titres de section restent fixes (`## Page N`, `## Chapter N`, `## mm:ss`) :
  le lecteur et Search s'en servent.
- Que du Markdown (décision 1.0) : pas de `.txt`.
- **Rebuild every .md** (sur la page Build) : réécrit tous les `.md` existants
  avec les règles actuelles, à partir des fichiers eux-mêmes ; rien n'est
  envoyé à Mistral. Sinon les règles s'appliquent aux fichiers écrits ensuite.

## 5. Réglages rangés

- Le schéma perd sa légende « soon: not built yet ».
- **Backups**, 4 titres : *Plugin cache backup*, *SD card backup* (avec le nom
  du dossier SD), *kDrive backup* (avec le nom du dossier kDrive), *Choose
  folders to backup*.
- **Mistral account**, **Tools** et **Display** ne font plus qu'une page :
  *Account, tools & display* (une seule case dans le schéma).

## 6. Fenêtre flottante

- Poignée ◢ de redimensionnement dans tous les modes en grand (Search, lecteur),
  en bas à droite de la fenêtre.
- Bouton ⛶ dans l'en-tête : plein écran ⇄ taille d'avant. Le lecteur ouvert en
  plein écran garde le plein écran au retour aux résultats.

## 7. Lecteur : copier, insérer dans une note

- Pas d'édition (décision du 23 nov.).
- Deux boutons sur la section affichée en haut de l'écran (page, chapitre,
  minute) :
  - **Copy** : texte brut dans le presse-papiers Android (collage par appui long).
  - **Insert** : une zone de texte posée sur la page ouverte de la note en cours
    (`PluginNoteAPI.insertText`), à gauche en haut. Refusé s'il n'y a pas de note
    ouverte. À valider sur la tablette.

## 8. Découpage

1. Réglages : légende, Backups en 4 titres, page partagée unique.
2. Glossaires éditables.
3. PDF en une requête, plus d'attente.
4. Fenêtre : poignée partout, plein écran.
5. Lecteur : Copy, Insert (natif `copyToClipboard`).
6. Build the .md : module pur testé (modèle + règles + parseur), branché aux 3
   types, page de réglages, Rebuild.
7. PDF manuscrits : rendu natif d'une page, lecture page par page, case ✍.
8. README, version 1.3.0, revue de code.

## 9. Ajouts du 23 nov. (après la 1.3.0)

- **Retours à la ligne dans un paragraphe** (règle commune aux 3 types) : une
  ligne manuscrite (notes), une ligne de l'OCR (PDF) ou un segment de Voxtral
  (audio) est séparé du suivant par un seul saut de ligne dans le fichier
  complet. Choix : *comme écrit* (défaut, rien ne change), *gardés* (saut de
  ligne forcé), *un paragraphe chacun*, *recollés* (un paragraphe fluide). Les
  listes, tableaux, titres et blocs de code ne sont pas touchés.
- **Show 1 example** : le fichier le plus récent du type, rendu avec les règles
  du moment, ouvert dans le lecteur ; rien n'est écrit.
- **Titres de l'audio** : toutes les N minutes, à chaque changement de
  locuteur (`## 03:12 · Speaker 2`), par sujets (Mistral), ou aucun.
  - Sujets : après la transcription, un appel à Mistral (texte seul, quelques
    centimes par heure) renvoie des sujets avec leur heure de début
    (`## 12:40 · Budget 2027`) ; un prompt perso (`audio-prompt.md`, éditable
    dans le plugin) peut demander plus, par exemple un overview, placé sous le
    titre (`## Overview`). Le résultat est gardé : un Rebuild ne rappelle pas
    Mistral. Un bouton demande les sujets des enregistrements qui n'en ont pas.
  - Les données de chaque enregistrement (segments avec heure, locuteur,
    partie) sont gardées dans le plugin : un `.md` d'enregistrement se
    reconstruit entièrement. Pour les enregistrements d'avant, les locuteurs
    sont repris du `.md` existant.
  - Le lecteur ouvre un résultat audio au dernier titre dont l'heure précède
    le passage trouvé, quel que soit le mode.

## 10. 1.3.4 – 1.3.7 (23 nov., après la revue complète du code)

- **Temps restant** (1.3.4) : par étape (notes, enregistrements, documents,
  sauvegardes), avec son propre chrono ; décompte entre deux estimations ;
  toujours le temps passé. Plus de « Estimating… » permanent.
- **Sûreté** (1.3.5) :
  - un fichier d'état illisible (exported.json, docs.json, audio.json, cache
    Mistral) arrête le travail au lieu d'être pris pour vide : rien n'est
    renvoyé ni repayé ; un fichier abîmé est gardé en `.bad` ;
  - settings.json illisible : aucun export ; abîmé : restauré depuis la
    sauvegarde, sinon réglages par défaut à revoir avant tout export ;
  - une note dont les pages ne se distinguent pas n'est pas envoyée à Mistral ;
    des pages Mistral ratées ou non gardées sont retentées à l'export suivant ;
  - Voxtral : la réponse de chaque partie est gardée jusqu'à la fin ; Stop
    entre deux parties ; OCR d'un PDF gardé jusqu'à l'écriture du .md ;
  - Retry ne reprend pas une note devenue privée, et refait les mêmes étapes ;
  - Test connection kDrive et Check de la carte ne créent plus de dossier ;
  - natif : remplacements de fichiers sans perte, délais kDrive bornés, rendu
    d'une page limité en mémoire, file réseau séparée de la lecture des notes.
- **Fluidité** (1.3.6) : la recherche attend la fin de la frappe ; bouger la
  fenêtre ne relance plus recherche ni analyses ; le lecteur ne redessine plus
  le document à chaque appui ; les champs de modèle sont enregistrés à la pause.
- **Nettoyage** (1.3.7) : code mort retiré (JS et natif), hachage unique.
- Sauvegardes SD/kDrive : copient tout l'appareil, notes privées comprises
  (inchangé, à décider).

## 11. 1.3.8 — plusieurs clés Mistral

- Jusqu'à 3 clés, chacune avec un nom perso (24 caractères) ; une seule en
  service. Réglages → Account : Add / Edit (nom, et une nouvelle clé si on
  veut) / Remove ; un appui sur une clé la met en service.
- Bascule rapide : en haut de l'onglet Export de la fenêtre (puces), dès
  qu'il y a 2 clés ou plus.
- Gardées dans le dossier privé du plugin (`mistral-keys.json`), jamais dans
  MyStyle ni dans une sauvegarde ; l'écran ne reçoit que le nom et les 4
  derniers caractères. L'ancienne clé unique devient « Main ».
- Le journal note la clé de chaque export et de chaque enregistrement.

## 12. 1.3.9 – 1.3.10

- 1.3.9 (UX, lot A) : libellés harmonisés (cache, Export folder, Do all),
  titres de page explicites, aides réduites à 1–2 phrases, portée des
  boutons de la fenêtre indiquée.
- 1.3.10 (vitesse) : nombre de pages demandé seulement pour les notes à
  exporter ; scans des notes et des documents gardés jusqu'au prochain export
  (ou 1 min) ; nombre de pages d'un PDF et durée d'un .wav gardés tant que le
  fichier ne change pas ; le dossier de sauvegarde de la carte n'est plus
  parcouru par la recherche d'enregistrements ; l'onglet Export se dessine
  une fois ; lignes « perf · » dans le journal (onglet Export, Recordings,
  chargement de Search).

## 13. 1.3.11 – 1.3.12

- 1.3.11 : la sauvegarde du cache contient aussi la mémoire des documents et
  des enregistrements ; bilan de fin, une ligne par sujet avec OK / Warning ;
  le journal du plugin n'est plus copié sur la carte ni sur kDrive.
- 1.3.12, sûreté :
  - une sauvegarde appartient à l'installation qui l'a faite (`owner` dans
    `backup.json`, identifiant privé) : une réinstallation doit l'importer
    avant de pouvoir y écrire ; l'import la signe ;
  - `settings.json` absent mais sauvegarde présente (réinstallation) :
    réglages restaurés, à confirmer (« They are right », première page des
    réglages) avant tout export ou toute copie ;
  - un fichier d'état abîmé ou vide est repris de sa copie de sauvegarde ;
  - l'import garde les exclusions faites depuis (union) et la fenêtre ;
  - le nombre de pages d'une note est relu juste avant son export ;
  - une page coupée deux fois à la limite du modèle n'est plus renvoyée ;
  - Stop termine toujours en « stopped » ; Retry refait les mêmes étapes.
- 1.3.12, vitesse :
  - Search : index des notes en 8 petits fichiers (texte déjà prêt) ;
  - onglet Export : attend les vrais réglages, un seul scan à la fois ;
  - sauvegarde du cache : un fichier inchangé n'est plus relu ;
  - le stockage est parcouru en un appel natif, une fois pour SD et kDrive ;
  - une page n'est plus dessinée deux fois (PNG puis Mistral) ;
  - copie de fichiers par blocs de 1 Mo ; fichiers lus hors du fil commun ;
  - lecteur : un long document est dessiné par sections ;
  - `exported.json` écrit au plus toutes les 20 s.
- 1.3.12, nettoyage : code mort (chat Mistral, exports inutilisés), doublons
  (pluriels, hachage, dates), textes périmés.
- Non fait : envois kDrive en parallèle ; purge du texte des notes devenues
  privées (supprimerait des pages payées ; lié à la décision en attente sur
  les notes privées dans les sauvegardes SD/kDrive).

## 14. 1.3.13 — nettoyage des sauvegardes

- Les sauvegardes SD et kDrive ne font qu'ajouter : un fichier supprimé,
  renommé ou déplacé sur la tablette gardait sa copie pour toujours.
- « Clean up » (Backups, pour la carte et pour kDrive), à la main seulement :
  1. Check : liste ce que la sauvegarde contient et que la tablette n'a plus,
     ou qui est dans un dossier décoché de « Choose folders to backup » ;
     rien ne bouge ;
  2. Move to the bin : ces fichiers vont dans `<sauvegarde>/_Deleted/<date>/`,
     même arborescence (sur la carte : renommage ; sur kDrive : MOVE, rien
     n'est renvoyé) ; ils sont oubliés comme copiés (recopiés s'ils
     reviennent) ;
  3. Empty the bin : supprime la corbeille, après une seconde confirmation.
- Garde-fous : rien si la tablette n'a pas pu être lue en entier ; plus de
  20 % de la sauvegarde → confirmation en deux temps ; jamais les fichiers
  cachés du plugin ni ceux à la racine de la sauvegarde ; Stop à tout moment ;
  réglages à confirmer d'abord (comme pour les copies).
- La corbeille n'est jamais comptée dans les vérifications des copies.
- Seuls les fichiers que SuperIndex a lui-même copiés là sont proposés (la
  sauvegarde d'une autre tablette dans le même dossier, ou un dossier choisi
  par erreur, n'est jamais touchée) ; un nom présent sur la tablette sous une
  autre casse ou forme d'accent non plus ; juste avant chaque déplacement, le
  fichier est revérifié sur la tablette (revenu depuis le Check : laissé en
  place) ; jamais par-dessus un fichier déjà dans la corbeille.

## 15. 1.3.16 — nettoyage dans « Do all »

- Après chaque copie SD et chaque envoi kDrive réussis, ce que la tablette
  n'a plus (ou qui est dans un dossier décoché) va à la corbeille de la
  sauvegarde (case « After each copy, move to the bin… », cochée par
  défaut). La corbeille reste à vider à la main.
- Calculé depuis la mémoire du plugin (ce qu'il a copié), sans parcourir la
  carte ni kDrive ; un fichier déjà absent de la sauvegarde est oublié, sans
  erreur. Le Check manuel parcourt, lui, la sauvegarde réelle.
- Plus de 20 % de la sauvegarde : rien n'est déplacé, une ligne Warning
  renvoie au Clean up manuel.
- Une ligne du bilan de fin par sauvegarde nettoyée (fichiers, taille).

## 16. 1.3.17 — index de Search pour les documents et l'audio

- Les documents (PDF, EPUB) et les transcriptions des enregistrements ont,
  comme les notes, leur index en 8 petits fichiers par type (version 2) :
  un fichier source inchangé n'est pas relu (17,6 s mesurées pour 49
  documents avant).
- L'index garde aussi le texte « plié » (sans accents ni majuscules) : il
  n'est plus recalculé à chaque chargement ; le chargement rend la main à
  l'écran entre deux paquets.

## 17. 1.3.18 — mémoire des copies et nettoyage

- La mémoire des copies (ce que le plugin a copié) gardait des milliers
  d'entrées de fichiers disparus de la tablette ET de la sauvegarde
  (déplacés en 1.2, supprimés, nettoyés) : le nettoyage de « Do all » les
  comptait (43 %), le garde-fou des 20 % a bloqué, rien n'a bougé.
- Désormais : chaque candidat est d'abord cherché dans la sauvegarde ; un
  fantôme est oublié (sans erreur). Plus de 300 candidats : la carte est
  parcourue (≈ 8 s) et la mémoire assainie ; pour kDrive, rien n'est fait et
  un Warning demande un Check à la main une fois. Le Check manuel assainit
  aussi la mémoire.
- Search : un seul chargement à la fois des documents et enregistrements
  (trois tournaient en même temps).
