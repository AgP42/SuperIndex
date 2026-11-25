# SuperExport — spec v0.1 (2026-11-10)

Plugin Supernote (Manta) dédié à l'export : un bouton dans la toolbar exporte
la note ouverte en PDF / TXT / PNG selon des réglages fixés une fois. Seules
les pages (et, au besoin, le nom) se choisissent au moment de l'export.

Remplace le chemin natif : Note → Export & Share → pages → format → options →
Export → fichier imposé dans `EXPORT/<nom>.pdf`, sans rien pouvoir faire
pendant.

## 0. Contraintes de l'API plugin (sn-plugin-lib 0.1.65)

- Aucun accès à l'export natif : le plugin refait l'export lui-même.
- **PDF = images** : chaque page est rendue (`generateNotePng`, ×1 ou ×2,
  fond blanc), puis les PNG sont assemblés en un PDF par le module natif
  (`android.graphics.pdf.PdfDocument`, code repris de l'archive
  `_archive/SuperSearch-1.5.4-with-copilot`, `composePdf`). Pas de vectoriel.
- **TXT** : texte de reconnaissance temps réel stocké dans la note
  (RECOGNTEXT, instantané) quand la note en a ; sinon reconnaissance locale
  (`recognizeElements`, ~15 s / page manuscrite). Dans tous les cas, les
  textes tapés et les titres convertis (types 500/501/502 et 100) sont
  ajoutés (code repris de SuperSearch `typedText.ts`).
- Pas d'INTERNET, aucune permission au-delà du stockage.

## 1. Le bouton « Export » (toolbar, notes uniquement)

Un appui ouvre un **panneau flottant** au-dessus de la note (fenêtre overlay
native, comme le panneau de SuperSearch) : la note reste utilisable dessous,
on peut tourner les pages pour voir ce qu'on va exporter.

Contenu du panneau :

