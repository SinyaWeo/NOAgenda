import type { SniffedType } from './file-sniff';

/**
 * The picture without what a camera or editor wrote into it (position, device, time, author, a thumbnail), or null when
 * the file is damaged. The pixels are not touched. The turn of a photo (EXIF orientation) and colour profiles stay,
 * since without them the picture looks different. A GIF has no place for a position and is returned as it is.
 */
export function stripImageMetadata(file: Buffer, type: SniffedType): Buffer | null {
  try {
    if (type === 'image/jpeg') return stripJpeg(file);
    if (type === 'image/png') return stripPng(file);
    if (type === 'image/webp') return stripWebp(file);
    return type === 'image/gif' ? file : null;
  } catch {
    return null; // a length pointed outside the file
  }
}

/** The orientation (2-8) in an EXIF block that starts at its TIFF header; 1 (upright) when there is none. */
export function exifOrientation(tiff: Buffer): number {
  try {
    const little = tiff.toString('latin1', 0, 2) === 'II';
    const u16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
    const u32 = (at: number) => (little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));
    const ifd = u32(4);
    for (let i = 0, n = u16(ifd); i < n; i++) {
      const at = ifd + 2 + i * 12;
      if (u16(at) === 0x0112) {
        const value = u16(at + 8);
        return value >= 1 && value <= 8 ? value : 1;
      }
    }
  } catch {
    // damaged EXIF: treated as upright
  }
  return 1;
}

/** An EXIF block that says nothing but the orientation. */
function orientationOnly(orientation: number): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write('MM', 0, 'latin1');
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(1, 8); // one entry
  tiff.writeUInt16BE(0x0112, 10);
  tiff.writeUInt16BE(3, 12); // SHORT
  tiff.writeUInt32BE(1, 14);
  tiff.writeUInt16BE(orientation, 18);
  return tiff;
}

const EXIF = Buffer.from('Exif\0\0', 'latin1');

function stripJpeg(b: Buffer): Buffer | null {
  const out: Buffer[] = [b.subarray(0, 2)];
  let orientation = 1;
  let at = 2;
  for (;;) {
    if (b.readUInt8(at) !== 0xff) return null;
    const marker = b.readUInt8(at + 1);
    if (marker === 0xff) {
      at++; // fill byte
      continue;
    }
    if (marker === 0xd9) {
      // The end of the picture: what follows (a video, a second picture) is not kept.
      out.push(b.subarray(at, at + 2));
      if (orientation > 1) {
        const body = Buffer.concat([EXIF, orientationOnly(orientation)]);
        const head = Buffer.from([0xff, 0xe1, 0, 0]);
        head.writeUInt16BE(body.length + 2, 2);
        out.splice(1, 0, head, body);
      }
      return Buffer.concat(out);
    }
    const length = b.readUInt16BE(at + 2);
    const end = at + 2 + length;
    if (length < 2 || end > b.length) return null;
    const body = b.subarray(at + 4, end);
    if (marker === 0xe1 && body.subarray(0, 6).equals(EXIF)) orientation = exifOrientation(body.subarray(6));
    // Kept: everything but comments and application data, of which only JFIF, the colour profile and Adobe's transform.
    const app = marker >= 0xe0 && marker <= 0xef;
    const needed =
      marker === 0xe0 || marker === 0xee || (marker === 0xe2 && body.toString('latin1', 0, 11) === 'ICC_PROFILE');
    if (marker !== 0xfe && (!app || needed)) out.push(b.subarray(at, end));
    at = end;
    if (marker !== 0xda) continue;
    // Picture data: up to the next marker that is not a stuffed byte or a restart.
    const start = at;
    for (;;) {
      at = b.indexOf(0xff, at);
      if (at < 0) return null;
      const next = b.readUInt8(at + 1);
      if (next !== 0 && !(next >= 0xd0 && next <= 0xd7)) break;
      at += 2;
    }
    out.push(b.subarray(start, at));
  }
}

const PNG_METADATA = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);

function stripPng(b: Buffer): Buffer | null {
  const out: Buffer[] = [b.subarray(0, 8)];
  for (let at = 8; ;) {
    const end = at + 12 + b.readUInt32BE(at);
    const type = b.toString('latin1', at + 4, at + 8);
    if (end > b.length) return null;
    if (!PNG_METADATA.has(type)) out.push(b.subarray(at, end));
    if (type === 'IEND') return Buffer.concat(out);
    at = end;
  }
}

function stripWebp(b: Buffer): Buffer | null {
  const end = 8 + b.readUInt32LE(4);
  if (end > b.length) return null;
  const chunks: Buffer[] = [];
  let orientation = 1;
  let flags: Buffer | null = null;
  for (let at = 12; at < end;) {
    const type = b.toString('latin1', at, at + 4);
    const size = b.readUInt32LE(at + 4);
    const next = at + 8 + size + (size % 2);
    if (at + 8 + size > end) return null;
    const chunk = Buffer.from(b.subarray(at, next));
    if (type === 'EXIF') {
      const body = b.subarray(at + 8, at + 8 + size);
      orientation = exifOrientation(body.subarray(0, 6).equals(EXIF) ? body.subarray(6) : body);
    } else if (type !== 'XMP ') {
      if (type === 'VP8X') flags = chunk;
      chunks.push(chunk);
    }
    at = next;
  }
  if (!chunks.length) return null;
  if (flags) flags[8] &= ~0x0c; // says that there is EXIF and XMP
  if (flags && orientation > 1) {
    flags[8] |= 0x08;
    const head = Buffer.alloc(8);
    head.write('EXIF', 0, 'latin1');
    const body = orientationOnly(orientation);
    head.writeUInt32LE(body.length, 4);
    chunks.push(head, body);
  }
  const data = Buffer.concat(chunks);
  const head = Buffer.from(b.subarray(0, 12));
  head.writeUInt32LE(data.length + 4, 4);
  return Buffer.concat([head, data]);
}
