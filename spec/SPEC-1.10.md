# SuperIndex 1.10 — images façon Obsidian, étoiles et mots-clés

## L'image de chaque page

Dans le `.md` d'une note, sous « ## Page N » :

```
<!-- source-image: -->
![[pages/Project_A_p155.png|400]]
```

au lieu de `<!-- source-image: pages/Project_A_p155.png -->`. Obsidian affiche la page en petit (400 px de large), un clic l'ouvre. Le commentaire reste : il dit ce qu'est la ligne, à Copilot comme aux règles. « Link each page to its image » décoché : les deux lignes partent. Le lecteur du plugin ne les montre pas ; la correction d'une page les garde telles quelles. Un `.md` écrit avant passe à la nouvelle forme au prochain export de la note, ou tout de suite avec « Rebuild every .md of the notes » (sans Mistral).

## Étoiles et mots-clés

Le plugin lisait déjà, dans le fichier `.note`, les pages marquées d'une étoile (`<FIVESTAR:…>` dans le bloc de la page) et les mots-clés (`<KEYWORD_…>` du pied de fichier : page et texte). Ils vont maintenant dans le `.md` :

- en-tête : `starred_pages: [3, 12]` et `keywords: ["budget", "ENR"]` (deux champs que « Header fields » peut retirer) ;
- sous l'image de la page concernée : `> ⭐ Starred page · Keywords: budget, ENR`.

Ils apparaissent au prochain export de chaque note (ils sont lus dans le `.note` à l'export) ; « Rebuild » ne les ajoute pas aux notes inchangées.
