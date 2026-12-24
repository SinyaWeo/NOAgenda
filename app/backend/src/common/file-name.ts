/** What multer needs to read names as browsers send them; without it "é" becomes "Ã©". */
export const UTF8_FILE_NAMES = { defParamCharset: 'utf8' } as const;

const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/** A file name as shown and stored: without control characters or ones that turn the text around ("txt.exe" as "exe.txt"). */
export function cleanFileName(name: string): string {
  return name.replace(HIDDEN, '').trim() || 'file';
}

/**
 * The real name behind one whose UTF-8 bytes were read as latin1, or null when it is not such a name (then it must
 * stay as it is). Used by the migration that repairs names stored before `UTF8_FILE_NAMES`.
 */
export function repairFileName(name: string): string | null {
  // eslint-disable-next-line no-control-regex
  if (!/[\x80-\xff]/.test(name) || /[^\x00-\xff]/.test(name)) return null;
  try {
    return cleanFileName(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(name, 'latin1')));
  } catch {
    return null;
  }
}
