import {upgradeData} from './audioData';

const md = [
  '---',
  'title: "Recording 2026-11-19 15:23"',
  'source: Audio',
  'recording: ["A.wav", "B.wav"]',
  'recorded: 2026-11-19 15:23',
  'duration: "14:56"',
  'transcription_engine: voxtral-small-transcribe-3-0',
  'language: en',
  'speakers: 2',
  'audio: "SD card/X.aac"',
  'exported_at: 2026-11-22',
  '---',
  '',
  '# Recording 2026-11-19 15:23',
  '',
  '## 00:00',
  '',
  '**Speaker 1** (00:01): Hello. How are you?',
  '',
  '**Speaker 2** (01:01): Fine.',
  '',
  '*Part 2 starts at 40:00: its speakers are numbered again.*',
  '',
  '**Speaker 1** (40:00): Again.',
  '',
].join('\n');

describe('a recording from before 1.3', () => {
  it('takes its header and speakers from its .md', () => {
    const d = upgradeData(
      {
        md: '/x/2026-11-19_1523_Voxtral.md',
        title: 'Recording 2026-11-19 15:23',
        segments: [
          {s: 1, t: 'Hello.'},
          {s: 3, t: 'How are you?'},
          {s: 61, t: 'Fine.'},
          {s: 2400, t: 'Again.'},
        ],
      },
      md,
    );
    expect(d.segments.map(x => x.sp)).toEqual([
      'speaker_1',
      'speaker_1',
      'speaker_2',
      'speaker_1',
    ]);
    expect(d.segments.map(x => x.pt)).toEqual([1, 1, 1, 2]);
    expect(d.doc?.sources).toEqual(['A.wav', 'B.wav']);
    expect(d.doc?.durationS).toBe(896);
    expect(d.doc?.language).toBe('en');
    expect(d.doc?.audioFile).toBe('SD card/X.aac');
    expect(new Date(d.doc?.recorded ?? 0).getHours()).toBe(15);
  });
});
