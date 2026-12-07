# SuperIndex 1.13 — Manage transcripts

## Pourquoi

Relancer Voxtral, supprimer un vieux vocal ou relire une note était caché (bouton ⧉ du lecteur) ou impossible. Une catégorie de plus dans Settings : **Manage transcripts**, avec deux pages.

## Notes

- Une ligne par note lue par Mistral (fichiers `transcripts/*.json`), rangées par dossier : pages lues, corrigées à la main, date de la dernière lecture, coût approximatif (une lecture par page, modèle et texte ; une page seulement réenregistrée par la tablette n'est comptée qu'une fois ; les pages blanches sont gratuites). Total en haut.
- État : sur la tablette, plus sur la tablette, introuvable, privée. Une note privée n'a aucune action et aucun texte n'est montré.
- **Transcribe again…** (note sur la tablette, Mistral activé, pas d'export en cours) : confirmation avec le modèle actuel, le nombre de pages et le coût estimé. Les pages corrigées à la main sont exclues, sauf si on coche « Also the N pages corrected by hand » (la correction est perdue).
  - Ce qui est enregistré : `redo` dans le fichier de cache de la note (`core/mistral/redo.ts`), dans la même écriture que les lectures. Au premier export, il devient la liste des PAGEID à envoyer. Chaque page lue (ou blanche, ou abandonnée après deux coupures) en sort dans la même écriture que sa nouvelle lecture. Après un Stop, seules les pages restantes partent : jamais une page payée deux fois.
  - Une page en attente n'est pas re-clée (`previousImage`) : elle est envoyée. L'ancienne entrée n'est pas supprimée par la relance elle-même (elle l'est seulement si un autre modèle relit, comme avant).
  - `redo-notes.json` marque la note pour que Do all la compte comme modifiée (`batchScan`), seulement si Mistral est activé. La marque part quand `redo` est fini, après l'écriture du cache. Perdue, elle ne coûte rien.
  - **Cancel reading again** : retire `redo` et la marque ; les pages déjà relues gardent leur nouvelle lecture.
  - L'import d'une sauvegarde garde un `redo` en cours.

## Recordings

- Tous les enregistrements connus : état (transcribed, nothing heard, failed, to transcribe, deleted), durée, note liée, taille de l'audio gardé par le plugin (`.aac` sur la carte SD ou dans son dossier). En haut : la place totale.
- Actions, chacune avec confirmation :
  - **Transcribe again** (audio présent) : renvoyé à Voxtral au prochain Do all, coût estimé affiché. Marche aussi pour « nothing heard », « failed » et « deleted ». Un transcript existant est supprimé d'abord (comme « Transcribe again » du lecteur).
  - **Delete the audio** : le `.aac` part, le transcript reste ; plus de relance possible. Un enregistrement pas encore transcrit devient « deleted ».
  - **Delete for good** : comme le bouton de « To check » (1.12.4).
- **Audio no recording uses** : les fichiers audio des dossiers du plugin (carte SD `SuperIndex-Audio/<mois>/`, `audio/` du plugin) qu'aucun enregistrement n'utilise ; supprimables un par un. Jamais un original du micro ; les originaux copiés à côté du `.aac` (« .aac and originals ») comptent comme utilisés.

## Relecture de la 1.13.0

- Une page à relire qui échoue (refus, coupure, rendu impossible) garde sa lecture d'avant dans le `.md`, et n'est essayée que deux fois (`redo.tries`) : chaque essai a pu être payé, et la note ne reste pas « modifiée » pour toujours.
- Une page corrigée à la main l'est sous n'importe laquelle de ses clés (la tablette réenregistre la page) ; le re-clé de la 1.4.1 garde aussi `orig`. Elle n'est donc pas relue sans la case cochée, et le compte « corrected » est juste.
- « Transcribe again » refusé si une relecture est déjà en cours (les pages déjà relues ne repartent pas). « Cancel reading again » possible aussi pour une note déplacée, privée ou introuvable.
- Les actions audio sont refusées pendant un export (Do all réécrit les enregistrements et prépare ses `.aac`). Une suppression qui échoue le dit.
- Les originaux copiés à côté du `.aac` restent « utilisés » même après la suppression de l'audio ou de l'enregistrement : ils peuvent être la dernière copie.
- La confirmation de « Delete the audio » d'un enregistrement pas encore transcrit dit qu'il ne le sera jamais.

