/** Text for comparing what somebody typed with a name: case and accents do not matter. */
export const fold = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
