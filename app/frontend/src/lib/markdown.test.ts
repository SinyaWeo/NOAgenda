import { describe, expect, it } from 'vitest';
import { parseMarkdown, safeHref, type Block, type Inline } from './markdown';

const first = (text: string) => parseMarkdown(text)[0];
const inlineOf = (text: string) => (first(text) as { children: Inline[] }).children;
const text = (text: string): Inline => ({ kind: 'text', text });

/** How deep the parts are nested, and every link there is. */
function measure(parts: (Block | Inline)[]): { depth: number; links: string[] } {
	let depth = 0;
	const links: string[] = [];
	for (const part of parts) {
		const inside: (Block | Inline)[] = [
			...('children' in part ? part.children : []),
			...(part.kind === 'list' ? part.items.flatMap((i) => i.children) : []),
			...(part.kind === 'table' ? [...part.header, ...part.rows.flat()].flat() : [])
		];
		if (part.kind === 'link') links.push(part.href);
		const below = measure(inside);
		depth = Math.max(depth, below.depth + 1);
		links.push(...below.links);
	}
	return { depth, links };
}

describe('parseMarkdown', () => {
	it('reads the usual parts', () => {
		expect(parseMarkdown('# Plan\n\nSome *soft*, **strong**, ~~old~~ and `a&amp;b`.\n\n---')).toEqual([
			{ kind: 'heading', level: 2, children: [text('Plan')] },
			{
				kind: 'paragraph',
				children: [
					text('Some '),
					{ kind: 'em', children: [text('soft')] },
					text(', '),
					{ kind: 'strong', children: [text('strong')] },
					text(', '),
					{ kind: 'del', children: [text('old')] },
					text(' and '),
					{ kind: 'code', text: 'a&amp;b' },
					text('.')
				]
			},
			{ kind: 'rule' }
		]);
		const levels = (text: string) => parseMarkdown(text).map((b) => (b.kind === 'heading' ? b.level : 0));
		expect(levels('### a\n##### b\n### c\n# d\n## e')).toEqual([2, 3, 2, 2, 3]);
		expect(levels('# a\n## b\n### c\n#### d\n##### e\n###### f')).toEqual([2, 3, 4, 5, 6, 6]);
		expect(first('> quoted')).toMatchObject({ kind: 'quote', children: [{ kind: 'paragraph' }] });
		expect(first('```js\nlet a = "<b>";\n```')).toEqual({ kind: 'code', text: 'let a = "<b>";' });
	});

	it('reads lists, checklists and tables', () => {
		expect(first('3. three\n4. four')).toMatchObject({ kind: 'list', ordered: true, start: 3 });
		expect(first('- [x] done\n- [ ] not yet\n- other')).toMatchObject({
			ordered: false,
			items: [
				{ checked: true, children: [{ kind: 'paragraph', tight: true, children: [text('done')] }] },
				{ checked: false },
				{ checked: null }
			]
		});
		expect(first('|a|b|\n|:-|-:|\n|1|**2**|')).toEqual({
			kind: 'table',
			align: ['left', 'right'],
			header: [[text('a')], [text('b')]],
			rows: [[[text('1')], [{ kind: 'strong', children: [text('2')] }]]]
		});
	});

	it('shows characters written as entities, once', () => {
		expect(inlineOf('a &amp; b &#8211; &#x1F600; &nope; &#0;')).toEqual([text('a & b – 😀 &nope; \ufffd')]);
		expect(inlineOf('&amp;lt;')).toEqual([text('&lt;')]);
		expect(inlineOf('\\*not soft\\*')).toEqual([text('*'), text('not soft'), text('*')]);
	});

	it('shows HTML as text', () => {
		expect(parseMarkdown('<script>alert(1)</script>')).toEqual([
			{ kind: 'plain', text: '<script>alert(1)</script>' }
		]);
		expect(inlineOf('a <img src=x onerror=alert(1)> b')).toEqual([
			text('a '),
			text('<img src=x onerror=alert(1)>'),
			text(' b')
		]);
	});

	it('links only to the web and to email addresses', () => {
		expect(inlineOf('[a](https://example.com/x?y=1&amp;z=2)')).toEqual([
			{ kind: 'link', href: 'https://example.com/x?y=1&z=2', children: [text('a')] }
		]);
		expect(measure(parseMarkdown('<me@example.com> www.example.com')).links).toEqual([
			'mailto:me@example.com',
			'http://www.example.com/'
		]);
		for (const href of [
			'javascript:alert(1)',
			'JaVaScRiPt:alert(1)',
			'&#106;avascript:alert(1)',
			'java&#10;script:alert(1)',
			'&#1;javascript:alert(1)',
			'data:text/html,<script>alert(1)</script>',
			'vbscript:x',
			'blob:https://example.com/1',
			'file:///etc/passwd',
			'//example.com/x',
			'/admin/users',
			'#top',
			'tasks/1'
		]) {
			expect(safeHref(href), href).toBeNull();
			expect(measure(parseMarkdown(`[a](<${href}>) ![b](<${href}>)`)).links, href).toEqual([]);
		}
		expect(inlineOf('[a **b**](javascript:x)')).toEqual([
			text('a '),
			{ kind: 'strong', children: [text('b')] }
		]);
	});

	it('makes a picture a link, never a link inside a link', () => {
		expect(inlineOf('![Chart](https://example.com/c.png)')).toEqual([
			{ kind: 'link', href: 'https://example.com/c.png', children: [text('Chart')] }
		]);
		expect(inlineOf('[![Chart](https://example.com/c.png)](https://example.com/page)')).toEqual([
			{ kind: 'link', href: 'https://example.com/page', children: [text('Chart')] }
		]);
	});

	it('stays fast and shallow whatever it gets', () => {
		const N = 100_000;
		const deep = Array.from({ length: 300 }, (_, i) => `${' '.repeat(i * 2)}- a`).join('\n');
		const hostile = [
			'>',
			'[',
			'*',
			'*a ',
			'**a _b ',
			'`',
			'` ',
			'<',
			'<a ',
			'<!--',
			'![',
			'](',
			'[a](b ',
			'~~a ',
			'- ',
			'- a\n',
			'|a',
			'&#',
			'a@',
			'[a]: b\n',
			'\n ',
			'a*',
			'***a***',
			'[![a](http://b.c)](http://d.e) '
		].map((part) => part.repeat(Math.floor(N / part.length)));
		for (const sample of [...hostile, deep, '>'.repeat(200) + 'a', `|a|\n|-|\n${'|1|\n'.repeat(20_000)}`]) {
			const started = performance.now();
			const parts = parseMarkdown(sample);
			expect(performance.now() - started, sample.slice(0, 20)).toBeLessThan(2000);
			expect(measure(parts).depth, sample.slice(0, 20)).toBeLessThan(40);
		}
	});
});
