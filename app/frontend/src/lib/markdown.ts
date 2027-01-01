import { lexer, type Token, type Tokens } from 'marked';

/**
 * Markdown as plain data for `Markdown.svelte`, which draws it with Svelte elements. Only the lexer of `marked` is used:
 * there is no HTML on the way, so a document (anybody's text) can bring none. HTML in it is shown as the text it is,
 * links lead only to the web or to an email address, and a picture is a link, so that opening a document tells no other
 * server about it.
 */
export type Inline =
	| { kind: 'text'; text: string }
	| { kind: 'code'; text: string }
	| { kind: 'break' }
	| { kind: 'strong'; children: Inline[] }
	| { kind: 'em'; children: Inline[] }
	| { kind: 'del'; children: Inline[] }
	| { kind: 'link'; href: string; children: Inline[] };

export interface ListItem {
	/** Null: no checklist item. */
	checked: boolean | null;
	children: Block[];
}

export type Align = 'left' | 'center' | 'right' | null;

export type Block =
	/** `level` starts at 2 (the page has a main heading of its own) and leaves none out on the way down. */
	| { kind: 'heading'; level: number; children: Inline[] }
	/** `tight` stands in a list item without space around it. */
	| { kind: 'paragraph'; tight?: boolean; children: Inline[] }
	| { kind: 'code' | 'plain'; text: string }
	| { kind: 'quote'; children: Block[] }
	| { kind: 'list'; ordered: boolean; start: number; items: ListItem[] }
	| { kind: 'table'; align: Align[]; header: Inline[][]; rows: Inline[][][] }
	| { kind: 'rule' };

/** What is nested deeper is shown as it was written. */
const MAX_DEPTH = 12;

const NAMED: Record<string, string> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
	nbsp: '\u00a0',
	copy: '©',
	reg: '®',
	trade: '™',
	hellip: '…',
	ndash: '–',
	mdash: '—',
	laquo: '«',
	raquo: '»',
	bdquo: '„',
	ldquo: '“',
	rdquo: '”',
	euro: '€',
	deg: '°',
	times: '×',
	rarr: '→',
	larr: '←'
};

/** `&amp;`, `&#8211;` and the like as the characters they stand for; what is not known stays. */
function decode(text: string): string {
	return text.replace(/&(?:#(\d{1,7})|#[xX]([\da-fA-F]{1,6})|([a-zA-Z]{2,8}));/g, (whole, dec, hex, name) => {
		if (name) return NAMED[name] ?? whole;
		const code = dec ? Number(dec) : parseInt(hex, 16);
		return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
			? String.fromCodePoint(code)
			: '\ufffd';
	});
}

/** The address a link may lead to, or null: never `javascript:` and the like, nor a place inside the app. */
export function safeHref(raw: string): string | null {
	try {
		const url = new URL(decode(raw));
		return ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url.href : null;
	} catch {
		return null;
	}
}

const textOf = (token: Token): Inline => ({ kind: 'text', text: token.raw });

function inline(tokens: Token[] | undefined, depth: number): Inline[] {
	return (tokens ?? []).flatMap((token): Inline | Inline[] => {
		if (depth > MAX_DEPTH) return textOf(token);
		switch (token.type) {
			case 'text':
				return token.tokens
					? inline(token.tokens, depth + 1)
					: { kind: 'text', text: decode((token as Tokens.Text).text) };
			case 'escape':
				return { kind: 'text', text: (token as Tokens.Escape).text };
			case 'codespan':
				return { kind: 'code', text: (token as Tokens.Codespan).text };
			case 'br':
				return { kind: 'break' };
			case 'strong':
			case 'em':
			case 'del':
				return { kind: token.type, children: inline(token.tokens, depth + 1) };
			case 'link':
			case 'image': {
				const { href, text } = token as Tokens.Link | Tokens.Image;
				const safe = safeHref(href);
				if (token.type === 'link') {
					const children = inline(token.tokens, depth + 1);
					return safe && children.length ? { kind: 'link', href: safe, children } : children;
				}
				const label: Inline = { kind: 'text', text: decode(text) || decode(href) };
				return safe ? { kind: 'link', href: safe, children: [label] } : label;
			}
			case 'checkbox':
				return [];
			default:
				return textOf(token); // HTML, and whatever a newer `marked` may add
		}
	});
}

/** A link inside a link (a picture that leads somewhere) is not possible on a page: the outer one counts. */
function withoutLinks(children: Inline[]): Inline[] {
	return children.flatMap((c) => {
		if (c.kind === 'link') return withoutLinks(c.children);
		return 'children' in c ? { ...c, children: withoutLinks(c.children) } : c;
	});
}
function oneLink(children: Inline[]): Inline[] {
	return children.map((c) => {
		if (!('children' in c)) return c;
		return { ...c, children: c.kind === 'link' ? withoutLinks(c.children) : oneLink(c.children) };
	});
}
const line = (tokens: Token[] | undefined, depth: number) => oneLink(inline(tokens, depth));

function blocks(tokens: Token[], depth: number): Block[] {
	return tokens.flatMap((token): Block | Block[] => {
		if (depth > MAX_DEPTH) return { kind: 'plain', text: token.raw };
		switch (token.type) {
			case 'space':
			case 'def':
			case 'checkbox':
				return [];
			case 'heading':
				return {
					kind: 'heading',
					level: (token as Tokens.Heading).depth, // until `outline`
					children: line(token.tokens, depth)
				};
			case 'paragraph':
				return { kind: 'paragraph', children: line(token.tokens, depth) };
			case 'text':
				return { kind: 'paragraph', tight: true, children: line(token.tokens ?? [token], depth) };
			case 'code':
				return { kind: 'code', text: (token as Tokens.Code).text };
			case 'blockquote':
				return { kind: 'quote', children: blocks(token.tokens ?? [], depth + 1) };
			case 'list': {
				const list = token as Tokens.List;
				return {
					kind: 'list',
					ordered: list.ordered,
					start: Number(list.start) || (list.start === 0 ? 0 : 1),
					items: list.items.map((item) => ({
						checked: item.task ? !!item.checked : null,
						children: blocks(item.tokens, depth + 1)
					}))
				};
			}
			case 'table': {
				const table = token as Tokens.Table;
				const cells = (row: Tokens.TableCell[]) => row.map((cell) => line(cell.tokens, depth));
				return {
					kind: 'table',
					align: table.align,
					header: cells(table.header),
					rows: table.rows.map(cells)
				};
			}
			case 'hr':
				return { kind: 'rule' };
			default:
				return { kind: 'plain', text: token.raw.trim() };
		}
	});
}

/** Heading levels as an outline: `#` and then `####` is one step down, whichever marks the writer liked. */
function outline(parts: Block[], open: number[] = []): Block[] {
	for (const part of parts) {
		if (part.kind === 'heading') {
			while (open.length && open[open.length - 1] >= part.level) open.pop();
			open.push(part.level);
			part.level = Math.min(open.length + 1, 6);
		} else if (part.kind === 'quote') outline(part.children, open);
		else if (part.kind === 'list') for (const item of part.items) outline(item.children, open);
	}
	return parts;
}

/** The parts of a Markdown text. One that cannot be read (nested without end) is shown as it was written. */
export function parseMarkdown(text: string): Block[] {
	try {
		return outline(blocks(lexer(text, { gfm: true }), 0));
	} catch {
		return [{ kind: 'plain', text }];
	}
}
