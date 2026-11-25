# SuperIndex 1.0 — spécification

SuperIndex remplace SuperExport. Il garde son moteur (rendu des pages, Mistral,
paquets de changements, sauvegardes) et simplifie tout le reste. Les specs de
SuperExport sont dans `spec/superexport/`.

## Principes

- **Un seul export** : « Export new & modified ». Plus d'export de la note
  ouverte, de pages, de plages ni de batch.
- **Noms fixes** : `<Note>/<Note>_Mistral.md`, `<Note>/pages/<Note>_p001.png`,
  `<Note>/pages/<Note>.pdf`. Chaque export remplace la version précédente.
  L'historique est dans les paquets de changements et dans kDrive.
- **Dates dans le contenu** : l'en-tête du `.md` donne `note` (chemin sur la
  tablette), `note_modified` (dernière modification de la note) et
  `exported_at`.
- **Que du Markdown** : plus de `.txt` (ni `_Mistral.txt`, ni
  `_SupernoteOCR.txt`). Le plugin a son lecteur de `.md`.
- **Privé = local** : une note ou un dossier décoché dans « Notes exported »
  n'est jamais envoyé à Mistral ni écrit dans le dossier d'export. La tablette
  lit quand même ses pages, et Search les trouve (🔒).

## Lecture par la tablette

À chaque export, pour toutes les notes changées (exportées et privées) :

1. le texte de chaque page est repris de la mémoire du plugin si l'encre n'a
   pas changé (clé `PAGEID@rev`) ;
2. sinon le texte « temps réel » stocké dans la note, ou rien pour une page
   vide ;
3. sinon la reconnaissance de la tablette (~15 s par page), dans la limite de
   **5 minutes par export**. Les pages restantes sont lues aux exports
   suivants. Pour une note exportée, une page déjà lue par Mistral n'est pas
   reconnue.

Ce texte sert d'indice à Mistral, repère les pages vides (jamais envoyées),
remplace Mistral en cas d'échec, et alimente Search. Il est gardé dans
`<plugin>/localtext/` et inclus dans la sauvegarde du cache.

Une note privée est relue quand sa signature change, ou tant que toutes ses
pages n'ont pas été lues.

## Search et lecteur

- Search cherche dans les transcripts Mistral, puis dans le texte de la
  tablette pour les pages que Mistral n'a pas lues (notes privées comprises),
  et dans les noms de fichiers et dossiers.
- Toucher un résultat de texte ouvre le **lecteur** : le `.md` du dossier
  d'export (ou, pour une note privée, le texte de la tablette), ouvert à la
  page trouvée, les mots cherchés en gras souligné, ▲ ▼ pour tourner un écran,
  « Open p. N » pour ouvrir la note elle-même.

## Réglages

| Catégorie | Contenu |
|---|---|
| Notes exported | Arborescence Note/ + Document/ à cocher (décoché = privé) |
| Transcript & images | Mistral (oui/non, modèle, clé, prompt, glossaire), PNG, PDF + découpe |
| Export folder | Dossier d'export, paquets de changements |
| Backup | Cache, carte SD, kDrive, dossiers sauvegardés |
| Tools | Import depuis SuperExport, README Copilot, nettoyage |
| Display | Taille du texte |

Figés : PDF ×2 en gris, PNG ×1 fond blanc, arborescence des notes recréée.

## Reprise de SuperExport

Une fois (Tools → Import SuperExport's memory, proposé aussi dans l'onglet
Export tant que la mémoire est vide) : le backup de SuperExport
(`MyStyle/Plugins/SuperExport/backup`) est importé — transcripts, journal des
exports, réglages, mémoire des copies SD et kDrive — ainsi que `prompt.md` et
`glossary.txt`. La clé Mistral et le mot de passe kDrive sont à saisir de
nouveau. La copie SD garde le dossier `SuperExport-Backup` pour ne rien
recopier.

## Suite

- 1.1 : les enregistrements audio (Voxtral), avec la sortie commune.
- 1.2 : les documents (PDF par Mistral OCR, EPUB en local).
