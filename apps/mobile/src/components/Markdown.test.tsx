import { parseBlocks } from './Markdown';

describe('parseBlocks images', () => {
  it('turns ![alt](url) into image blocks and keeps surrounding text', () => {
    expect(parseBlocks('What is shown?\n\n![A graph](https://cdn.test/g.png "title") below\nnext line')).toEqual([
      { kind: 'p', text: 'What is shown?' },
      { kind: 'img', url: 'https://cdn.test/g.png', alt: 'A graph' },
      { kind: 'p', text: 'below' },
      { kind: 'p', text: 'next line' },
    ]);
  });

  it('shows only http(s) images; other sources fall back to the alt text', () => {
    expect(parseBlocks('![x](javascript:void)![](data:image/png;base64,AA)')).toEqual([{ kind: 'p', text: 'x' }]);
  });

  it('leaves images inside code blocks and plain links alone', () => {
    expect(parseBlocks('```\n![a](https://x.test/a.png)\n```')).toEqual([{ kind: 'code', text: '![a](https://x.test/a.png)' }]);
    expect(parseBlocks('[docs](https://x.test)')).toEqual([{ kind: 'p', text: '[docs](https://x.test)' }]);
  });
});
