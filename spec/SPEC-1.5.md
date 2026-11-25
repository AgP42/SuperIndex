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

## 1.5.3 — textes de référence en mémoire, fichiers MyStyle = import/export

- Les glossaires et prompts ne sont PLUS relus à chaque requête : le fichier de
  **référence** vit dans le dossier **privé** du plugin (`pluginDir`, comme
  `settings.json`, invisible en USB), chargé **une fois en mémoire** à l'init
  (`loadUserTexts()` dans `index.js` ; `src/native/userTexts.ts`). Un export
  tourne donc toujours avec une seule version du glossaire/prompt.
- Noms harmonisés par type de transcript : `handwritten-glossary.txt`,
  `handwritten-prompt.md`, `audio-glossary.txt`, `audio-prompt.md`.
  Formats selon l'usage : glossaire = `.txt` (un terme par ligne ; du Markdown
  partirait comme termes), prompt = `.md` (texte structuré, lu nativement par
  le modèle).
- Les fichiers de même nom dans `MyStyle/Plugins/SuperIndex/` sont les copies
  **PC**, déplacées uniquement par les boutons explicites de l'éditeur :
  « Export to MyStyle » (privé → MyStyle) et « Import from MyStyle » (MyStyle →
  privé, avec « same » / « imported » / « missing »). Plus de merge au Save :
  la référence ne change que par Save (dans le plugin) ou Import (depuis le PC).
- Migration one-shot au premier lancement : si le fichier privé manque, la
  copie MyStyle d'avant 1.5.3 (`glossary.txt`, `prompt.md`, …) est importée.
- `readGlossary()` / `readPromptFiles()` / `audioTerms()` / `askTopics` lisent
  le cache (repli: lecture disque si l'init n'a pas tourné). L'ancien champ
  settings `glossary` est toujours migré une fois vers le fichier privé.
- Tests : `src/native/__tests__/userTexts.test.ts` (migration, cache, import/
  export, listeners).

## Revue avant fusion dans main (25 nov. 2026)

Corrigé après une revue complète de 1.4.3 → 1.5.3, puis une relecture des corrections :

- **Note privée** : une note liée à un enregistrement puis rendue privée n'est plus jamais lue pour les sujets (ni envoyée à Mistral) ; son nom ne va pas au journal.
- **Noms des intervenants** : seuls les noms confirmés sont donnés à Mistral comme des faits. Les noms tapés sont oubliés après « Use these names » ou « Topics again ». Pendant « Topics again », les noms sont masqués et un second appui ne relance pas d'appel payant (« Asking Mistral… »).
- **Enregistrement sans date dans le nom** : son début est la date du fichier moins sa durée (la date d'un fichier est celle de sa fin).
- **Glossaire** : l'ancien glossaire des réglages n'est vidé que s'il a bien été écrit dans son fichier.
- **Éditeurs des textes de référence** : enregistrer un texte n'efface plus ce qui est en cours de saisie dans un autre.
- **Search** : après le 📁, une recherche (barre ou onglet Search) montre bien les résultats et non le navigateur ; un `.md`/`.txt` ouvert depuis les résultats garde ses mots surlignés et « Results » ; un dossier illisible l'indique au lieu de « Reading… » sans fin.
- Les paquets `.snplg` ne sont plus suivis par git (ils restent exclus par `.gitignore`).
