import { fmt, t } from './i18n/index';
import type { ItemType } from './types-misc';

/** Markdown documents of tasks, projects and ideas: where they are, and what the editor does with a text. */

/** The longest text, in characters (MAX_DOCUMENT in the backend). */
export const MAX_DOCUMENT = 100_000;
/** Documents one item can have (MAX_DOCUMENTS in the backend). */
export const MAX_DOCUMENTS = 100;
export const MAX_DOCUMENT_TITLE = 255;

/** Ideas have routes of their own, because other people can read them. */
export const documentsPath = (type: ItemType, itemId: number | string) =>
	`/${type === 'idea' ? 'ideas' : 'nodes'}/${itemId}/documents`;

const FOLDER: Record<ItemType, string> = { task: 'tasks', project: 'projects', idea: 'ideas' };

export const documentHref = (type: ItemType, itemId: number | string, id: number) =>
	`/${FOLDER[type]}/${itemId}/documents/${id}`;

/** The place where the documents of an item are listed. */
export const documentsHref = (type: ItemType, itemId: number | string) =>
	({
		task: `/tasks/${itemId}?tab=documents`,
		project: `/projects/${itemId}?view=documents`,
		idea: `/ideas?documents=${itemId}#idea-${itemId}`
	})[type];

/** The name of the file a document is downloaded as. */
export function fileNameOf(title: string): string {
	const name = title
		.replace(/[\\/:*?"<>|\p{Cc}\p{Cf}]/gu, ' ')
		.replace(/\s+/g, ' ')
		.replace(/^[ .]+|[ .]+$/g, '')
		.slice(0, 120)
		.trim();
	return `${name || 'document'}.md`;
}

/** A text file as a new document, named after it. Throws what is wrong with it, in words for the user. */
export async function readDocumentFile(file: File): Promise<{ title: string; content: string }> {
	const { name } = file;
	const tooLong = () => new Error(t('documents.import.tooLong', { name, max: fmt.number(MAX_DOCUMENT) }));
	if (file.size > MAX_DOCUMENT * 4) throw tooLong(); // no character takes more bytes
	let content: string;
	try {
		content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
	} catch {
		throw new Error(t('documents.import.notText', { name }));
	}
	if (content.includes('\0')) throw new Error(t('documents.import.notText', { name }));
	if (content.length > MAX_DOCUMENT) throw tooLong();
	const title = name.replace(/\.(md|markdown|txt)$/i, '').trim() || name;
	return { title: title.slice(0, MAX_DOCUMENT_TITLE), content };
}

export const FORMATS = ['heading', 'bold', 'italic', 'list', 'checklist', 'link', 'code'] as const;
export type Format = (typeof FORMATS)[number];

const AROUND = { bold: '**', italic: '*', code: '`' } as const;
const BEFORE_LINE = { heading: '## ', list: '- ', checklist: '- [ ] ' } as const;

export interface Edited {
	text: string;
	start: number;
	end: number;
}

/**
 * What a button of the toolbar makes of a text whose characters `start` to `end` are selected, and what is selected
 * then. The same button takes its marks away again.
 */
export function applyFormat(text: string, start: number, end: number, format: Format): Edited {
	const replace = (from: number, to: number, by: string, selected: [number, number]): Edited => ({
		text: text.slice(0, from) + by + text.slice(to),
		start: selected[0],
		end: selected[1]
	});
	const chosen = text.slice(start, end);

	if (format === 'heading' || format === 'list' || format === 'checklist') {
		const mark = BEFORE_LINE[format];
		const from = text.lastIndexOf('\n', start - 1) + 1;
		// A selection that ends at the start of a line does not mean that line.
		const last = end > start && text[end - 1] === '\n' ? end - 1 : end;
		const next = text.indexOf('\n', last);
		const to = next < 0 ? text.length : next;
		const lines = text.slice(from, to).split('\n');
		const has = (l: string) => l.startsWith(mark) && (format !== 'list' || !/^- \[[ xX]\] /.test(l));
		const on = lines.every((l) => has(l) || (!l.trim() && lines.length > 1));
		const made = lines.map((l) => {
			if (on) return has(l) ? l.slice(mark.length) : l;
			if (!l.trim() && lines.length > 1) return l;
			// One kind of line instead of another.
			return mark + (format === 'heading' ? l.replace(/^#+ +/, '') : l.replace(/^- (\[[ xX]\] )?/, ''));
		});
		const by = made.join('\n');
		if (start !== end) return replace(from, to, by, [from, from + by.length]);
		const at = Math.max(from, start + by.length - (to - from));
		return replace(from, to, by, [at, at]);
	}

	if (format === 'link') {
		const isAddress = /^(https?:\/\/|mailto:)\S+$/.test(chosen);
		const label = isAddress ? '' : chosen;
		const address = isAddress ? chosen : 'https://';
		const by = `[${label}](${address})`;
		// Next comes what is missing: the name of the link, or its address.
		const at = isAddress || !label ? start + 1 : start + label.length + 3;
		return replace(start, end, by, [at, isAddress || !label ? at : at + address.length]);
	}

	if (format === 'code' && chosen.includes('\n')) {
		const by = `\`\`\`\n${chosen}\n\`\`\``;
		return replace(start, end, by, [start + 4, start + 4 + chosen.length]);
	}
	const mark = AROUND[format];
	const n = mark.length;
	const marked = (from: number, to: number) =>
		text.slice(from - n, from) === mark &&
		text.slice(to, to + n) === mark &&
		// `**bold**` is not italic.
		(format !== 'italic' || text[from - 2] !== '*' || text[to + 1] !== '*');
	if (start >= n && marked(start, end)) return replace(start - n, end + n, chosen, [start - n, end - n]);
	return replace(start, end, mark + chosen + mark, [start + n, end + n]);
}
