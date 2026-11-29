import {
  audioModelId,
  clock,
  errorText,
  glossaryTerms,
  parseTranscription,
  recordedAt,
  transcriptionFields,
  stitchParts,
  transcriptMd,
} from './voxtral';

describe('voxtral', () => {
  it('picks the model id', () => {
    expect(audioModelId('small', '')).toBe('voxtral-small-transcribe-3-0');
    expect(audioModelId('custom', ' voxtral-x ')).toBe('voxtral-x');
  });

  it('takes the names of the glossary, not the handwriting rules', () => {
    const g = [
      'Glossary of my notes',
      '# people',
      '- Jane, Joe; Max',
      'Supernote',
      'PLX = the project X',
      'KPI: key indicator',
      'qd → quand',
      'cf -> voir',
      'ACME (the client)',
      'supernote',
      '',
    ].join('\n');
    expect(glossaryTerms(g)).toEqual([
      'Jane',
      'Joe',
      'Max',
      'Supernote',
      'PLX',
      'KPI',
      'ACME',
    ]);
  });

  it('builds the request fields', () => {
    expect(
      transcriptionFields({
        model: 'm',
        language: '',
        diarize: true,
        terms: ['A', 'B'],
      }),
    ).toEqual([
      ['model', 'm'],
      ['timestamp_granularities', 'segment'],
      ['diarize', 'true'],
      ['return_language', 'true'],
      ['context_bias', 'A'],
      ['context_bias', 'B'],
    ]);
    expect(
      transcriptionFields({
        model: 'm',
        language: 'fr',
        diarize: false,
        terms: [],
      }),
    ).toEqual([
      ['model', 'm'],
      ['timestamp_granularities', 'segment'],
      ['language', 'fr'],
    ]);
  });

  it('reads an answer', () => {
    const tr = parseTranscription(
      JSON.stringify({
        text: 'Hello. Yes.',
        language: 'en',
        segments: [
          {text: 'Hello.', start: 1, end: 2, speaker_id: 'speaker_1'},
          {text: ' Yes.', start: 2.5, end: 3, speaker_id: null},
        ],
        usage: {prompt_audio_seconds: 22},
      }),
    );
    expect(tr).toEqual({
      text: 'Hello. Yes.',
      language: 'en',
      seconds: 22,
      segments: [
        {text: 'Hello.', start: 1, end: 2, speaker: 'speaker_1'},
        {text: ' Yes.', start: 2.5, end: 3, speaker: null},
      ],
    });
    expect(parseTranscription('{"object":"error"}')).toBeNull();
    expect(parseTranscription('<html>')).toBeNull();
  });

  it('explains an error', () => {
    expect(
      errorText(400, '{"message":"Word-level segments are not enabled"}'),
    ).toBe('HTTP 400: Word-level segments are not enabled');
    expect(errorText(401, '')).toContain('API key');
  });

  it('formats times and DJI names', () => {
    expect(clock(75)).toBe('01:15');
    expect(clock(3725)).toBe('1:02:05');
    expect(recordedAt('TX01_MIC051_20261119_142701_edit')).toEqual(
      new Date(2026, 10, 19, 14, 27, 1),
    );
    expect(recordedAt('memo')).toBeNull();
  });

  it('writes the transcript by speaker and by 5 minutes', () => {
    const md = transcriptMd({
      name: 'REC',
      sources: ['REC.wav'],
      model: 'voxtral-small-transcribe-3-0',
      recorded: new Date(2026, 10, 19, 14, 27),
      durationS: 400,
      audioFile: 'REC.m4a',
      tr: {
        text: '',
        language: 'en',
        seconds: 400,
        segments: [
          {start: 0, end: 1, text: 'So.', speaker: 'speaker_1'},
          {start: 1, end: 2, text: ' Okay.', speaker: 'speaker_1'},
          {start: 3, end: 4, text: 'Yes.', speaker: 'speaker_2'},
          {start: 310, end: 312, text: 'Later.', speaker: 'speaker_1'},
        ],
      },
    });
    expect(md).toContain('recorded: 2026-11-19 14:27');
    expect(md).toContain('duration: "06:40"');
    expect(md).toContain('speakers: 2');
    expect(md).toContain(
      '## 00:00\n\n**Speaker 1** (00:00): So.\nOkay.\n\n**Speaker 2** (00:03): Yes.\n\n## 05:00\n\n**Speaker 1** (05:10): Later.',
    );
  });

  it('splits on pauses when the speakers are unknown', () => {
    const md = transcriptMd({
      name: 'R',
      sources: ['R.wav'],
      model: 'm',
      recorded: null,
      durationS: null,
      tr: {
        text: '',
        language: null,
        seconds: null,
        segments: [
          {start: 0, end: 1, text: 'A.', speaker: null},
          {start: 1.5, end: 2, text: 'B.', speaker: null},
          {start: 5, end: 6, text: 'C.', speaker: null},
        ],
      },
    });
    expect(md).toContain('(00:00): A.\nB.\n\n(00:05): C.');
  });

  it('glues parts with the minutes running on, and says where each starts', () => {
    const part = (t: string, sp: string) => ({
      text: t,
      language: 'fr',
      seconds: 1800,
      segments: [{start: 2, end: 4, text: t, speaker: sp}],
    });
    const tr = stitchParts([
      {tr: part('Un.', 'speaker_1'), offset: 0},
      {tr: part('Deux.', 'speaker_1'), offset: 1800},
    ]);
    expect(tr.seconds).toBe(3600);
    expect(tr.segments[1]).toMatchObject({start: 1802, part: 2});
    const md = transcriptMd({
      name: 'Réunion',
      sources: ['a.wav', 'b.wav'],
      model: 'm',
      recorded: null,
      durationS: 3600,
      tr,
    });
    expect(md).toContain('parts: 2');
    expect(md).toContain('recording: ["a.wav", "b.wav"]');
    expect(md).toContain('speakers: 1');
    expect(md).toContain('## 30:00\n\n*Part 2 starts at 30:02');
  });

  it("puts a heading at each speaker, or at Mistral's topics with an overview", () => {
    const tr = {
      text: '',
      language: 'en',
      seconds: 400,
      segments: [
        {start: 0, end: 1, text: 'So.', speaker: 'speaker_1'},
        {start: 1, end: 2, text: 'Okay.', speaker: 'speaker_1'},
        {start: 3, end: 4, text: 'Yes.', speaker: 'speaker_2'},
        {start: 310, end: 312, text: 'Later.', speaker: 'speaker_1'},
      ],
    };
    const base = {
      name: 'R',
      sources: ['R.wav'],
      model: 'm',
      tr,
      recorded: null,
      durationS: null,
    };
    const sp = transcriptMd({...base, headings: 'speaker'});
    expect(sp).toContain(
      '## 00:00 · Speaker 1\n\nSo.\nOkay.\n\n## 00:03 · Speaker 2\n\nYes.',
    );
    const tp = transcriptMd({
      ...base,
      headings: 'topics',
      topics: [
        {at: 0, title: 'Intro'},
        {at: 300, title: 'Budget'},
      ],
      overview: 'Two topics.',
    });
    expect(tp).toContain('## Overview\n\nTwo topics.\n\n## 00:00 · Intro');
    expect(tp).toContain('## 05:00 · Budget\n\n**Speaker 1** (05:10): Later.');
    // no topics yet: by time
    expect(transcriptMd({...base, headings: 'topics'})).toContain('## 05:00\n');
  });
});

