import { DomUtils, parseDocument } from 'htmlparser2';
import { reportError } from './report.error.ts';

const allowedTags = new Set([
  'a',
  'b',
  'blockquote',
  'br',
  'code',
  'em',
  'h1',
  'h2',
  'h3',
  'i',
  'li',
  'ol',
  'p',
  'pre',
  's',
  'strong',
  'u',
  'ul',
]);
const discardedTags = new Set([
  'audio',
  'iframe',
  'math',
  'noscript',
  'object',
  'select',
  'svg',
  'template',
  'textarea',
  'title',
  'video',
  'xmp',
]);

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function allowedHref(value: string | undefined): string | undefined {
  const href = value?.trim();
  if (!href || !/^(https?:\/\/|mailto:)/i.test(href) || !URL.canParse(href)) return undefined;
  return new URL(href).href;
}

export function reportPreview(html: string) {
  const separated = html.replace(/<\/(?:blockquote|h[1-3]|li|p|pre)>/g, '$& ');
  const plain = DomUtils.innerText(parseDocument(separated).children).replace(/\s+/gu, ' ').trim();
  return Array.from(plain).slice(0, 150).join('');
}

export function sanitizeReportContent(content: string): string {
  const html: string[] = [];
  const text: string[] = [];
  const document = parseDocument(content);

  function visit(nodes: typeof document.children, depth: number) {
    if (depth > 100) throw reportError('INVALID_REPORT_CONTENT');
    for (const node of nodes) {
      if (node.type === 'text') {
        text.push(node.data);
        html.push(escapeHtml(node.data));
      }
      if (node.type !== 'tag' || discardedTags.has(node.name)) continue;

      const tag = node.name;
      const allowed = allowedTags.has(tag);
      const href = tag === 'a' ? allowedHref(node.attribs['href']) : undefined;
      if (allowed) html.push(href ? `<a href="${escapeHtml(href)}">` : `<${tag}>`);
      if (tag === 'br') continue;
      visit(node.children, depth + 1);
      if (allowed) html.push(`</${tag}>`);
    }
  }

  visit(document.children, 0);
  const visible = text
    .join('')
    .replace(/[\p{Default_Ignorable_Code_Point}\p{Cc}]/gu, '')
    .trim();
  if (!visible || [...visible].length > 10_000) throw reportError('INVALID_REPORT_CONTENT');
  return html.join('');
}
