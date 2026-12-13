const word = (value: number) => {
  const b = Buffer.alloc(2);
  b.writeUInt16BE(value & 65535);
  return b;
};
const long = (value: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(value);
  return b;
};
const section = (body: Buffer) => Buffer.concat([long(body.length), body]);

/** An eight-bit RGB poster with four raster layers and a merged image. */
export function layeredPoster() {
  const width = 320,
    height = 220;
  const header = Buffer.concat([
    Buffer.from('8BPS'),
    word(1),
    Buffer.alloc(6),
    word(3),
    long(height),
    long(width),
    word(8),
    word(3),
    long(0),
    long(0),
  ]);
  const records: Buffer[] = [];
  const channels: Buffer[] = [];
  const composite = Buffer.alloc(width * height * 3);
  function paint(
    name: string,
    left: number,
    top: number,
    w: number,
    h: number,
    color: number[],
    mask: (x: number, y: number) => boolean,
    visible = true,
  ) {
    const data = color.map((v) => Buffer.alloc(w * h, v));
    const alpha = Buffer.alloc(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        if (!mask(x, y)) continue;
        alpha[y * w + x] = 255;
        if (visible)
          color.forEach((value, i) => {
            composite[i * width * height + (y + top) * width + x + left] = value;
          });
      }
    const ids = [-1, 0, 1, 2];
    const planes = [alpha, ...data].map((pixels) => Buffer.concat([word(0), pixels]));
    channels.push(...planes);
    const short = Buffer.from(name.replace(/[^a-z ]/gi, '').trim());
    const unicode = Buffer.concat([long(name.length), Buffer.from(name, 'utf16le').swap16()]);
    const extra = Buffer.concat([
      long(0),
      long(0),
      Buffer.of(short.length),
      short,
      Buffer.alloc((3 - (short.length % 4)) % 4),
      Buffer.from('8BIMluni'),
      section(unicode),
    ]);
    records.push(
      Buffer.concat([
        long(top),
        long(left),
        long(top + h),
        long(left + w),
        word(ids.length),
        ...planes.flatMap((data, i) => [word(ids[i]!), long(data.length)]),
        Buffer.from('8BIMnorm'),
        Buffer.of(255, 0, visible ? 0 : 2, 0),
        section(extra),
      ]),
    );
  }
  paint('Sky', 0, 0, width, height, [83, 131, 157], () => true);
  paint(
    'Hills',
    0,
    103,
    width,
    117,
    [38, 67, 87],
    (x, y) => y > 40 + 27 * Math.sin((x - 130) / 37),
  );
  paint(
    'Sun · 日',
    208,
    32,
    72,
    72,
    [246, 183, 91],
    (x, y) => Math.hypot(x - 35.5, y - 35.5) <= 35.5,
  );
  paint('Guides', 0, 0, width, height, [94, 194, 180], (x, y) => x % 40 <= 1 || y % 40 <= 1, false);
  const layers = section(Buffer.concat([word(records.length), ...records, ...channels]));
  return Buffer.concat([header, section(Buffer.concat([layers, long(0)])), word(0), composite]);
}
