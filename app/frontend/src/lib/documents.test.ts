import { describe, expect, it } from 'vitest';
import {
	MAX_DOCUMENT,
	applyFormat,
	documentHref,
	documentsPath,
	fileNameOf,
	readDocumentFile,
	type Format
} from './documents';

/** `|` marks the selection, as in `a |b| c` (or `a | c` for the cursor alone). */
function press(marked: string, format: Format): string {
	const parts = marked.split('|');
	const start = parts[0].length;
	const end = parts.length > 2 ? start + parts[1].length : start;
	const now = applyFormat(parts.join(''), start, end, format);
	const inner = now.text.slice(now.start, now.end);
	return `${now.text.slice(0, now.start)}|${inner}${inner ? '|' : ''}${now.text.slice(now.end)}`;
}

describe('applyFormat', () => {
	it('puts marks around the selection, and takes them away again', () => {
		expect(press('a |b| c', 'bold')).toBe('a **|b|** c');
		expect(press('a **|b|** c', 'bold')).toBe('a |b| c');
		expect(press('a *|b|* c', 'italic')).toBe('a |b| c');
		expect(press('a **|b|** c', 'italic')).toBe('a ***|b|*** c');
		expect(press('|x|', 'code')).toBe('`|x|`');
		expect(press('|a\nb|', 'code')).toBe('```\n|a\nb|\n```');
		expect(press('a |', 'bold')).toBe('a **|**');
	});

	it('marks whole lines', () => {
		expect(press('one\ntw|o\nthree', 'heading')).toBe('one\n## tw|o\nthree');
		expect(press('## tw|o', 'heading')).toBe('tw|o');
		expect(press('# tw|o', 'heading')).toBe('## tw|o');
		expect(press('a|b\n\nc|d\ne', 'list')).toBe('|- ab\n\n- cd|\ne');
		expect(press('|- ab\n\n- cd|\ne', 'list')).toBe('|ab\n\ncd|\ne');
		expect(press('|- a\n|b', 'checklist')).toBe('|- [ ] a|\nb');
		expect(press('|- [ ] a|', 'list')).toBe('|- a|');
		expect(press('|', 'list')).toBe('- |');
	});

	it('asks for the missing half of a link', () => {
		expect(press('see |this|', 'link')).toBe('see [this](|https://|)');
		expect(press('see |https://a.example|', 'link')).toBe('see [|](https://a.example)');
		expect(press('|', 'link')).toBe('[|](https://)');
	});
});

describe('files', () => {
	const file = (name: string, ...parts: BlobPart[]) => new File(parts, name);

	it('reads a text, named after its file', async () => {
		expect(await readDocumentFile(file('Plan zahrady.md', '\ufeff# Růže\n'))).toEqual({
			title: 'Plan zahrady',
			content: '# Růže\n'
		});
		expect((await readDocumentFile(file('.md', 'x'))).title).toBe('.md');
		expect((await readDocumentFile(file('notes.v2.TXT', 'x'))).title).toBe('notes.v2');
	});

	it('says what is wrong with a file', async () => {
		await expect(readDocumentFile(file('a.md', new Uint8Array([0xff, 0xfe, 0x41])))).rejects.toThrow('UTF-8');
		await expect(readDocumentFile(file('a.md', 'a\0b'))).rejects.toThrow('UTF-8');
		await expect(readDocumentFile(file('a.md', 'x'.repeat(MAX_DOCUMENT + 1)))).rejects.toThrow('longer');
	});

	it('gives a download a name every system takes', () => {
		expect(fileNameOf('Plan: a/b?')).toBe('Plan a b.md');
		expect(fileNameOf('..\u202e')).toBe('document.md');
		expect(fileNameOf('Příliš žluťoučký')).toBe('Příliš žluťoučký.md');
	});
});

it('knows where documents are', () => {
	expect(documentsPath('task', 3)).toBe('/nodes/3/documents');
	expect(documentsPath('idea', 3)).toBe('/ideas/3/documents');
	expect(documentHref('project', 3, 8)).toBe('/projects/3/documents/8');
});