describe('topics by Mistral (1.3)', () => {
  const {parseTopics, topicsRequest} = require('./voxtral');
  it('sends one line per turn and the user prompt', () => {
    const r = topicsRequest(
      {
        text: '',
        language: 'fr',
        seconds: 10,
        segments: [
          {start: 0, end: 1, text: 'Bonjour.', speaker: 'speaker_1'},
          {start: 1, end: 2, text: 'Ça va ?', speaker: 'speaker_1'},
          {start: 65, end: 66, text: 'Oui.', speaker: 'speaker_2'},
        ],
      },
      'Add an overview.',
    );
    expect(r.text).toBe(
      '[00:00] Speaker 1: Bonjour. Ça va ?\n[01:05] Speaker 2: Oui.',
    );
    expect(r.system).toContain('Add an overview.');
  });
  it('reads the answer, in a fence or not', () => {
    expect(
      parseTopics(
        '```json\n{"topics":[{"at":"01:05","title":"B"},{"at":"00:00","title":"A"}],"overview":"x"}\n```',
      ),
    ).toEqual({
      topics: [
        {at: 0, title: 'A'},
        {at: 65, title: 'B'},
      ],
      overview: 'x',
    });
    expect(
      parseTopics('{"topics":[{"at":"1:00:00","title":"Late"}]}')?.topics[0].at,
    ).toBe(3600);
    expect(
      parseTopics('{"topics":[{"at":"[12:40]","title":"Budget"}]}')?.topics[0]
        .at,
    ).toBe(760);
    expect(parseTopics('nope')).toBeNull();
    expect(parseTopics('{"topics":[]}')).toBeNull();
  });
  it('1.5: reads the speakers map and normalizes its keys', () => {
    const r = parseTopics(
      '{"topics":[{"at":"00:00","title":"A"}],"overview":"","speakers":{"Speaker 1":"Alice","2":"Bob","speaker_3":""}}',
    );
    expect(r?.speakers).toEqual({speaker_1: 'Alice', speaker_2: 'Bob'});
    expect(
      parseTopics('{"topics":[{"at":"00:00","title":"A"}]}')?.speakers,
    ).toBeUndefined();
  });
  it('1.5: puts the linked note page in the request, and names speakers from it', () => {
    const tr = {
      text: 'x',
      language: 'fr',
      seconds: 60,
      segments: [
        {start: 0, end: 30, text: 'Bonjour.', speaker: 'speaker_1'},
        {start: 30, end: 60, text: 'Salut.', speaker: 'speaker_2'},
      ],
    };
    const r = topicsRequest(
      tr as never,
      'Overview.',
      'Réunion projet\nParticipants: Alice, Bob',
      {speaker_1: 'Alice'},
    );
    expect(r.system).toContain('--- NOTE ---');
    expect(r.system).toContain('Participants: Alice, Bob');
    expect(r.system).toContain('do not invent any');
    expect(r.system).toContain('"speakers"');
    expect(r.text).toContain('[00:00] Alice:'); // the known name, not "Speaker 1"
    expect(r.text).toContain('[00:30] Speaker 2:');
    const plain = topicsRequest(tr as never, 'Overview.');
    expect(plain.system).not.toContain('--- NOTE ---');
    expect(plain.text).toContain('[00:00] Speaker 1:');
  });
});

