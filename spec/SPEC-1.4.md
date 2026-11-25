# SuperIndex 1.4 — recentrage sur les notes et l'audio

Décisions du 23 nov. 2026, après une revue complète du code. Le vrai besoin :
les `.note` et les enregistrements. Moins de fonctions, moins de bugs.

## Retiré

- **PDF des pages d'une note** (et son découpage en parties). Les PNG
  restent. Les PDF déjà écrits restent dans le dossier d'export ; l'index les
  signale « made up to 1.3, no longer updated ».
- **Lecture des PDF et EPUB** (OCR 4 du PDF entier, PDF manuscrits ✍, texte
  des EPUB). Les sauvegardes copient toujours ces fichiers. Search trouve
  toujours le texte des documents déjà lus (doctext/ + index), le lecteur ouvre
  leur `.md`, la sauvegarde du cache les garde.
- **Import de SuperExport** et **déplacement vers la disposition 1.2** (faits),
  nettoyage 1.1.4 (fait).
- **Insert dans la note ouverte** (le lecteur garde Copy).

## Corrigé (revue complète)

- Search : un rechargement demandé pendant un chargement ne fait plus perdre
  les enregistrements et documents.
- Mémoire des copies : un fantôme (ni sur la tablette, ni dans la
  sauvegarde) n'est oublié que d'après une liste complète, sur la carte du
  plugin, toujours présente à la fin ; aussi dans la vérification des copies.
- Rebuild et sujets audio : jamais pendant un export (et inversement) ; les
  fichiers réécrits partent dans un paquet de changements.
- Lecteur : Copy prend la section affichée (la première page en haut d'une
  note), jamais tout le document par défaut.
- Copie complète d'un `.md` impossible à écrire : le `.md` n'est pas écrit
  non plus (rien de perdu).
- Clés Mistral : un fichier abîmé n'est jamais pris pour « aucune clé » ;
  « Start again » n'agit que sur un fichier réellement abîmé (gardé en `.bad`).
- Modèle de `.md` : les lignes vides du corps (code, tableaux) sont gardées.
- Textes : « Import backup » est dans Backups → Plugin cache backup.

## Méthode (après les régressions de 1.3.x)

- Une revue indépendante complète avant chaque build ; un build par version.
- Prochaines étapes, chacune testée sur la tablette avant la suivante :
  tests de bout en bout (fausse tablette, faux kDrive) ; un seul module pour
  les fichiers d'état ; un seul moteur de sauvegarde (carte et kDrive) ;
  découpage de exportJob.ts et App.tsx.

## Tests de la couche fichiers (après la 1.4.0)

`src/native/testing/fakeDevice.ts` : un faux module natif (fichiers en
mémoire, carte SD, lecture qui échoue, carte retirée), pour faire tourner le
vrai code. Tests dans `src/native/__tests__/` :

- fichiers d'état (lecture ratée ≠ vide, fichier abîmé repris de sa copie) ;
- réglages (restaurés après réinstallation, bloqués jusqu'à confirmation,
  illisibles jamais réécrits) ;
- clés Mistral (fichier abîmé, « Start again » ne touche jamais un fichier
  sain, clé refusée comme nom) ;
- sauvegarde du cache (celle d'une autre installation jamais écrasée avant
  import, rien de réécrit sans changement) ;
- nettoyage de la carte (seulement ce que le plugin a copié, fantômes,
  carte retirée, fichier revenu laissé en place, corbeille vidée).

Vérifiés en réintroduisant deux anciens bugs : les tests échouent.

## 1.4.1 — une page enregistrée n'est plus repayée

- Avant chaque recherche des notes modifiées, le plugin enregistre la note
  ouverte (pour ne pas rater des traits non sauvegardés). La tablette réécrit
  alors la page affichée ailleurs dans le fichier : nouvelle adresse, donc la
  page semblait modifiée, et elle était redessinée et renvoyée (payée) à
  Mistral à chaque Do all. Preuve : images identiques octet par octet.
- Désormais, une page dont seule l'adresse a changé est redessinée et
  comparée à son image précédente (natif `sameFiles`) ; identique : son
  image n'est pas réécrite, sa transcription est reprise, rien n'est envoyé.
- L'image précédente n'est retenue que si elle est telle que le dernier
  export réussi l'a laissée : même dossier et réglages, date du fichier pas
  plus récente que son enregistrement (un export arrêté après avoir écrit une
  NOUVELLE image ne la fait pas prendre pour l'ancienne).
- Reste (temps, pas argent) : la note ouverte est encore relue à chaque
  Do all.

## 1.4.2 — dossier de sauvegarde caché

- Le nom du dossier de sauvegarde (carte SD, kDrive) peut commencer par un point : `.Supernote-Backup` est caché dans l'explorateur de la tablette, ses notes ne sont plus ouvertes par erreur.

## 1.4.3 — navigateur de fichiers dans la recherche

- La fenêtre Search a un bouton 📁 (dans la barre, et à côté du champ dans la fenêtre pleine) : un petit navigateur de fichiers en lecture seule, sur le modèle du sélecteur de dossiers des réglages. Racines en chips : stockage interne, carte SD et clés USB (les volumes détectés). Rien n'est créé ni modifié ; seuls les noms de fichiers sont lus.
- Il liste les dossiers et les fichiers `.md` / `.txt` — les seuls que la tablette ne peut pas ouvrir. Toucher un fichier l'ouvre dans le lecteur, en entier, depuis sa première page, sans mots surlignés. « Files » revient au navigateur (là où on était), « Results » aux résultats ; le bouton « Open p. N » n'apparaît pas (pas de note derrière un fichier).
- Les chemins exclus ne sont pas filtrés ici : ouvrir un fichier est un choix de l'utilisateur, comme dans l'explorateur de la tablette. Le plugin ne lit jamais leur contenu en arrière-plan (règle 2 inchangée : jamais lu/envoyé/exporté par l'export automatique).
- `fileDocKind()` (`src/core/docs/docs.ts`) est désormais la seule définition des extensions lisibles (.md, .txt) : utilisée par le lecteur (`loadReaderDoc`), la recherche de noms et le navigateur.