## 1.13.1

### Une note déplacée ou renommée n'est plus repayée

Les lectures Mistral sont rangées par chemin de note (`transcripts/<fnv(chemin)>.json`). À son nouveau chemin, une note n'en avait aucune : Do all repayait toutes ses pages (Project_A, 133 pages, en 1.11).

Maintenant, avant le passage texte d'une note (Mistral activé), `adoptReadings` (`src/native/adoptReadings.ts`) cherche chaque page sans lecture dans les lectures des autres notes, par sa clé exacte `PAGEID@rev` (la même page, la même encre). Trouvée : la lecture est copiée telle quelle (texte, correction à la main `orig`, date `mod`, et la marque « coupée deux fois »). Le journal le dit (« N page reading(s) taken from … (moved or renamed): not sent again »).

- Rien n'est supprimé à l'ancien endroit.
- Une note privée n'est jamais lue ni remplie.
- Une page écrite depuis le déplacement (autre `@rev`) est relue et payée, comme toute page changée.
- Une note dupliquée profite aussi des lectures de l'original (mêmes PAGEID, même encre).
- Index des clés construit une fois par Do all, seulement si une note a des pages sans lecture, puis tenu à jour à chaque écriture des lectures : une note et sa copie lues dans le même Do all ne paient qu'une fois. Toutes les notes qui ont la clé sont essayées.
- Une page seulement « coupée deux fois » ailleurs (sans lecture) n'est pas reprise : elle peut être réessayée.
- Risque connu, faible : `rev` est l'adresse de la page dans le fichier. Deux copies d'une note modifiées chacune de leur côté pourraient en théorie avoir la même page à la même adresse avec une encre différente ; la lecture reprise serait alors celle de l'autre copie.

### Le cache enregistré toutes les 10 pages

Le passage Mistral écrit le cache de la note toutes les 10 pages lues (`SAVE_EVERY`), plus à la fin et au Stop comme avant. Un plugin tué au milieu ne perd que les dernières pages (au plus 10, plus les 3 en cours). La liste des pages à relire (`redo`) est dans le même objet : elle reste juste.

### Pas fait

- « Forget » d'une note disparue : son cache reste (il sert maintenant si la note réapparaît ailleurs).

## 1.13.2 — des fiches, et les actions qui manquaient

Retour de l'utilisateur sur la 1.13.1 : une liste de boutons ne suffit pas. Il faut lire, supprimer, exclure, et pour l'audio tout ce qu'offre la fenêtre flottante.

### Le principe

Dans les deux pages, une ligne touchée ouvre sa fiche (▾) ; une autre la referme. Chaque action payante ou destructive demande confirmation.

### Notes