- **Note cible, en titre** : le nom de la note sur laquelle l'export va
  travailler. Mis à jour quand on change de note sous le panneau (relu à
  chaque retour au panneau et juste avant l'export). Si la note ouverte n'est
  pas une note (PDF, rien d'ouvert) : message, bouton Exporter grisé.
- **Pages** : `Toutes` · `Page actuelle (n°)` · `Plage [3-7, 10]`. La page
  actuelle suit la page affichée. Le dernier choix est repris par défaut.
- **Nom** : champ libre « Nom personnalisé ». Vide = le nom par défaut des
  réglages, affiché en grisé dans le champ (`Réunion_2026-11-10_1432`). Le
  même nom sert à tous les formats ; l'extension est ajoutée.
- **Reconnaissance** (seulement si le réglage est « À la demande » ET que la
  note n'a pas de reconnaissance temps réel) : case « Reconnaître l'écriture
  (~N min) », N estimé sur les pages choisies.
- **Résumé** sur une ligne : `PDF + TXT → EXPORT/Pro`.
- Boutons **[Exporter]** · **[⚙ Réglages]** · **[✕]**.

Pendant l'export, le panneau montre la progression (étape, `page 4/12`,
temps restant estimé) et un bouton Stop. À la fin : « Terminé — 2 fichiers
dans EXPORT/Pro », puis le panneau se ferme tout seul (~3 s). En cas
d'erreur, le message reste affiché jusqu'à fermeture. Pas de toasts.

La note cible est figée au lancement : changer de note pendant l'export ne
change pas ce qui est exporté (le titre le rappelle). Un second appui sur le
bouton pendant un export rouvre le panneau sur la progression.

## 2. Réglages (une fois pour toutes)

| Réglage | Choix | Défaut |
|---|---|---|
| Formats | ☐ PDF ☐ TXT ☐ PNG (plusieurs) | PDF + TXT |
| Dossier de destination | sélecteur de dossiers Supernote | `EXPORT` |
| Recréer l'arborescence | `Note/Pro/X` → `<dest>/Pro/X` | non |
| Nom par défaut | modèle à jetons, aperçu en direct | `{note}_{datetime}` |
| Si le fichier existe | Remplacer · Ajouter « (2) » | Ajouter « (2) » |
| Qualité PDF | Standard (×1) · Haute (×2) | Haute |
| Qualité PNG | ×1 · ×2 ; fond blanc · transparent | ×1, blanc |
| Reconnaissance locale (notes sans temps réel) | Toujours · Jamais · À la demande | À la demande |
| TXT : séparateur de pages | `=== Page 3 ===` oui/non | oui |
| TXT : fins de ligne | Windows (CRLF) · Unix (LF) | Windows |

Jetons du nom : `{note}`, `{date}` (2026-11-10), `{time}` (1432),
`{datetime}` (2026-11-10_1432), `{folder}` (dossier de la note), `{pages}`
(`p3-7` ; vide si toutes). Caractères interdits dans un nom de fichier
remplacés par `_`.

PNG : un fichier par page, `<nom>_p03.png`.

TXT sans reconnaissance (réglage « Jamais », ou case décochée) : le fichier
contient les textes tapés et les titres seulement ; une page manuscrite sans
texte porte la ligne `[écriture non reconnue]`.

## 3. Déroulé d'un export

1. Relire la note ouverte, figer chemin et pages ; enregistrer la note
   (`saveCurrentNote`).
2. TXT : texte par page (stocké, ou reconnu si demandé) + texte tapé.
3. PDF / PNG : rendu page par page (une à la fois).
4. Écriture de chaque fichier sous un nom temporaire puis renommage : un
   fichier n'apparaît que complet. Le dossier est créé s'il manque.
5. Stop : rien n'est écrit pour le format en cours ; les fichiers déjà
   terminés restent.

## 4. Garanties

- Ne supprime jamais rien (hors ses fichiers temporaires).
- N'écrit que dans le dossier de destination choisi.
- Aucun réseau.

## 5. Hors périmètre v1

PDF vectoriel, DOCX, documents PDF annotés, plusieurs profils de réglages,
« pages modifiées depuis le dernier export » (demande une mémoire des
exports), nettoyage du dossier d'export.

## 6. Implémentation v0.1.0 (2026-11-10)

- Interface en anglais (comme les autres plugins) ; la marque d'une page non
  reconnue dans le TXT est `[handwriting not recognized]`.
- Sélecteur de dossier propre au plugin (liste des dossiers, « Use this
  folder », création d'un dossier ; carte SD si présente).
- PDF : chaque page fait 6,4 in de large (l'écran de la Manta), ×1 ou ×2
  ne change que la netteté. Images décodées en RGB_565 ; si la mémoire
  manque, message « choose Standard PDF quality ».
- PDF et PNG partagent le même rendu quand ils ont la même qualité et un
  fond blanc.
- « Page actuelle » : `getCurrentPageNum` lu comme 0-based (appris comme
  dans SuperSearch si l'appareil prouve le contraire) — à vérifier sur la
  Manta : le panneau affiche le n° de page qu'il va exporter.
- Fichiers : `Panel.tsx` (panneau), `App.tsx` (réglages),
  `src/native/exportJob.ts` (l'export), `src/core/export/` (noms, TXT,
  testés), natif `SuperExportOverlayModule.kt` (fenêtre, `composePdf`,
  `copyFile`, `fileExists`, `deleteFile`).

## 7. v0.2.0 – v0.3.0 (2026-11-10)

- v0.2.0 : un export partiel porte toujours sa plage dans le nom ;
  `README_COPILOT.md` écrit par un bouton ; « Clean-up export folder » garde
  l'export le plus récent par note + format + dossier + plage (sans regarder
  le nombre de pages), permission FILE:DELETE demandée au premier usage.
- v0.3.0 : **Batch export** (Settings → « Batch export… ») : un dossier de
  notes (sous-dossiers compris), la liste avec l'état de chaque note (jamais
  exportée / modifiée / à jour), les modifiées et nouvelles cochées par
  défaut, toutes les pages, mêmes réglages. « Modifiée » = signature de la
  note (adresses des pages dans le pied du .note, `noteStamps`) différente
  de celle du dernier export complet, mémorisée dans `exported.json` (dossier
  privé) ; sans signature, la date du fichier. Les exports partiels ne sont
  pas mémorisés. Reconnaissance locale seulement si le réglage est
  « Always ». Une note en échec n'arrête pas le lot ; Stop garde les notes
  finies. Les rendus temporaires sont effacés après chaque note.
- v0.3.1 : choix des notes en arborescence repliable. La case d'un dossier
  coche/décoche toutes les notes dedans, sous-dossiers compris (état partiel
  « – ») ; chaque note ou sous-dossier reste modifiable. Chaque note affiche
  son état (new / changed / up to date) et la date de son dernier export
  complet (« never exported » sinon).
- v0.3.2 (2026-11-13) : la tablette a gelé (force restart) pendant le PDF
  d'une note de 106 pages (×2) dans un lot ; ce PDF n'avait jamais abouti
  (10/11, 12/11, 13/11 : TXT seul). Cause probable : `PdfDocument` garde tout
  le document en mémoire jusqu'à `writeTo`. Remplacé par `StreamingPdf.kt` :
  PDF écrit au fil de l'eau, page décodée par bandes de 128 lignes
  (`BitmapRegionDecoder`), niveaux de gris 8 bits, Flate + prédicteur PNG
  « Up », sans perte (format vérifié avec poppler sur un équivalent Python).
  Journal `SuperExport-log.txt` dans le dossier d'export (étapes, durées,
  mémoire libre ; remis à zéro au-delà de 2 Mo). Délai max : 120 s par rendu
  de page, 60 s par `getElements` ; sans réponse, le lot s'arrête.
- v0.3.3 (2026-11-13) : l'assemblage de la 0.3.2 durait > 10 min pour 152
  pages : `BitmapRegionDecoder` sur un PNG redécode depuis le haut à chaque
  bande (~20 décodages complets par page). Désormais : un PNG sans
  transparence est recopié tel quel dans le PDF (données IDAT + prédicteur
  PNG, aucun décodage ; vérifié avec poppler pour gris, RVB, palette) ;
  sinon un seul décodage par page. Le PDF se construit pendant le rendu
  (`pdfOpen` / `pdfAdd` / `pdfClose`, un thread natif) et chaque image
  temporaire est effacée dès qu'elle est ajoutée. Mesures : rendu ×2 ~2 s par
  page, lecture TXT ~0,4 s par page. Étapes affichées « Pass 1/2 · Text »,
  « Pass 2/2 · PDF ». Journal : une ligne mémoire toutes les 25 pages (une
  ligne coûtait ~2 s).
- v0.3.4 (2026-11-14) :
  - Lot suivi dans le **panneau flottant** (plus dans le plein écran) :
    « Export N notes » ferme le plein écran et ouvre le panneau, qui liste
    chaque note : « Done · durée », barre de progression pour celle en
    cours, « Waiting » pour les suivantes, « Failed » + raison.
  - Le panneau ne se ferme plus tout seul : il affiche le résultat avec
    « New export » et « Close ».
  - Clean-up : supprime aussi les `.tmp-write` abandonnés (jamais pendant un
    export en cours).
  - ×2 : les rendus de `generateNotePng` ont un canal alpha (la recopie
    directe ne s'applique pas) ; conversion en gris par blocs de 32 lignes,
    sans division, Flate niveau 3 (≈ 2× plus rapide que 6, +15 % de taille).
- v0.3.5 (2026-11-14) : plages de pages `3-7; 9; 11-14`, `13-end` (aussi
  `13-`, `fin`, `last`, `end` seul = dernière page), espaces autour du tiret
  acceptés. Lot : confirmation si des notes « up to date » sont cochées
  (tout exporter / seulement modifiées et nouvelles / annuler). Panneau : ⚙
  en icône dans la barre du haut ; bouton « Batch export… » qui ouvre
  directement le choix des notes.
- v0.3.6 (2026-11-14) : réglage PDF « Maximum file size » (aucune limite,
  2, 5, 10, 20, 25 Mo). Chaque page est préparée avant d'être écrite ; si
  elle ferait dépasser la limite, la partie est fermée et une nouvelle
  commence. Noms : `<nom>_part1_p1-37.pdf`, `<nom>_part2_p38-90.pdf` (pages
  de la note) ; sans découpe, `<nom>.pdf`. Une page plus grosse que la limite
  a sa propre partie. Clean-up : les parties d'un même export forment une
  unité. README Copilot : explique les parties. Le TXT n'est pas découpé.
- v0.3.7 (2026-11-14) : **parties PDF inchangées conservées**. Le plugin
  retient, par note, les parties de son dernier export PDF complet avec leurs
  pages (PAGEID + rev = adresse du contenu dans le .note, qui ne bouge que
  si la page est réécrite). À l'export suivant de toute la note, une partie
  aux mêmes pages, même position, même numéro, mêmes réglages (dossier,
  qualité, limite) et dont le fichier existe est gardée telle quelle : ni
  rendu, ni réécriture, nom et date inchangés. Le reste est réexporté (une
  page insérée au milieu renumérote et réécrit la suite : accepté). Filet :
  une partie réécrite identique octet pour octet (SHA-256) à l'ancienne au
  même endroit → le nouveau fichier est supprimé, l'ancien reste.
  Décisions : noms datés conservés (b) ; avec une limite, les noms ont
  toujours `_partN` (même une seule partie) ; TXT inchangé (réécrit à chaque
  export). `EXPORT_INDEX.md` (racine du dossier d'export) : fichiers PDF
  courants par note, « Changed in the last export », « Replaced ». Clean-up :
  ne supprime jamais une partie courante. README Copilot : renvoie à
  l'index. Exports d'une plage ou avec un nom personnalisé : export simple,
  rien n'est mémorisé.
