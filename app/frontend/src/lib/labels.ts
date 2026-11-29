import { LOCALES, t, translate, type MessageKey } from '#lib/i18n/index.js';
import type { Label } from '#lib/types.js';

/**
 * Labels are either built-in (`builtinKey` set, shared by everyone, shown in the viewer's language) or
 * personal (shown exactly as their owner typed them). The built-in pack is defined in the backend
 * (`modules/label/label.builtins.ts`); its titles live in the catalog under `labels.builtin.<key>`.
 */
type LabelLike = Pick<Label, 'title'> & { builtinKey?: string | null };

const builtinMessage = (key: string) => `labels.builtin.${key}` as MessageKey;

type Translate = (key: MessageKey) => string;

/** The title to show for a label in the current language (or through `tr`). */
export function labelTitle(label: LabelLike, tr: Translate = t): string {
	if (!label.builtinKey) return label.title;
	const key = builtinMessage(label.builtinKey);
	const text = tr(key);
	// A key this frontend does not know yet (newer backend): the stored English title.
	return text === key ? label.title : text;
}

/** Same, for a title and key stored separately (activity entries). */
export function labelTitleOf(title: unknown, builtinKey: unknown, tr: Translate = t): string {
	const text = typeof title === 'string' ? title : '';
	return typeof builtinKey === 'string' && builtinKey ? labelTitle({ title: text, builtinKey }, tr) : text;
}

export function isBuiltinLabel(label: { builtinKey?: string | null }): boolean {
	return !!label.builtinKey;
}

/** Every name a label answers to when typed (quick-add): for a built-in its title in each language. */
export function labelNames(label: LabelLike): string[] {
	if (!label.builtinKey) return [label.title];
	const key = builtinMessage(label.builtinKey);
	const names = new Set([labelTitle(label), label.title]);
	for (const l of LOCALES) {
		const text = translate(l.code, key);
		if (text !== key) names.add(text);
	}
	return [...names];
}
