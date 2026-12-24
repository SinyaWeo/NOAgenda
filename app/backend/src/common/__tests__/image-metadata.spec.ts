import { exifOrientation, stripImageMetadata } from '../image-metadata';

const SECRET = 'GPS 50.0875 14.4213';
const u16 = (n: number) => Buffer.from([n >> 8, n & 255]);
const u32 = (n: number) => Buffer.concat([u16(n >>> 16), u16(n & 0xffff)]);
const text = (s: string) => Buffer.from(s, 'latin1');

/** An EXIF block with an orientation and, behind it, something private. */
function tiff(orientation: number): Buffer {
  const entry = Buffer.concat([u16(0x0112), u16(3), u32(1), u16(orientation), u16(0)]);
  return Buffer.concat([text('MM'), u16(42), u32(8), u16(1), entry, u32(0), text(SECRET)]);
}

describe('stripImageMetadata', () => {
  describe('JPEG', () => {
    const segment = (marker: number, body: Buffer) =>
      Buffer.concat([Buffer.from([0xff, marker]), u16(body.length + 2), body]);
    const SOI = Buffer.from([0xff, 0xd8]);
    const EOI = Buffer.from([0xff, 0xd9]);
    const jfif = segment(0xe0, text('JFIF\0'));
    const icc = segment(0xe2, text('ICC_PROFILE\0colours'));
    const table = segment(0xdb, text('table'));
    // Stuffed 0xff00 and a restart marker are picture data.
    const scan = Buffer.concat([segment(0xda, text('sos')), Buffer.from([1, 0xff, 0, 2, 0xff, 0xd0, 3])]);
    const exif = (o: number) => segment(0xe1, Buffer.concat([text('Exif\0\0'), tiff(o)]));
    const privateParts = [segment(0xe1, text(`http://ns.adobe.com/xap/1.0/\0${SECRET}`)), segment(0xfe, text(SECRET))];

    it('drops position, XMP, comments and what follows the picture; keeps pixels and colours', () => {
      const file = Buffer.concat([SOI, jfif, exif(1), ...privateParts, icc, table, scan, EOI, text(`video ${SECRET}`)]);
      expect(stripImageMetadata(file, 'image/jpeg')).toEqual(Buffer.concat([SOI, jfif, icc, table, scan, EOI]));
    });

    it('a turned photo stays turned', () => {
      const out = stripImageMetadata(Buffer.concat([SOI, exif(6), table, scan, EOI]), 'image/jpeg')!;
      expect(out.includes('GPS')).toBe(false);
      expect(exifOrientation(out.subarray(out.indexOf('Exif') + 6))).toBe(6);
      expect(stripImageMetadata(out, 'image/jpeg')).toEqual(out);
    });

    it('a cut or damaged file is refused', () => {
      const file = Buffer.concat([SOI, jfif, table, scan, EOI]);
      for (const cut of [2, 6, 20, file.length - 2]) {
        expect(stripImageMetadata(file.subarray(0, cut), 'image/jpeg')).toBeNull();
      }
    });
  });

  describe('PNG', () => {
    const chunk = (type: string, body: Buffer) => Buffer.concat([u32(body.length), text(type), body, u32(0)]);
    const head = Buffer.concat([text('\x89PNG\r\n\x1a\n'), chunk('IHDR', Buffer.alloc(13))]);
    const rest = Buffer.concat([chunk('IDAT', text('pixels')), chunk('IEND', Buffer.alloc(0))]);

    it('drops EXIF and texts, and what follows the picture', () => {
      const file = Buffer.concat([head, chunk('eXIf', tiff(1)), chunk('tEXt', text(SECRET)), rest, text(SECRET)]);
      expect(stripImageMetadata(file, 'image/png')).toEqual(Buffer.concat([head, rest]));
    });

    it('a cut file is refused', () => {
      expect(stripImageMetadata(Buffer.concat([head, rest]).subarray(0, 50), 'image/png')).toBeNull();
    });
  });

  describe('WebP', () => {
    const le32 = (n: number) => u32(n).reverse();
    const chunk = (type: string, body: Buffer) =>
      Buffer.concat([text(type), le32(body.length), body, Buffer.alloc(body.length % 2)]);
    const webp = (...chunks: Buffer[]) => {
      const data = Buffer.concat(chunks);
      return Buffer.concat([text('RIFF'), le32(data.length + 4), text('WEBP'), data]);
    };
    const vp8x = (flags: number) => chunk('VP8X', Buffer.concat([Buffer.from([flags]), Buffer.alloc(9)]));
    const pixels = chunk('VP8 ', text('odd'));

    it('drops EXIF and XMP and says so in the header', () => {
      const file = webp(vp8x(0x1c), pixels, chunk('EXIF', tiff(1)), chunk('XMP ', text(SECRET)));
      expect(stripImageMetadata(file, 'image/webp')).toEqual(webp(vp8x(0x10), pixels));
    });

    it('a turned photo stays turned', () => {
      const out = stripImageMetadata(webp(vp8x(0x0c), pixels, chunk('EXIF', tiff(8))), 'image/webp')!;
      expect(out.includes('GPS')).toBe(false);
      expect(exifOrientation(out.subarray(out.indexOf('EXIF') + 8))).toBe(8);
      expect(out.readUInt32LE(4)).toBe(out.length - 8);
    });

    it('a cut file is refused', () => {
      expect(stripImageMetadata(webp(vp8x(0), pixels).subarray(0, 40), 'image/webp')).toBeNull();
    });
  });
});
