import { describe, expect, it } from 'vitest';
import { reportPreview, sanitizeReportContent } from '../report-content.ts';

describe('report content', () => {
  it('produces a plain-text preview across block boundaries and limits it to 150 code points', () => {
    expect(reportPreview('<p>Hello</p><p>World &amp; friends</p>')).toBe('Hello World & friends');
    expect(reportPreview('<p>' + '😀'.repeat(151) + '</p>')).toBe('😀'.repeat(150));
  });
  it('retains supported formatting and only emits normalized safe links', () => {
    expect(
      sanitizeReportContent(
        '<p onclick="run()"><b>Hello &amp; goodbye</b><br><a href="https://example.test/?a=1&amp;b=2" target="_blank">Safe</a></p>',
      ),
    ).toBe(
      '<p><b>Hello &amp; goodbye</b><br><a href="https://example.test/?a=1&amp;b=2">Safe</a></p>',
    );
  });

  it('removes active markup, embedded images and encoded unsafe URLs', () => {
    expect(
      sanitizeReportContent(
        '<script>hidden</script><style>hidden</style><svg><text>hidden</text></svg><img src="x"><a href="jav&#x61;script:run()">Link</a> &lt;b&gt;',
      ),
    ).toBe('<a>Link</a> &lt;b&gt;');
  });

  it('requires visible text and applies the character limit after decoding', () => {
    expect(() => sanitizeReportContent('<p>&nbsp;&#x200B;<br></p>')).toThrow();
    expect(sanitizeReportContent('&amp;'.repeat(10_000))).toHaveLength(50_000);
    expect(() => sanitizeReportContent('&amp;'.repeat(10_001))).toThrow();
  });
});
