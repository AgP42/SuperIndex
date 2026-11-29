# SuperIndex 1.9 — vérifier la copie du PC, de temps en temps

`APPLY_CHANGES.bat` (le paquet de changements) reste l'outil de tous les jours. Pour s'assurer de temps en temps que la copie du PC n'a pas dérivé, le plugin écrit aussi `EXPORT_FULL/CHECK_PC_COPY.bat`, avec les réglages du PC (dossier copié, chemin Windows), réécrit quand ils changent.

Utilisation : copier sur le PC, dans un même dossier, `CHECK_PC_COPY.bat` et le dossier copié (par exemple `Notes\Pro`, avec son arborescence), puis lancer le `.bat`. Il :

1. compare fichier par fichier ce dossier avec la copie du PC (taille, puis SHA-256) ;
2. liste ce qui manque sur le PC, ce qui diffère, et ce qui n'existe que sur le PC (sauf `README_COPILOT.md` et `EXPORT_INDEX.md` à la racine) ;
3. propose (o/n) de copier les fichiers manquants ou différents, puis (o/n) de supprimer ceux en trop — jamais hors du dossier du PC.

Un fichier batch seul ne sait pas comparer des contenus : le `.bat` lance le PowerShell écrit sous lui (sa partie batch est un commentaire PowerShell). Il n'entre jamais dans le paquet de changements.
