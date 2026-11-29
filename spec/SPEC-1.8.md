# SuperIndex 1.8 — les réglages en six catégories

Suite de la 1.7 (voir l'artefact « SuperIndex 1.6 UX », section réglages, et les retours du 25 nov. 2026).

## Écran

Au style natif des anciennes versions (celui des réglages de la tablette) : en-tête « ✕ · SuperIndex Settings · Window › », une colonne de catégories à gauche (la catégorie ouverte est encadrée, jamais noircie ; ✓ quand c'est réglé, ⚠ quand il manque une clé Mistral), à droite les pages de la catégorie l'une sous l'autre. Le schéma de l'accueil disparaît, avec son bouton « Do all ».

| Catégorie | Contenu |
|---|---|
| Notes | Notes et dossiers inclus, images des pages, transcription Mistral (modèle, glossaire, instructions) |
| Recordings | Sources, préparation, transcription (modèle, langue, intervenants, glossaire audio) |
| Page layout (.md) | Construction des `.md` des notes et des enregistrements (champs, retours à la ligne, titres, modèles, Rebuild, sujets) |
| Export & backups | Dossier d'export, nettoyage de l'export, sauvegarde du plugin, carte SD, kDrive (la copie), dossiers sauvegardés, Check et corbeille |
| PC Pro & Copilot | Paquet de changements, copie PC (dossier, chemin Windows), README pour Copilot |
| Accounts | Clés Mistral, compte kDrive (connexion), taille du texte |

L'avertissement « ⚠ Check these settings / They are right » s'affiche en haut de chaque catégorie tant qu'il n'est pas confirmé.

## Autres changements

- « Copy to SD card now » et « Upload now » disparaissent : Do all copie et envoie ; « Check » reste (il compare, puis propose d'envoyer ce qui manque).
- Les éditeurs de textes (glossaires, instructions) n'ont plus que « Save » et « PC copy › », qui déplie l'échange avec la copie MyStyle (pour les modifier sur le PC).
- Prix en € partout (rapport de fin compris ; les tarifs de Voxtral sont en $, convertis approximativement).
- Exemples en anglais (Meeting, Report…).
- La sauvegarde du plugin est cochée par défaut (nouvelles installations) : c'est elle qui évite de repayer des pages après une réinstallation.
- 1.7.1 inclus : le paquet de changements fusionne une même modification répétée (une section, pas une par sauvegarde), et le `.bat` en attente suit tout de suite un changement des réglages du PC.

## 1.8.1

- Les champs de texte des réglages (dossier copié sur le PC, son chemin Windows) ont un bouton « Paste » (le presse-papiers de la tablette) ; le chemin du PC peut aussi être lu, par « From file », dans `MyStyle/Plugins/SuperIndex/pc-folder.txt` (sa première ligne), déposé depuis le PC par USB. Taper un long chemin au stylet est pénible.

## 1.8.2

- Les modèles `.md` (`template-notes.md`, `template-audio.md`) ont « Import from MyStyle » : le fichier tel qu'il est maintenant (déposé depuis le PC). L'éditeur ne le lisait qu'à son ouverture, et une catégorie reste ouverte depuis la 1.8.
- Voxtral reçoit le glossaire audio seul quand il contient des termes. Le glossaire des notes, écrit pour l'écriture manuscrite (« People: a, b… », « qd = quand »), donnait à Voxtral ses étiquettes (« People », « Topics ») au lieu des noms ; il ne sert plus qu'en l'absence de glossaire audio.

## 1.8.3

- Une ligne de modèle `.md` dont tous les champs sont vides disparaît (« Handwritten notes taken during it: » sans note liée).
- Un titre de la vue d'ensemble sans rien dessous disparaît (Mistral écrit « ### Decisions » même quand rien n'a été décidé). Appliqué à la construction du `.md` : « Rebuild every .md of the recordings » nettoie les transcripts déjà écrits, sans appel à Mistral.
