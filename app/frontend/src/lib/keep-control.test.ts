import { describe, expect, it } from 'vitest';
import { giveBack } from './draft';
import { showSaved } from './keep-control';

const select = (value: string) => ({ value }) as HTMLSelectElement;
const box = (checked: boolean) => ({ value: 'on', checked }) as HTMLInputElement;

describe('showSaved', () => {
	it('shows the value the item has once the work is over', async () => {
		const control = select('done');
		let status = 'open';
		await showSaved(
			control,
			Promise.resolve().then(() => (status = 'in_progress')),
			() => status
		);
		expect(control.value).toBe('in_progress');
	});

	it('puts a checkbox back also when the work fails', async () => {
		const control = box(true);
		await expect(showSaved(control, Promise.reject(new Error('refused')), () => false)).rejects.toThrow();
		expect(control).toEqual({ value: 'on', checked: false });
	});
});

describe('giveBack', () => {
	it('gives the text back to an empty field', () => {
		expect(giveBack('milk', ' ')).toBe('milk');
	});
	it('loses neither text when something was typed meanwhile', () => {
		expect(giveBack('milk', 'bread')).toBe('milk bread');
		expect(giveBack('milk', 'bread', '\n')).toBe('milk\nbread');
	});
});