- **Read** : le `.md` de la note dans le lecteur, en grand, avec les corrections (comme la recherche). Le texte de la tablette si Mistral ne l'a pas lue.
- **Transcribe again…** : comme en 1.13.0.
- **Delete…** (décision de l'utilisateur : tout effacer, relu au Do all) : l'export (`.md`, images, PDF) est supprimé, au PC aussi (paquet de changements), la note est oubliée de la mémoire d'export ; les lectures Mistral sont effacées, corrections comprises (et leur copie dans la sauvegarde du plugin, sinon un Import les ramènerait). Le cache devient `{pages: {}, fresh: true, redo: {corrected: true}}` et la note est marquée : le prochain Do all la relit en entière (payant, coût estimé dans la confirmation). `fresh` empêche de reprendre les lectures d'une autre note (1.13.1) ; il part quand la note a été relue sans échec ni Stop.
- **Delete and exclude…** (décision : lectures effacées) : la note est décochée dans « Which notes » d'abord (plus rien ne la lit), puis son export est supprimé (PC compris), ses lectures Mistral et la lecture de la tablette sont effacées (avec leurs copies dans la sauvegarde du plugin) et retirées de la recherche, où seul son nom reste. Les sauvegardes SD et kDrive en gardent une copie dans leur corbeille `_Deleted` jusqu'à ce qu'on la vide. Recochée plus tard, la note est relue en entier (payant).
- **Include again** pour une note privée qui a encore des lectures (exclue avant la 1.13.2) ; une note sous un dossier privé : le dire, changer le dossier dans « Which notes ».
- **Delete its readings…** pour une note qui n'est plus sur la tablette (son export est déjà supprimé par Do all depuis la 1.11.2). La confirmation conseille de lancer Do all d'abord si elle a été déplacée : sa nouvelle place reprend ces lectures.
- Le code qui supprime l'export d'une note (`removeNoteExports`, `goneNotes.ts`) est le même pour les notes disparues et pour ces actions.

### Recordings : une seule fiche

`src/ui/audio/RecordingSheet.tsx`, utilisée par la fenêtre flottante (Export → Recordings) et par Manage transcripts : **Read** (lecteur avec corrections et noms des locuteurs), **Note…** (les notes tamponnées autour) et **No note**, **OK** pour une boucle de Voxtral, **Transcribe again…**, **Delete the audio…**, **Delete for good…**. Dans la fenêtre flottante, « To check » montre sa fiche ouverte ; les autres s'ouvrent en les touchant.

### Pas fait (non choisi)

Relire une seule page, filtre et tri, nettoyage de l'export quand on décoche une note dans « Which notes ».

### Relecture de la 1.13.2

- La fiche d'un enregistrement vérifie que l'audio du plugin est vraiment là (`hasOwnAudio`) avant de proposer « Transcribe again » et « Delete the audio » ; « Delete the audio » refuse quand le plugin ne garde aucun audio de l'enregistrement (envoyé tel quel depuis le micro, ou déjà supprimé).
- « Delete and exclude » et « Include again » partent des réglages actuels, et rien n'est supprimé si l'exclusion n'a pas pu être enregistrée (sinon, au redémarrage, la note revenait et était relue et payée).
- La liste des notes se recharge avec les réglages actuels.
- « Delete » écrit d'abord le cache vide (juste après la vérification qu'aucun export ne tourne), puis supprime l'export : un Do all lancé entre-temps trouve déjà le cache vide.
- Le coût estimé d'un Delete compte toutes les pages lues ; « Cancel reading again » n'est plus proposé pour une note dont les lectures ont été effacées.

## 1.13.3 — Lier un enregistrement à n'importe quelle note

Constat (journal du 07/12) : l'enregistrement de 8:31 n'avait aucune note
tamponnée à ±15 min ; « Note… » ne proposait alors que « No note » (8 essais).

- « Note… » propose maintenant trois listes, en une seule lecture des notes :
  1. les notes tamponnées près de l'enregistrement (comme avant) ;
  2. les pages écrites le même jour, d'après l'heure de création contenue dans
     le PAGEID (une par note, la plus proche de l'enregistrement, à 12 h max) ;
  3. « Another note, by its name » : un champ, quelques lettres du nom, et la
     note choisie est liée à sa page créée le plus près de l'enregistrement
     (sinon sa dernière page).
- Les notes privées ne sont jamais lues ni proposées (règle 2).
- Le lien garde le PAGEID de la page : il suit la page si elle change de note.
- La liaison automatique de Do all ne change pas (tampon seul).
- Tests : `writtenCandidates` et `pickedPage` (`core/links.test.ts`).

Relecture 1.13.3 (corrigé avant le build) :
- « Note… » fait sa propre lecture des notes, sans toucher celle que partage un
  Do all en cours (sinon Do all pouvait suivre les liens avec un état ancien) ;
- la recherche par nom liste toutes les notes non privées, même sans rien de lu ;
  une note connue seulement par son .md est liée à sa dernière page ;
- une recherche qui répond après une autre action (Delete, Cancel…) est ignorée.

## 1.13.4 — Le clavier pour « Another note, by its name »

Constat : dans la fenêtre flottante (Export → Recordings), le champ du nom ne
faisait pas venir le clavier : la fenêtre ne prend le stylet/clavier que si on
le lui demande (`panelKeyboard`, comme les corrections du lecteur).
- Toucher le champ demande le clavier ; il est rendu quand la liste des notes
  se ferme (choix, No note, Cancel, autre action, fiche fermée).
- La liste des enregistrements garde les touches quand le clavier est ouvert
  (`keyboardShouldPersistTaps`) : un seul appui suffit pour choisir la note.
