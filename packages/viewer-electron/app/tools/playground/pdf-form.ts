/** A PDF from its objects, written by hand: `objects[0]` is object 1, the catalog. */
export function pdfFrom(objects: readonly string[]): Buffer {
  let body = '%PDF-1.7\n';
  const offsets = objects.map((object, index) => {
    const at = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const table = offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('');
  return Buffer.from(
    `${body}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${table}` +
      `trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${body.length}\n%%EOF\n`,
    'latin1',
  );
}
const stream = (dict: string, data: string) =>
  `<<${dict}/Length ${data.length}>>\nstream\n${data}\nendstream`;
const widget = '/Type/Annot/Subtype/Widget/P 3 0 R/F 4';
const picture = '/Type/XObject/Subtype/Form/BBox[0 0 16 16]';

/** A parking receipt, to be turned into a photo: its words are in the picture alone. */
export function receiptPDF(): Buffer {
  return pdfFrom([
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 420]/Resources<</Font<</Helv 5 0 R>>>>/Contents 4 0 R>>',
    stream(
      '',
      [
        words(18, [[28, 372, 'Riverside Garage']]),
        words(11, [
          [28, 346, '14 Harbour Street'],
          [28, 292, 'Ticket 40718'],
          [28, 270, 'Arrived 09:12, left 13:47'],
          [28, 248, 'Bay 23, level 2'],
        ]),
        words(15, [[28, 196, 'Total paid 18.40 EUR']]),
        words(11, [[28, 150, 'Keep this receipt with your ticket.']]),
      ].join('\n'),
    ),
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>',
  ]);
}

/** The widgets of `formPDF`, by what they ask. */
export const formWidgets = {
  name: '8R',
  notes: '9R',
  agree: '10R',
  one: '12R',
  two: '13R',
  colour: '14R',
  code: '15R',
  locked: '16R',
} as const;

const words = (size: number, lines: readonly (readonly [number, number, string])[]) =>
  lines
    .map(([x, y, text]) => `BT /Helv ${size} Tf 1 0 0 1 ${x} ${y} Tm (${text}) Tj ET`)
    .join('\n');

/**
 * A two-page form with a field of each kind: a line, several lines, a checkbox, two radio buttons,
 * a menu, one character in each box, one that cannot be changed and one to sign. Its second page
 * is turned.
 */
export function formPDF(form = ''): Buffer {
  const page = '/Type/Page/Parent 2 0 R/MediaBox[0 0 420 560]/Resources<</Font<</Helv 5 0 R>>>>';
  const line = '/MK<</BC[0.6 0.6 0.6]>>';
  return pdfFrom([
    `<</Type/Catalog/Pages 2 0 R/AcroForm<</Fields[8 0 R 9 0 R 10 0 R 11 0 R 14 0 R 15 0 R 16 0 R 19 0 R]/DR<</Font<</Helv 5 0 R>>>>/DA(/Helv 0 Tf 0 g)${form}>>>>`,
    '<</Type/Pages/Kids[3 0 R 6 0 R]/Count 2>>',
    `<<${page}/Contents 4 0 R/Annots[8 0 R 9 0 R 10 0 R 12 0 R 13 0 R 14 0 R 15 0 R 16 0 R 19 0 R]>>`,
    stream(
      '',
      [
        words(18, [[32, 510, 'Workshop registration']]),
        words(10, [
          [32, 492, 'Please fill in every field and sign at the bottom.'],
          [140, 312, 'I agree to the workshop rules'],
          [140, 280, 'Small'],
          [212, 280, 'Medium'],
        ]),
        words(12, [
          [32, 454, 'Name'],
          [32, 416, 'Notes'],
          [32, 280, 'Shirt size'],
          [32, 244, 'Colour'],
          [32, 206, 'Code'],
          [32, 168, 'Office'],
          [32, 80, 'Signature'],
        ]),
      ].join('\n'),
    ),
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>',
    `<<${page}/Rotate 90/Contents 7 0 R>>`,
    stream('', 'BT /Helv 14 Tf 0 1 -1 0 40 30 Tm (Second page, turned) Tj ET'),
    `<<${widget}/FT/Tx/T(name)/TU(Name)/Rect[116 448 388 470]${line}>>`,
    `<<${widget}/FT/Tx/Ff 4096/T(notes)/TU(Notes)/Rect[116 340 388 430]/DA(/Helv 12 Tf 0 0 0.6 rg)/MK<</BC[0.6 0.6 0.6]/BG[0.96 0.96 1]>>>>`,
    `<<${widget}/FT/Btn/T(agree)/TU(I agree)/Rect[116 308 132 324]/AS/Off/V/Off/AP<</N<</Yes 17 0 R/Off 18 0 R>>>>>>`,
    '<</FT/Btn/Ff 49152/T(size)/TU(Shirt size)/V/Off/Kids[12 0 R 13 0 R]>>',
    `<<${widget}/Parent 11 0 R/Rect[116 276 132 292]/AS/Off/AP<</N<</Small 17 0 R/Off 18 0 R>>>>>>`,
    `<<${widget}/Parent 11 0 R/Rect[188 276 204 292]/AS/Off/AP<</N<</Medium 17 0 R/Off 18 0 R>>>>>>`,
    `<<${widget}/FT/Ch/Ff 131072/T(colour)/TU(Colour)/Opt[[(r)(Red)][(g)(Green)]]/V(r)/Rect[116 238 260 258]${line}>>`,
    `<<${widget}/FT/Tx/Ff 16777216/MaxLen 8/T(code)/TU(Code)/Rect[116 200 276 220]${line}>>`,
    `<<${widget}/FT/Tx/Ff 1/T(office)/TU(Office)/V(Bucharest)/Rect[116 162 276 182]${line}>>`,
    stream(picture, '0.5 0.5 15 15 re S 3 3 10 10 re f'),
    stream(picture, '0.5 0.5 15 15 re S'),
    `<<${widget}/FT/Sig/T(signature)/TU(Signature)/Rect[116 56 300 110]${line}>>`,
  ]);
}
