# SuperIndex 1.12 — titres, dates d'écriture, liens

Tout vient du `.note` lui-même, lu sur la tablette : rien de plus n'est envoyé à Mistral. Une note privée n'est jamais lue.

## 1. Ce que le `.note` donne (vérifié sur 00-Tasks, Project_B)

| Info | Où | Remarque |
|---|---|---|
| Création de la page | `PAGEID` (`P` + aaaaMMjjHHmmss, heure locale) | déjà en 1.11 |
| Première écriture, dernière modification | `RECOGNFILE` : zip MyScript iink, `pages/*/meta.json` → `creationDate`, `lastModificationDate` (UTC) | seulement dans les carnets en reconnaissance en temps réel. 00-Tasks p. 2 : créée le 30/10 13:24, écrite le 31/10 18:04, modifiée le 07/11 09:46 |
| Titres | footer `TITLE_<page 4 chiffres><y 4><x 4>` → `TITLELEVEL` (1–4), `TITLERECT` (px) ; le titre est une image | la tablette ne reconnaît pas un titre écrit dans une zone `DISABLE` du modèle (l'en-tête de `Main2`) : 4 titres sur 9 lus dans ToDo, avec des fautes |
| Liens | footer `LINKO_…` → `LINKTYPE`, `LINKFILE` (base64), `LINKFILEID`, `PAGEID`, `OBJPAGE`, `SHOWTEXT`, page de la source (4 premiers chiffres) | voir § 4 |

## 2. Titres de page

- `## Page 7 - To follow / To Do Someday` : le numéro de page, puis le titre.
- **Quelles pages ont un titre** : la tablette (`TITLE_…`). Une page sans titre de la tablette garde `## Page 7`, même si Mistral y a vu un titre.
- **Le texte du titre** : celui déjà dans le titre de la page (une fois mis, il reste), sinon le premier titre (`#`…`######`) de Mistral pour cette page, qui sort alors du texte pour ne pas apparaître deux fois. Sinon, les mots reconnus par la tablette dans le cadre du titre. Sinon `## Page 7`.
- La tablette ne reconnaît pas un titre écrit dans une zone `DISABLE` du modèle (l'en-tête de `Main2`). Dans ToDo, elle n'en lit que 4 sur 9 ; d'où Mistral d'abord.
- Plusieurs titres sur une page : le plus haut placé, au plus petit niveau.
- Le titre retiré sur la tablette : son texte redescend dans la page (`### …`), rien n'est perdu.
- Une correction dans le lecteur garde le titre : il est remis en tête du texte gardé par le plugin.
- Le lecteur, la recherche, les corrections et le Rebuild comprennent `## Page N` suivi ou non d'un titre.

## 3. Dates

Décidé après le test sur ToDo : les dates de la reconnaissance de la tablette (le zip iink) ne sont pas fiables. Quand la tablette réenregistre une page (ce que le plugin lui demande avant un export, pour la note ouverte), elle les remet à l'heure du réenregistrement. Les pages 4, 7 et 8 de ToDo, dont la 7 créée en février, disaient « écrites aujourd'hui à 18:24 ». Elles ne sont donc pas utilisées, et il n'y a pas de « First written ».

`> Page created 2026-10-30 13:24 · Last modified 2026-11-07 09:46 · ⭐ Starred page · Keywords: …`

- **Last modified** : la date de l'Export all où le plugin a vu l'encre de la page changer. Mistral lit une page dont une version plus ancienne (même `PAGEID`, autre encre) a déjà été lue. Un simple réenregistrement (même image) garde la date d'avant.
- Précis au jour de l'Export all, pas à la minute. Une page pas modifiée depuis son premier export n'a pas de « Last modified ». Les pages lues avant la 1.12 n'en ont qu'à leur prochain changement.
- Pas affiché quand c'est le jour même de la création.
- Search `d:` : une page compte pour le jour de sa création ou de son dernier changement, avec la raison (« Created … », « Last modified … »).

## 4. Liens (format Obsidian)

Les quatre types vus dans 00-Tasks :

| Lien Supernote | `LINKTYPE` | Écrit dans le `.md` |
|---|---|---|
| Vers une note | 1, `PAGEID:none` | `[[Project_B_Mistral\|Project_B]]` |
| Vers une page d'une autre note | 0, `PAGEID` de la page cible | `[[Project_B_Mistral#^p24\|Project_B, page 24]]` |
| Vers une page de la même note | 0, même `LINKFILEID` | `[[#^p2\|page 2]]` |
| Vers un site web | 4 | `[https://google.com](https://google.com)` |

- **La note cible** est trouvée par son identifiant (`LINKFILEID` = `FILE_ID` de son en-tête), pas par le chemin enregistré : celui-ci peut être faux. Le lien de la page 1 d'Project_B pointe vers la copie de la carte SD (`/mnt/media_rw/…/Supernote-Backup/…/Project_A.note`) ; par l'identifiant, il mène à `Archive/Project_A.note`. Si l'identifiant est introuvable, le chemin sert de secours ; si les deux échouent, seul le nom est écrit (« Project_B (not found) »).
- **La page cible** est trouvée par son `PAGEID`. Elle suit donc la page déplacée. `OBJPAGE` (1-based) sert de secours.
- **Le repère de page** : `^pN` à la fin de la ligne d'image de chaque page (`![[pages/X_p024.png|400]] ^p24`). Il ne dépend pas du titre. Sans images de pages (réglage « images » éteint), le repère va sur la ligne de marques.
- **Où dans le `.md`** : une ligne `> Links: …` sous la ligne de marques, dans l'ordre de la page (de haut en bas), séparés par ` · `.
- **Le nom du fichier** suffit à Obsidian : le lien reste bon si les dossiers bougent. Deux notes du même nom : le chemin depuis `EXPORT_FULL` (limite connue : il ne résout pas dans la copie `Notes/Pro` du PC).
- **Une note cible privée** : son nom seul, sans lien. Elle n'est jamais lue ; seul son identifiant est comparé.
- **Une note cible hors de la copie PC** (hors `Notes/Pro`) : le lien est écrit. Il marche sur la tablette et dans EXPORT_FULL, pas sur le PC.
- **Une cible déplacée ou renommée** : les `.md` qui pointent vers elle sont réécrits au prochain Export all (sans Mistral), et vont dans le paquet pour le PC.
- **Copilot** : le README dit ce que signifient les titres, les dates, `> Links:` et `^pN`.
- **Mémoire des liens** (`links.json`, dossier privé du plugin) : pour chaque note, son `FILE_ID` et ceux des notes vers lesquelles elle pointe. Après un export, les notes qui pointent vers une note exportée sont réécrites (sans Mistral).

## 5. Mise à jour des notes déjà exportées

« Rebuild every .md of the notes » applique tout cela sans Mistral : titres, dates, liens et repères, en relisant chaque `.note`. Les règles de la 1.11.1 restent : une note privée n'est jamais lue, et une note dont le nombre de pages a changé est laissée à son prochain export.

## 6. À tester sur la tablette

1. Rebuild, puis ouvrir `00-Tasks_Mistral.md` dans Obsidian. Vérifier les titres `## Page N - …` et la ligne `> Links:` de la page 5.
2. Cliquer chacun des quatre liens dans Obsidian : Project_B, Project_B page 24, ToDo page 2, google.com.
3. Déplacer la page 24 d'Project_B, puis Export all : le lien de ToDo suit la page.
4. Écrire sur une page déjà exportée, Export all : sa ligne dit « Last modified <aujourd'hui> », et Search `d:` du jour la trouve avec cette raison.

## 1.12.1

- Une note que la tablette a seulement réenregistrée (même encre, nouvelles adresses de pages) faisait relire ses pages par la reconnaissance de la tablette avant que le plugin ne voie que l'image n'avait pas changé : 200 s pour « Yexika Nava Estevanott » (17 pages), alors que Mistral n'en a relu aucune. Une page que Mistral a déjà lue dans une version plus ancienne n'est plus lue par la tablette pendant l'étape « Text ». Elle l'est à l'étape Mistral, et seulement si son image a changé : c'est là que la lecture de la tablette sert d'indice à Mistral.
- La suppression des notes absentes de la tablette n'apparaît plus deux fois dans le paquet pour le PC (une fois dans sa section, une fois dans celle de l'export).
- Relecture : une page retenue garde sa lecture précédente par la tablette (recherche, liens) jusqu'à ce qu'elle soit relue. Une page vraiment changée qui porte aussi du texte tapé est bien relue par la tablette : l'indice envoyé à Mistral garde l'écriture.

## 1.12.2

Trois enregistrements du 4/12 sont restés sans note (« 0 candidate(s) ») :
- **09:52** : tampon `2026-12-04 09:53` sur ESBO 11 p. 16, une page déjà exportée.
- **15:32** : tampon `15:32` sur Spain projects p. 6, aussi une page déjà exportée.
- **12:09** : tampon `12:27` sur Project_B p. 31, 18 min après le début d'une réunion de 51 min.

Corrections :
- **Régression de la 1.12.1.** Une page déjà lue par Mistral n'était plus relue par la tablette. Le plugin gardait donc son ancien texte, sans le tampon, et c'est ce texte que la recherche de note liée lit. Une page vraiment modifiée d'un carnet en reconnaissance en temps réel reçoit maintenant le texte de la tablette pour sa nouvelle encre, quand elle part chez Mistral.
- **La recherche de note liée lit aussi le texte de Mistral** pour chaque page (la plus récente lecture par PAGEID), pas seulement celui de la tablette. Mistral lit bien les tampons.
- **Un tampon écrit pendant l'enregistrement compte**, plus seulement ±15 min autour du début.
- **Chaque Export all réessaie** les enregistrements terminés restés « sans note » (`none`). Un seul candidat : lié, et sa copie va à côté de la note. Les sujets ne sont pas redemandés (pas d'appel payant). Plusieurs candidats : il reste « à vérifier ». Un enregistrement que l'utilisateur a délié n'est pas réessayé.
- Relecture :
  - Le texte de Mistral ne compte que pour les pages que la note a encore (celles de sa lecture par la tablette et de son dernier export). Une page supprimée ou déplacée vers une autre note ne donne plus un faux candidat, et le lien suit bien la page déplacée.
  - Un tampon écrit pendant l'enregistrement ne compte que s'il n'y a aucun tampon à ±15 min du début : dans un long enregistrement, une deuxième réunion ne fait pas dévier le lien.
  - La nouvelle tentative ne réécrit plus `audio.json` quand rien ne change, et ne vise pas un enregistrement sans heure de début.
  - Une page retenue garde sa lecture précédente par la tablette sous l'ancienne clé, et reste retenue jusqu'à ce que Mistral la traite. Même image : la lecture passe sous la nouvelle clé. Image changée : le nouveau texte la remplace.

## 1.12.3

### Markdown standard (après l'alerte de sécurité sur Obsidian au PC pro)

Réglage « Markdown for » dans Page layout (.md) → notes : **Any reader (standard)**, par défaut, ou **Obsidian**. Rebuild convertit les fichiers déjà écrits dans un sens ou dans l'autre (sans Mistral).

| | Standard | Obsidian (1.10–1.12.2) |
|---|---|---|
| Repère d'une page | `<a id="p24"></a>` sous le titre | `^p24` en fin de ligne d'image |
| Image | `<img src="pages/X_p024.png" width="400" alt="Page 24">` (nom encodé : espaces → `%20`) | `![[pages/X_p024.png\|400]]` |
| Lien vers une note | `[Project_B](<../Project_B/Project_B_Mistral.md>)` (chemin relatif) | `[[Project_B_Mistral\|Project_B]]` |
| Lien vers une page | `[Project_B, page 24](<…/Project_B_Mistral.md#p24>)` | `[[Project_B_Mistral#^p24\|…]]` |
| Page de la même note | `[page 2](#p2)` | `[[#^p2\|page 2]]` |

- Lecteur conseillé au PC : VS Code, aperçu Markdown (Ctrl+Shift+V), sans extension.
- Les liens relatifs marchent dans EXPORT_FULL et dans la copie `Notes/Pro` du PC (même arborescence). Un lien vers une note hors de `Notes/Pro` ne mène nulle part au PC.
- Le lecteur du plugin, la recherche, les règles de mise en page et la liaison des enregistrements comprennent les deux formes.

### Transcripts audio en .txt sur la tablette

- `Note/Audio/<date>_<heure>_Voxtral.txt` : texte simple, que la tablette ouvre. Sans en-tête YAML ; les titres deviennent des lignes (`== 00:03 · Speaker 1 ==`) ; plus de `**`, `>` ni liens Markdown.
- L'export (`EXPORT_FULL/…/_Voxtral.md`) reste en `.md`, comme la copie du PC.
- Le lecteur du plugin, les corrections et Rebuild lisent le `.md` de l'export.
- Les `.md` déjà dans `Note/Audio` deviennent des `.txt` au prochain Export all (sans appel payant), et l'ancien `.md` est supprimé. Supprimer un transcript supprime aussi son `.txt`.

### Les anciens enregistrements sans note

Une fois, au prochain Export all, les enregistrements faits avant la liaison automatique (jamais essayés : 19/11 09:15, 14:27, 15:23 ; 23/11 16:23 ; quelques tests de moins d'une minute) sont essayés comme les autres. Un seul tampon trouvé : ils sont liés. Sinon, ils restent à lier à la main dans l'onglet audio. Pas d'appel payant.

### Relecture de la 1.12.3

- Un enregistrement délié à la main garde une marque (`unlinked`) et n'est plus jamais lié tout seul. Une limite : un déliage fait avant la 1.12.3 n'a pas laissé de trace, donc la passe unique peut lier un tel enregistrement ; le journal le dit (« linked by itself to … »), et on peut le délier à nouveau.
- Les données d'un enregistrement d'avant la 1.3 sont complétées (locuteurs, parties, date) à partir de son `.md`, avant que ce `.md` ne soit remplacé.
- Le `.md` de l'export est écrit avant que l'ancien `.md` de la tablette soit supprimé. Sans aucun des deux, le lecteur montre le transcript refait depuis les données.
- Une page corrigée à la main garde ses lignes vides après le repère et l'image : en Markdown standard, la ligne des liens reste cliquable.
- Un `#` ou un `?` dans un nom de note ou d'image est encodé dans les liens et les images, et le retour au format Obsidian redonne le nom tel quel.
- La lecture précédente gardée pour une page retenue prend sa place actuelle dans la note.
- Stop est respecté pendant la conversion des transcripts en `.txt`.
- Le `.txt` garde un texte parlé comme « x < 5 et y > 3 » ; seules les balises HTML sont retirées.


## 1.12.4

### Les enregistrements « to check » qui revenaient

Bug de la 1.12.3 : la lecture de l'état audio (`audio.json`) perdait les marques `unlinked` (« No note » choisi à la main) et `relinked` (la passe unique est faite). Donc à chaque Export all, la passe « une seule fois » recommençait, et les enregistrements sans note retournaient dans « To check ». Corrigé : tous les champs sont gardés.

### Deux boutons de plus dans « To check »

- **No note** : directement sur la ligne (avant, caché derrière « Choose a note… »). L'enregistrement reste orphelin, n'est plus jamais lié tout seul et sort de « To check ».
- **Delete…** (avec confirmation, « Delete for good ») : pour un enregistrement transcrit ou non. Part : le transcript partout (`.txt` de la tablette, `.md` de l'export et sa suppression au PC par le paquet de changements, recherche, données), l'audio fait par le plugin (`.aac` sur la carte SD, fichier envoyé à Voxtral, parties déjà entendues). Les fichiers d’origine du micro ne sont jamais touchés (s’ils ont été supprimés après la transcription, le `.aac` était la dernière copie : le message le dit). L'enregistrement reste connu comme supprimé : ni le micro ni Do all ne le ramènent (`forgetRecording` dans `src/native/audio.ts`).

### Restauration après réinstallation

La fusion de `audio.json` depuis la sauvegarde garde maintenant aussi les liens et les choix « No note » (avant : seulement `ignored` et `recs`).
