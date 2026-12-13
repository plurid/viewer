/** Two baseline grayscale directories, different orientations, one strip per page. */
export function scanPages(): Buffer {
  const data = Buffer.alloc(8);
  data.write('II');
  data.writeUInt16LE(42, 2);
  data.writeUInt32LE(8, 4);
  const pictures = [
    [320, 420],
    [420, 320],
  ] as const;
  const pages = [data];
  let at = 8;
  for (const [page, [width, height]] of pictures.entries()) {
    const header = 126;
    const tags = [
      [256, 4, width],
      [257, 4, height],
      [258, 3, 8],
      [259, 3, 1],
      [262, 3, 1],
      [273, 4, at + header],
      [277, 3, 1],
      [278, 4, height],
      [279, 4, width * height],
      [284, 3, 1],
    ] as const;
    const image = Buffer.alloc(header + width * height);
    image.writeUInt16LE(tags.length, 0);
    for (const [index, [tag, type, value]] of tags.entries()) {
      const offset = 2 + index * 12;
      image.writeUInt16LE(tag, offset);
      image.writeUInt16LE(type, offset + 2);
      image.writeUInt32LE(1, offset + 4);
      image.writeUInt32LE(value, offset + 8);
    }
    at += image.length;
    if (page + 1 < pictures.length) image.writeUInt32LE(at, header - 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const bar = y > 24 && y < 36 && x > 24 && x < width / 2;
        const line =
          y > 54 &&
          y < height - 23 &&
          y % 16 < 5 &&
          x > 24 &&
          x < width - 24 - (Math.floor(y / 16) % 4) * 12;
        const chart = y > 98 && y < 194 && x > 24 && x < width - 24;
        const slope = (x - 24) / (width - 48);
        const curve = 174 - 46 * (page === 1 ? 1 - slope : slope) - 12 * Math.sin(slope * 12);
        image[header + y * width + x] = chart
          ? y > curve
            ? 107
            : 224
          : bar
            ? 45
            : line
              ? 151
              : 249;
      }
    }
    pages.push(image);
  }
  return Buffer.concat(pages);
}
