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
