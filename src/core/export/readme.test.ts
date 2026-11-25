import {copilotReadme} from './readme';

const base = {png: true, mistralMd: true};

describe('copilotReadme', () => {
  it('describes one folder per notebook and the index, with no date', () => {
    const md = copilotReadme(base);
    expect(md).toContain('sub-folder `pages/`');
    expect(md).toContain('EXPORT_INDEX.md');
    expect(md).toContain('_p012.png');
    expect(md).not.toContain('.pdf`');
    expect(md).toContain('The file names never change');
    expect(md).not.toContain('SupernoteOCR');
    expect(md).not.toMatch(/20\d\d-\d\d-\d\d/);
  });
  it('sends Copilot to the Mistral transcript first', () => {
    const md = copilotReadme(base);
    expect(md).toContain('**start here.**');
    expect(md).toContain('Do not transcribe the pages yourself');
  });
  it('without Mistral, points to the page images', () => {
    const md = copilotReadme({...base, mistralMd: false});
    expect(md).toContain('Only the page images are here');
    expect(md).not.toContain('_Mistral.md');
  });
});
