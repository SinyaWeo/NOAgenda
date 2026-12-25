import { beforeEach, describe, expect, it, vi } from 'vitest';
import { keepUtc, zoneToOffer } from './zone-question';

const kept = new Map<string, string>();
beforeEach(() => {
	kept.clear();
	vi.stubGlobal('localStorage', {
		getItem: (k: string) => kept.get(k) ?? null,
		setItem: (k: string, v: string) => void kept.set(k, v)
	});
});

describe('zoneToOffer', () => {
	it('offers the zone of the device to an account in UTC', () => {
		expect(zoneToOffer({ id: 1, timezone: 'UTC' }, 'Europe/Prague')).toBe('Europe/Prague');
		expect(zoneToOffer({ id: 1, timezone: 'Etc/UTC' }, 'Asia/Tokyo')).toBe('Asia/Tokyo');
	});

	it('asks nothing when a zone was chosen or the device is in UTC too', () => {
		expect(zoneToOffer({ id: 1, timezone: 'America/New_York' }, 'Europe/Prague')).toBeNull();
		expect(zoneToOffer({ id: 1, timezone: 'UTC' }, 'Etc/GMT')).toBeNull();
	});

	it('is answered per account', () => {
		keepUtc(1);
		expect(zoneToOffer({ id: 1, timezone: 'UTC' }, 'Europe/Prague')).toBeNull();
		expect(zoneToOffer({ id: 2, timezone: 'UTC' }, 'Europe/Prague')).toBe('Europe/Prague');
	});

	it('does not ask where the answer cannot be remembered', () => {
		vi.stubGlobal('localStorage', {
			getItem: () => {
				throw new Error('blocked');
			}
		});
		expect(zoneToOffer({ id: 1, timezone: 'UTC' }, 'Europe/Prague')).toBeNull();
	});
});
