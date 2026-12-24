/** Tags an editor writes; a text without any of them is left as it is ("a < b", Markdown). */
const HTML =
  /<\/?(?:p|br|div|ul|ol|li|strong|b|em|i|u|s|a|h[1-6]|blockquote|pre|code|span|img|hr|table|tr|td|th)\b[^<>]*>/i;
/** One tag. It never looks past the next "<", so a text of nothing but "<" costs no more than any other. */
const TAG = /<(\/?)([a-z][a-z0-9-]*)\b([^<>]*)>/gi;
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

const attribute = (attributes: string, name: string): string => {
  const at = attributes.toLowerCase().indexOf(`${name}="`);
  if (at < 0) return '';
  const start = at + name.length + 2;
  const end = attributes.indexOf('"', start);
  return end < 0 ? '' : attributes.slice(start, end);
};

function decode(text: string): string {
  return text.replace(/&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z]{2,6});/gi, (whole, name: string) => {
    if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? whole;
    const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : whole;
  });
}

/** Marks the start of a paragraph until it is known whether it opens a line of its own (not inside a list item). */
const START = '\u0002';

/** Trailing spaces off, at most one empty line in a row and none before a list item. */
function tidy(text: string): string {
  const out: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    if (!line && (!out.length || !out[out.length - 1])) continue;
    if (/^- /.test(raw) && out.length > 1 && !out[out.length - 1]) out.pop();
    out.push(line);
  }
  return out.join('\n').trim();
}

/**
 * HTML of a rich text editor as plain text, which is what this app keeps: paragraphs and list items on lines of their
 * own, "- " before items, "[x]" for ticked ones, the address after a link. An export is untrusted: every step takes
 * time linear in the text's length.
 */
export function htmlToText(html: string): string {
  if (!HTML.test(html)) return html;
  let link: { href: string; from: number } | null = null;
  let pre = false;
  let last = 0;
  const out: string[] = [];
  const text = (until?: number) => {
    const part = html.slice(last, until);
    out.push(pre ? part : part.replace(/\r?\n/g, ' '));
  };
  for (const m of html.matchAll(TAG)) {
    text(m.index);
    last = m.index + m[0].length;
    const closing = m[1] === '/';
    const tag = m[2].toLowerCase();
    if (tag === 'br' || tag === 'hr' || tag === 'tr') out.push('\n');
    else if (tag === 'td' || tag === 'th') out.push(closing ? ' ' : '');
    else if (tag === 'li') {
      const checked = closing ? '' : attribute(m[3], 'data-checked');
      out.push(closing ? '\n' : `\n- ${checked === 'true' ? '[x] ' : checked === 'false' ? '[ ] ' : ''}`);
    } else if (tag === 'a') {
      if (!closing) link = { href: attribute(m[3], 'href'), from: out.length };
      else if (link) {
        if (link.href && link.href !== out.slice(link.from).join('').trim()) out.push(` (${link.href})`);
        link = null;
      }
    } else if (/^(p|div|ul|ol|pre|blockquote|table|h[1-6])$/.test(tag)) {
      if (tag === 'pre') pre = !closing;
      out.push(closing ? '\n' : START);
    }
  }
  text();
  const joined = out
    .join('')
    .replace(new RegExp(`(\\n- (?:\\[[ x]\\] )?)[ ${START}]+`, 'g'), '$1')
    .replaceAll(START, '\n');
  return decode(tidy(joined));
}
