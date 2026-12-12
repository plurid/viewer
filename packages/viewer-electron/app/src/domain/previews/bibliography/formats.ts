export const bibliographyFormats = ['bib', 'bibtex', 'biblatex', 'ris', 'enw', 'nbib'];

export function bibliographyFile({ extension, name }: { extension: string; name: string }) {
  return bibliographyFormats.includes(extension.toLowerCase()) || /\.csl\.json$/i.test(name);
}
