# SuperIndex 1.11 — la date de création des pages

La tablette nomme chaque page « P » + sa date et son heure de création, à la seconde, en heure locale (`P20261121142036…`), et garde ce nom quand la page change de carnet. Toutes les pages l'ont, les anciennes aussi. C'est la date de création de la page, pas forcément celle de l'écriture (une page créée d'avance, une vieille page reprise).

## Dans le `.md` des notes

Sous l'image de chaque page, la ligne des marques commence par la date de création :

```
> Page created 2026-11-21 14:20 · ⭐ Starred page · Keywords: budget, ENR
```

Elle apparaît au prochain export de chaque note (comme les étoiles et les mots-clés de la 1.10). Elle n'est pas modifiable dans le lecteur.

## Dans Search

- `d:` filtre les pages par date de création : `d:2026-11-21`, `d:21/11`, `d:21/11/2026`, `d:2026-11` (un mois), `d:2026` (une année), `d:2026-11-01..2026-11-15` (une période), `d:today`, `d:yesterday`, `d:week` (7 jours), `d:month` (30 jours).
- Seul, il liste toutes les pages créées à cette date ; avec des mots, il les filtre (`d:week budget`).
- Les enregistrements sont datés par leur début ; les documents (PDF, EPUB) n'ont pas de date ; les noms de fichiers non plus (une recherche par date ne liste que des pages).
- La « Deep search » (texte de la tablette des notes jamais exportées) filtre aussi par date.
- Champ vide : des raccourcis 📅 Today, Yesterday, 7 days, 30 days.
- Chaque résultat d'une recherche par date commence par sa date.

## 1.11.1

- « Rebuild every .md of the notes » relit chaque `.note` (sans Mistral) et met, ou remet à jour, sous l'image de chaque page la ligne « Page created … · ⭐ Starred page · Keywords: … ». Avant, elle n'apparaissait qu'au prochain export d'une note modifiée : les notes inchangées n'avaient pas de date. La copie complète gardée par le plugin la reçoit aussi. Une note privée n'est jamais lue.
- « Page layout (.md) » affiche ✓ dans la colonne des réglages (rien d'obligatoire à y régler).
- Une note dont le nombre de pages a changé depuis son `.md` (pages ajoutées ou supprimées) est laissée telle quelle par Rebuild : ses marques iraient sur les mauvaises pages. Son prochain export les met juste.
- Une page blanche avec sa ligne de date reste reconnue comme blanche (« blank pages dropped » la retire toujours) ; le défaut existait à l'export depuis la 1.10.
- Rebuild lit chaque `.note` : quelques minutes pour quelques centaines de notes ; la progression le dit, et Stop agit entre deux notes.
