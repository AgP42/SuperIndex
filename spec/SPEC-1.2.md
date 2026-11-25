# SuperIndex 1.2 — documents, nouveau dossier d'export, lecteur

Décisions du 22 nov. 2026. Complète `SPEC-1.0.md`.

## 1. Audio

- Morceaux envoyés à Voxtral : **40 min** au plus (30 min ≈ 33 000 tokens, limite
  65 536 ; la coupure a été vue à 60 min). Les fichiers DJI de 30,5 min partent en un
  seul morceau.
- **Les transcripts audio sont des sources**, comme les notes : ils sont écrits dans
  `Note/Audio/` sur la tablette, à plat, **non réglable**, nommés
  `AAAA-MM-JJ_HHMM_Voxtral.md`. Search et le lecteur pointent sur eux.
- L'export en garde une copie dans `EXPORT_FULL/Notes/Audio/`.
- Pas de rangement par mois : à plat.

## 2. Dossier d'export

Un seul dossier racine, **réglable** (par défaut `EXPORT/SuperIndex/`) :

```
SuperIndex/
  EXPORT_INDEX.md           index pour Copilot (notes, documents, enregistrements)
  README_COPILOT.md         mode d'emploi pour Copilot
  EXPORT_FULL/
    Notes/                  l'arborescence de Note/ (Note/Pro/X.note → Notes/Pro/X/…)
      Audio/                copies des transcripts audio
    Documents/              l'arborescence de Document/ (PDF, EPUB)
  EXPORT_CHANGES/
    2026-11-22_1935/        un paquet par export, comme avant
```

- Le dossier des paquets n'est plus réglable : il est dans la racine.
- Il n'est jamais copié sur la carte SD ni sur kDrive.
- **Passage à cette structure** : l'onglet Export affiche « Move the export to the
  new layout first » avec un bouton **Move now** ; les exports restent bloqués
  tant que ce n'est pas fait.
  - Les dossiers déjà exportés sont **déplacés** (renommés), pas réécrits ; rien
    n'est renvoyé à Mistral.
  - Les transcripts audio passent dans `Note/Audio/` et dans la copie d'export.
  - Les anciens paquets passent dans `EXPORT_CHANGES/`.
  - La mémoire des exports est mise à jour.
  - Les sauvegardes verront des fichiers « nouveaux » (nouveaux chemins) : ils
    seront recopiés une fois sur la carte et kDrive. Les anciens restent (rien
    n'est jamais effacé d'une sauvegarde).
  - La copie OneDrive de Copilot est à refaire une fois depuis `EXPORT_FULL`.

## 3. Documents

- L'arbre « Which notes and documents » montre aussi les `.pdf` et `.epub`. Décoché =
  exclu entièrement, comme une note.
- Réglage « Export documents » (oui/non, **non par défaut** : `Document/` peut
  contenir des livres entiers).
- Un document est nouveau ou modifié selon sa taille et sa date.
- **PDF** → Mistral OCR 4 :
  - le fichier est envoyé directement à `/v1/ocr` (base64 en flux depuis le natif),
    50 pages par requête ; rien n'est stocké chez Mistral ;
  - le texte est gardé dans la mémoire du plugin avec la taille et la date du
    fichier : un PDF inchangé n'est jamais renvoyé ;
  - un PDF de plus de N pages (réglable, 50 par défaut) attend ton accord : il
    s'affiche dans le bloc « Notes & documents » avec son coût estimé et un bouton
    pour l'envoyer.
- **EPUB** → texte extrait sur la tablette (zip, ordre du livre), sans réseau ni
  coût. Un EPUB protégé (DRM) est signalé et passé.
- Sortie : `EXPORT_FULL/Documents/<arbo>/<Doc>/<Doc>_Text.md`, avec un en-tête
  propre aux documents (titre, chemin, type, dernière modification, pages ou
  chapitres, moteur) et une section par page (PDF) ou par chapitre (EPUB).
- Search trouve le texte des documents (📄, « p. N » ou « ch. N ») ; un résultat
  ouvre le lecteur à la page ou au chapitre.
- `EXPORT_INDEX.md` a une section « Documents », `README_COPILOT.md` décrit
  `EXPORT_FULL/`.

## 4. Lecteur

- Sauts de ligne gardés (deux espaces ou `\` en fin de ligne), blocs de code
  ```…``` en police fixe, caractères échappés (`\#`) affichés tels quels.
- Bouton ☰ : table des matières (titres de niveau 1 à 3), un tap y saute.
- Un résultat de texte (note, document, enregistrement) ouvre le lecteur au bon
  endroit.
- Un nom de fichier `.md` ou `.txt` trouvé dans Search s'ouvre aussi dans le
  lecteur (la tablette ne sait pas les ouvrir), par exemple les transcripts de
  `Note/Audio/`.

## 5. Découpage

1. Voxtral 40 min.
2. Chemins de l'export (module pur testé) ; réglages ; paquets dans la racine.
3. Audio dans `Note/Audio/` + copie d'export.
4. Outil de passage à la nouvelle structure.
5. Documents : natif (pages d'un PDF, texte d'un EPUB, OCR), scan, export, recherche.
6. Lecteur pour les `.md` / `.txt`.
7. Réglages (schéma), fenêtre, README.
8. Revue de code.
