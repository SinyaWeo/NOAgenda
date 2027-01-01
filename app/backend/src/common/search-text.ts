/** Most words of a search that count; each one is looked for in every candidate. */
const MAX_SEARCH_WORDS = 10;

/** The words of a search, each once. */
export function searchWords(text = ''): string[] {
  return [...new Set(text.split(/\s+/).filter(Boolean))].slice(0, MAX_SEARCH_WORDS);
}

/** Text to look for with LIKE, taken literally. */
export const likeText = (text: string) => text.replace(/[\\%_]/g, (c) => '\\' + c);
