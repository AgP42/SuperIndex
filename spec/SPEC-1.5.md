# SuperIndex 1.5 — lier un enregistrement à sa note manuscrite

Une réunion est écrite à la main (le plugin SuperTemplate stampe la date/heure
sur la première page, format « iso » `2026-11-25 14:32`) et enregistrée (DJI Mic,
dont le nom porte le début : `20261119_142701`). 1.5 lie les deux : la page
estampillée de la note sert de contexte à la 2ᵉ requête Mistral (chapitres +
overview), pour avoir les vrais noms des intervenants et un overview ancré dans
la note — sans noyer la requête.

## Le lien

- Dans la liste des enregistrements (onglet Export → « Recordings »), une case
  **Note** par enregistrement (nouveau ou préparé). Cochée sans note choisie :
  le plugin cherche les candidats — les notes **non exclues** (règle 2 : une note
  privée n'est jamais lue, même son texte gardé) dont une page porte un stamp
  datetime à **± 15 min** du début de l'enregistrement — et les propose (note,
  page, écart). L'utilisateur choisit ; le lien est gardé dans `audio.json`
  (`links[stem] = {note, notePage}`), avant ou après la préparation.
- `src/core/links.ts` (pur, testé) : `parseStamp` (iso `YYYY-MM-DD HH:MM`,
  secours fr `DD/MM/YYYY HH:MM`), `matchCandidates` (un candidat par note, son
  stamp le plus proche, trié par écart), `mdPageText` (coupe une page d'un
  transcript .md à sa section `## Page N`), `clipWords`.

## Ce que la note apporte à la 2ᵉ requête

- Au moment de `askTopics` (`src/native/audioMd.ts`), si un lien existe : le
  texte de **la seule page estampillée** est lu — la section `## Page N` du
  transcript Mistral de la note s'il existe, sinon la lecture tablette gardée
  (`localText`) de cette page — tronqué à 1500 mots. Il part dans le prompt
  système de `topicsRequest` (`src/core/audio/voxtral.ts`), entre
  `--- NOTE ---` / `--- END NOTE ---`, avec l'instruction : vrais noms des
  intervenants depuis la note, n'en inventer aucun, ne pas recopier la note.
- Le JSON demandé gagne `"speakers": {"Speaker 1": "vrai nom"}` ;
  `parseTopics` le lit (`speakers`, clés normalisées en `speaker_1`…).
- **Confirmation des noms** : les noms proposés sont montrés dans la liste
  (champs éditables) ; « Use these names » les grave (`speakersOk: true`) et
  réécrit le .md. Tant que `speakersOk` n'est pas posé, le .md garde
  « Speaker N » (`audioMdText` ne passe le map que confirmé).
- `speakerName(id, speakers)` applique le map partout (`transcriptMd`,
  `transcriptLines`) : les vrais noms dans le .md, y compris en mode
  headings « speaker ».
- Rebuild (« topics for all ») : relit le lien de `audio.json`, donc la note
  repart dans la requête. Pas de candidat dans la fenêtre, note illisible, ou
  requête en échec : le flux d'avant, rien n'est perdu (le transcript Voxtral
  et son .md restent).
- Les enregistrements **déjà transcrits** restent dans la liste (section
  « TRANSCRIBED ») : on peut y poser le lien 🔗 (la requête topics est relancée
  avec la note via « Topics again »), et y confirmer les noms de speakers
  proposés — sans quoi le .md garde « Speaker N ».
- La requête topics part aussi quand un lien existe, **quel que soit le réglage
  des headings** (avant : seulement `topics`) : la note alimente l'overview et
  les noms, même en mode « time ».

## Garde-fous

- Notes exclues : jamais candidates, jamais lues (règle 2 inchangée).
- Le lien et les noms vivent dans le dossier privé du plugin (`audio.json`,
  `audiotext/<stem>.json`) : jamais dans l'export ni la backup (règle 1).
- Le .note lui-même n'est pas modifié (le plugin ne peut pas y écrire) : le
  lien est porté par la requête topics et les noms dans le .md du transcript.
- Coût : une page estampillée ≈ quelques centaines de mots, plafonnée à 1500.

## Tests

`src/core/links.test.ts` (stamps iso/fr, fenêtre 15 min, meilleur stamp par
note, page de .md, clip) ; `voxtral.test.ts` complété (note dans le prompt,
map speakers, `parseTopics` avec speakers).
