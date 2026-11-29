# SuperIndex 1.6 — régler une fois, puis un seul bouton

Décisions du 25 nov. 2026 (maquettes validées dans l'artefact « SuperIndex 1.6 UX »). Trois versions : 1.6 (Do all et enregistrements), 1.7 (lecteur-éditeur, `EXPORT_CHANGES` unique et `.bat` pour le PC pro, audios rangés à côté de leur note), 1.8 (réglages en six catégories au style natif).

## Ordre de Do all

1. Copie du micro (compression en `.aac` sur la carte SD) : le micro peut être débranché tout de suite.
2. Notes manuscrites.
3. Enregistrements : Voxtral, liaison à la page datée, sujets et noms des intervenants. Après les notes, pour qu'un enregistrement trouve la page datée d'une note écrite dans le même Do all.
4. Paquet de changements.
5. Sauvegardes.

Le réglage « Transcribe with Do all » disparaît : Do all transcrit toujours. Les boutons séparés « Prepare », « Transcribe now », « Export notes » et « Back up now » disparaissent de la fenêtre.

## Fenêtre

- Au repos : les noms des notes et des enregistrements à faire (5 au plus, puis « … and N more »), « ▶ Do all » avec le coût estimé en €, l'état des sauvegardes, « Recordings › » (ou « 🎙 N recordings to check › »). La clé Mistral n'est montrée que s'il n'y en a aucune.
- Pendant Do all : l'étape en cours en détail, et la liste de toutes les étapes dès le départ (notes, copie du micro, enregistrements, paquet, sauvegardes), qui défile. Le compteur de l'en-tête porte sur toutes les étapes.
- À la fin : le rapport, une ligne par sujet, et « OK - Close » qui ferme la fenêtre. Une étape jamais atteinte (Stop, erreur) est marquée « Stopped ».

## Barre d'outils

Deux boutons, une seule fenêtre : « Do all » (onglet Export) et « Search » (fenêtre de recherche, clavier prêt). Appuyer sur l'autre change de mode sans rien arrêter ; « Do all » pendant un export ramène la progression sans en lancer un second.

## Enregistrements

- **Liaison automatique** : quand une seule page datée est à moins de 15 min du début de l'enregistrement, elle est liée par Do all (`auto: true`), avec son PAGEID. Plusieurs pages ou aucune : l'enregistrement va dans « to check ».
- **La page suit** : à chaque Do all, la page liée est cherchée par son PAGEID dans toutes les notes non privées ; si elle a changé de note ou de place, le lien suit et le `.md` est réécrit. Introuvable : le lien reste, l'enregistrement va dans « to check » (`lost`).
- **Intervenants** : les noms que Mistral déduit de la note vont directement dans le `.md`, sans confirmation. Ils ne sont jamais renvoyés à Mistral comme des faits (seuls des noms corrigés par l'utilisateur le seront, en 1.7).
- **En-tête du `.md`** : nouveau champ `note: "Weekly team · p. 3"` (jamais le nom d'une note privée).
- **Liste « Recordings »** : TO CHECK (choisir une note, aucune note, ou OK après une boucle), NEW (Ignore), TRANSCRIBED (ouvrir dans le lecteur, changer de note). Choisir une note pour un enregistrement déjà transcrit redemande ses sujets à Mistral.

## Boucle de Voxtral

Le 19 nov. 09:15, Voxtral a répété « I'm not sure. » 2 734 fois à partir de 20:08, avec des horodatages jusqu'à 30:38 pour un fichier de 26:45 ; le son était normal jusqu'au bout. Désormais :

- une même phrase répétée 10 fois de suite, ou un segment qui commence après la fin du fichier, marque une boucle ;
- le texte est coupé là, la suite de l'audio est découpée (natif `cutAdts`) et réentendue une fois ;
- si elle boucle encore : texte coupé, avertissement dans le rapport et le journal, l'enregistrement va dans « to check » (`loop`).

## Supprimer un transcript

Dans le lecteur (⧉), pour un enregistrement : « Delete this transcript… ». Supprime le `.md` dans `Note/Audio`, sa copie dans l'export, sa copie complète et ses données dans le plugin (donc la recherche), son lien. Deux choix :

- « Delete for good » : l'enregistrement reste connu (`deleted`), il n'est jamais retranscrit ; en option, son `.aac` de la carte SD part aussi ;
- « Transcribe again » : son `.aac` est gardé et le prochain Do all le renvoie à Voxtral.

Test prévu par l'utilisateur : supprimer le transcript du 19 nov. 09:15 et le relancer en entier, pour vérifier le garde-fou.

## Revue avant build

Corrigé après la revue de code :

- un Do all qui transcrivait un enregistrement ne se terminait jamais (la fenêtre restait « en cours ») ;
- quand Voxtral boucle, la réponse déjà payée est gardée avant de réentendre la fin ; un échec de cette deuxième écoute garde le texte coupé avec son avertissement ; l'avertissement survit à une reprise ;
- une note dupliquée (mêmes PAGEID) ne prend plus le lien de l'originale ;
- le paquet de changements n'est plus signalé en échec quand il n'y avait rien de nouveau ;
- une boucle ne remplace plus un « choisir une note » ; « No note » retire aussi l'en-tête et les noms tirés de la note ; un deuxième choix pendant un appel à Mistral est refusé avec un message ;
- le compteur « to check » ignore les enregistrements disparus ; le coût affiché est un maximum (« ≤ ») ;
- les pages des notes sont lues une fois par Do all, pas une fois par enregistrement ;
- code mort retiré (étapes « notes seulement », « Back up now », plomberie des étapes).

Reporté en 1.7 : un transcript supprimé depuis le lecteur n'apparaît pas dans le paquet de changements (il sera géré par le nouveau `EXPORT_CHANGES` et son `.bat`).

## 1.6.1 — retours du test sur la tablette

- Le bouton de la barre d'outils s'appelle « Export all ».
- Après la copie du micro : « MIC unplug possible » (ce n'est pas un ordre).
- Un enregistrement où Voxtral n'entend rien (silencieux ou de quelques secondes) n'est plus un échec réessayé à chaque Do all, donc repayé : il est marqué « nothing heard », signalé une fois dans le rapport, et jamais renvoyé.
