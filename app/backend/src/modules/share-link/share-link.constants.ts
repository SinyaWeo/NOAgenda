/** Prefix of the raw token in a share URL (tells it apart from API tokens and calendar feeds). */
export const SHARE_TOKEN_PREFIX = 'nos_';
export const SHARE_TOKEN_PATTERN = /^nos_[a-f0-9]{48}$/;
/** Admin setting: 'false' turns every public link off (they are kept and work again when it is back on). */
export const PUBLIC_SHARE_LINKS_KEY = 'publicShareLinks';
export const SHARE_LINKS_DISABLED = 'Public share links are turned off by the administrator';
export const SHARE_LINK_EXPIRY_PAST = 'The expiry must be in the future';

/** Public links are on unless the stored setting says 'false'. */
export function shareLinksEnabled(value: string | null): boolean {
  return value !== 'false';
}
