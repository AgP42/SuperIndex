# SuperIndex 1.7 — le lecteur corrige, le PC pro se met à jour en un double-clic

Suite de la 1.6 (voir `SPEC-1.6.md` et l'artefact « SuperIndex 1.6 UX »). Comprend les retours du test de la 1.6.0 (prévus en 1.6.1) :

- le bouton de la barre d'outils s'appelle « Export all » ;
- après la copie du micro : « MIC unplug possible » (ce n'est pas un ordre) ;
- un enregistrement où Voxtral n'entend rien (silencieux, quelques secondes) est marqué « nothing heard », signalé une fois, jamais renvoyé ni repayé ;
- « Recordings › » (ou « 🎙 N recordings to check › ») est un vrai bouton, dans le bloc des enregistrements : la ligne de texte en bas de la fenêtre passait inaperçue.

## Un seul paquet de changements

```
EXPORT/SuperIndex/
├── EXPORT_FULL/                 tout, toujours à jour
│   ├── README_COPILOT.md        (déplacé ici depuis la racine, une fois)
│   ├── EXPORT_INDEX.md          (idem)
│   ├── Notes/…   Documents/…
└── EXPORT_CHANGES/              depuis le dernier transfert vers le PC
    ├── CHANGES.md               une section par export, la plus récente en haut
    ├── APPLY_CHANGES.bat        à lancer sur le PC
    ├── README_COPILOT.md        pour le PC : ne parle que du dossier copié
    ├── EXPORT_INDEX.md          pour le PC : ne liste que le dossier copié
    ├── .pending.json            la mémoire du paquet
    └── Notes/…   Documents/…    seulement ce qui a changé
```

- Chaque export complète le paquet existant au lieu de créer un dossier daté. Un fichier modifié deux fois n'y est qu'une fois (sa dernière version) ; un fichier supprimé ou déplacé après y avoir été mis en sort, et figure dans les suppressions.
- Quand l'utilisateur supprime ou vide `EXPORT_CHANGES` sur la tablette, le suivant repart d'un paquet neuf. Les anciens dossiers datés ne sont pas touchés.
- Les changements faits hors d'un export (un transcript supprimé ou corrigé dans le lecteur, un enregistrement lié à une autre note) entrent aussi dans le paquet.

## Le PC pro

Deux réglages (Settings → Export folder → PC copy) :

- **Folder copied to the PC** : un dossier dans `EXPORT_FULL`, par exemple `Notes/Pro` (vide : tout `EXPORT_FULL`).
- **Its place on the PC** : le chemin Windows, par exemple `C:\Users\…\OneDrive - …\Handwritten Notes & Transcripts`.

`APPLY_CHANGES.bat` (UTF-8, `chcp 65001`, fins de ligne Windows) :

1. vérifie que le dossier cible existe, annonce ce qu'il va faire, demande confirmation ;
2. supprime les fichiers à supprimer, un par un, jamais avec un joker, jamais hors du dossier cible ;
3. copie le dossier choisi du paquet vers la cible (`robocopy /E`), puis le README et l'index du PC ;
4. propose de vider le paquet (côté PC).

`APPLY_CHANGES.bat test` montre tout sans rien faire. Seul le dossier choisi part sur le PC : les notes perso, `Documents` et les enregistrements sans note n'y vont jamais.

## Les enregistrements à côté de leur note

- Un transcript lié à la page d'une note (non privée) a sa copie d'export dans le dossier de cette note : `Notes/Pro/Meetings/Weekly/Weekly_2026-11-25_1430_Voxtral.md`. Sans note liée, ou liée à une note privée : `Notes/Audio/`.
- Quand le lien change (page déplacée vers une autre note, autre note choisie), la copie se déplace ; l'ancienne est supprimée ici et, par le paquet, sur le PC. Chaque Do all range aussi les transcripts liés avant la 1.7.
- Sur la tablette, le transcript reste dans `Note/Audio` (recherche, lecteur).

## Le lecteur corrige

Dans ⧉ :

- **Correct this section** : la section en haut de l'écran (une page, un moment) s'ouvre en texte ; « Save » l'enregistre partout.
  - Un enregistrement : le `.md` corrigé est gardé tel quel (`edited`) ; « Rebuild », « Ask the topics again » et les règles ne le reconstruisent plus.
  - Une note (transcript Mistral) : seule une page (« Page N ») ; la correction va dans le `.md`, sa copie complète et la page gardée par le plugin, donc le prochain export de la note la garde — jusqu'à ce que l'encre de la page change (Mistral la relit).
- **Speakers** (enregistrement) : renomme ou échange les intervenants partout ; ces noms sont désormais ceux de l'utilisateur (envoyés à Mistral comme des faits, jamais remplacés par une nouvelle demande des sujets).
- **Delete this transcript…** (1.6) : inchangé ; la suppression va maintenant dans le paquet.

Limite connue : la recherche dans un enregistrement corrigé trouve encore le texte d'origine de Voxtral (ses segments), pas la correction.

## Revue avant build

Corrigé après la revue de code :

- `.bat` : la source de `robocopy` ne finit plus par une barre oblique inverse avant un guillemet (cmd la lisait comme un guillemet) ; avec tout `EXPORT_FULL`, seuls `Notes` et `Documents` sont copiés, jamais les fichiers du paquet ; une copie en échec (`robocopy` ≥ 8) s'arrête sans proposer de vider le paquet.
- Une correction faite pendant les sauvegardes d'un Do all va dans un paquet à elle (elle se perdait).
- Un transcript lié avant la 1.7 et pas encore rangé : sa copie est cherchée dans `Notes/Audio` (suppression, Rebuild, index).
- `.pending.json` illisible un instant : le paquet n'est jamais recommencé par-dessus (il l'était, en oubliant ses suppressions).
- Un enregistrement corrigé à la main ne paie plus de demande de sujets inutile ; « Ask again for all » écrit un seul paquet.
- Une page de note corrigée garde la lecture d'origine de Mistral à côté (`orig`).
- L'en-tête `note:` d'un transcript corrigé suit le lien (jamais une note privée).
- Le chemin du PC doit être un chemin Windows complet ; « EXPORT_FULL/Notes/Pro » est accepté comme « Notes/Pro », et un dossier introuvable est signalé.
- L'index suit les copies déplacées ; pas de fausse suppression au premier transcript ; vieux code du paquet daté retiré.