describe('Voxtral loops (1.6)', () => {
  const {findLoop, cutTranscription, joinTail} = require('./voxtral');
  const seg = (start: number, text: string) => ({
    start,
    end: start + 1,
    text,
    speaker: 'speaker_1',
  });
  const talk = Array.from({length: 30}, (_, i) => seg(i * 2, `sentence ${i}`));

  it('finds a run of the same sentence, and nothing in a sound answer', () => {
    const loop = Array.from({length: 40}, (_, i) =>
      seg(60 + i, "I'm not sure."),
    );
    expect(findLoop([...talk, ...loop], 200)).toBe(30);
    expect(findLoop(talk, 200)).toBeNull();
    // a few repeats ("Yeah." "Yeah.") are speech, not a loop
    expect(
      findLoop([...talk, seg(61, 'Yeah.'), seg(62, 'Yeah.')], 200),
    ).toBeNull();
  });

  it('finds a segment starting after the end of the audio', () => {
    expect(findLoop([...talk, seg(130, 'ghost')], 100)).toBe(30);
  });

  it('cuts the answer, then joins the tail heard again', () => {
    const tr = {text: 'x', segments: talk, language: 'en', seconds: 100};
    const head = cutTranscription(tr, 3);
    expect(head.segments).toHaveLength(3);
    expect(head.text).toBe('sentence 0 sentence 1 sentence 2');
    const tail = {
      text: 'the end',
      segments: [seg(0, 'the end')],
      language: null,
      seconds: 20,
    };
    const all = joinTail(head, tail, 6);
    expect(all.segments[3]).toMatchObject({start: 6, text: 'the end'});
    expect(all.text).toBe('sentence 0 sentence 1 sentence 2 the end');
    expect(all.seconds).toBe(120);
  });
});

describe('renaming speakers in a corrected transcript (1.7)', () => {
  const {renameSpeakerLabels} = require('./voxtral');
  it('renames and swaps the labels only', () => {
    const md = [
      '## 00:00 · Alice',
      '**Alice** (00:12): Karim said Alice was late.',
      '**Karim** (00:31): yes',
    ].join('\n');
    expect(renameSpeakerLabels(md, {Alice: 'Karim', Karim: 'Alice'})).toBe(
      [
        '## 00:00 · Karim',
        '**Karim** (00:12): Karim said Alice was late.',
        '**Alice** (00:31): yes',
      ].join('\n'),
    );
  });
});

describe('empty headings in the overview (1.8.3)', () => {
  const {dropEmptyHeadings} = require('./voxtral');
  it('drops a heading with nothing under it', () => {
    expect(
      dropEmptyHeadings(
        '### Summary\nA meeting.\n\n### Decisions\n\n### Action items\n- [ ] x\n\n### Open questions\n',
      ),
    ).toBe('### Summary\nA meeting.\n\n### Action items\n- [ ] x');
  });
});
