import { describe, it, expect } from 'vitest';
import { readBibliography } from '../src/domain/previews/bibliography/read';
import { looksLikeCSL } from '../src/domain/previews/bibliography/csl';
import { paperInfo, paperMatcher } from '../src/domain/previews/bibliography/papers';
import { convert, conversions, styles } from '../src/domain/previews/bibliography/convert';
import { citations } from '../src/domain/previews/bibliography/citations';
import { referenceLimit } from '../src/domain/previews/bibliography/reference';

describe('bibliography readers', () => {
  it('reads both BibTeX delimiter styles, protected capitals, escapes, strings and dates', () => {
    const text = String.raw`% @book{ignored,title={Not a record}}
@comment{ @book{ignored,title={Nested}} }
@preamble{"ignored"}
@STRING(J = "Field" # " studies")
@article{Survey:25,
  author = {Lin, Mia and {Field Team}},
  title = "A {GIS} survey, \"again\" \& more",
  date = {2025-01}, journalTitle = j, pages = {1--10},
  doi={https://doi.org/10.0000/Test},
}
@book(Other, title={A {Book} About \{Braces\}}, editor={Mia Lin},year=2020)`;
    const result = readBibliography(text, 'bib');
    expect(result.notice).toBeUndefined();
    expect(result.entries).toHaveLength(2);
    expect(result.entries[0]).toMatchObject({
      key: 'Survey:25',
      type: 'article',
      date: '2025-01',
      title: String.raw`A GIS survey, \"again\" & more`,
      authors: 'Lin, Mia and Field Team',
      publication: 'Field studies',
      pages: '1–10',
      doi: '10.0000/Test',
      issues: [],
    });
    expect(result.entries[1]).toMatchObject({
      title: 'A Book About {Braces}',
      authors: 'Mia Lin',
      date: '2020',
      issues: [],
    });
  });
  it('keeps damaged input available and reports duplicates on both records', () => {
    const result = readBibliography(
      '@article{a,title={One},doi={10.0000/test}}\n@bad{key, bad}\n@book{a, title={Two}, title={Three}, doi={DOI:10.0000/TEST}}\n@book{broken,title={unclosed',
      'bib',
    );
    expect(result.entries).toHaveLength(2);
    expect(result.notice).toContain('Skipped 2 unreadable records');
    for (const record of result.entries)
      expect(record.issues).toEqual(
        expect.arrayContaining([
          'Duplicate key',
          'Duplicate DOI',
          'Missing date',
          'Missing author or editor',
        ]),
      );
    expect(result.entries[1]?.issues).toContain('Repeated field title');
    expect(result.entries[1]?.title).toBe('Two');
  });
  it('preserves repeated authors and continuation lines, and marks missing RIS endings', () => {
    const ris =
      'TY  - JOUR\r\nAU  - Lin, Mia\r\nAU  - Doe, Jane\r\nT1  - Maps\r\nPY  - 2025/01\r\nAB  - Opening\r\n      second line\r\nER  -\r\nTY  - BOOK\r\nTI  - More';
    const records = readBibliography(ris, 'ris').entries;
    expect(records[0]).toMatchObject({
      title: 'Maps',
      authors: 'Lin, Mia; Doe, Jane',
      date: '2025/01',
      abstract: 'Opening second line',
      issues: [],
    });
    expect(records[1]?.issues).toContain('Missing RIS end tag');
  });
  it('starts fresh at EndNote and PubMed record boundaries and takes only DOI identifiers', () => {
    const end = readBibliography(
      '%0 Journal Article\n%T Maps\n%A Doe, Mia\n%J Reports\n%D 2021\n%R 10.0000/maps\n\n%0 Book\n%T Other',
      'enw',
    );
    expect(end.entries).toHaveLength(2);
    expect(end.entries[0]).toMatchObject({
      publication: 'Reports',
      doi: '10.0000/maps',
      date: '2021',
      authors: 'Doe, Mia',
    });
    const med = readBibliography(
      'PMID- 101\nFAU - Lin, Mia\nAU  - Lin M\nTI  - Maps\nDP  - 2024 Jan\nAID - 451 [pii]\nLID - 10.0000/maps [doi]\nPMID- 102\nTI  - Other\nAU  - Jones B',
      'nbib',
    );
    expect(med.entries[0]).toMatchObject({
      pmid: '101',
      doi: '10.0000/maps',
      authors: 'Lin, Mia',
      date: '2024 Jan',
    });
    expect(med.entries[1]).toMatchObject({ pmid: '102', authors: 'Jones B', title: 'Other' });
    expect(med.entries[1]?.doi).toBeUndefined();
  });
  it('recognizes CSL without treating every JSON list as citations', () => {
    const record = {
      id: 1,
      type: 'article-journal',
      title: 'Birds',
      author: [{ given: 'Mia', family: 'Lin' }, { literal: 'Team A' }],
      issued: { 'date-parts': [[2024, 2, 1]] },
      'container-title': 'Field Studies',
    };
    expect(looksLikeCSL([{ id: 1, type: 'note', title: 'Hello' }])).toBe(false);
    expect(looksLikeCSL([record])).toBe(true);
    const result = readBibliography(JSON.stringify([record, null]), 'json');
    expect(result.entries[0]).toMatchObject({
      authors: 'Mia Lin; Team A',
      date: '2024',
      publication: 'Field Studies',
      key: '1',
    });
    const exportData = JSON.parse(convert(result.entries, 'CSL JSON'));
    expect(exportData[0]).toMatchObject({ author: record.author, issued: record.issued });
    expect(result.notice).toContain('Skipped 1');
    expect(readBibliography('[', 'json').notice).toContain('JSON');
  });
  it('recovers after a damaged field, decodes TeX, and resolves forward references', () => {
    const source = String.raw`@article{broken,title={unclosed
@inproceedings{one,title={Caf{\'e}},author={M{\"u}ller, Ana},crossref={conf}}
@proceedings{conf,title={Annual Meeting},year=2025,editor={Jones, Sam},xdata={extra}}
@xdata{extra,publisher={Press}}
@book{other,title={Cafe},author={Muller, Ana},year=2025}`;
    const result = readBibliography(source, 'bib');
    expect(result.notice).toContain('Skipped 1');
    expect(result.entries).toHaveLength(3);
    expect(result.entries[0]).toMatchObject({
      offset: source.indexOf('@inproceedings'),
      title: 'Café',
      authors: 'Müller, Ana',
      date: '2025',
      publication: 'Annual Meeting',
      publisher: 'Press',
      issues: ['Possible duplicate'],
    });
    expect(result.entries[2]?.issues).toContain('Possible duplicate');
  });
  it('reports cycles and ambiguous parents and honours local values', () => {
    const result = readBibliography(
      `@book{a,crossref={b}}
@book{b,crossref={a}}
@book{c,crossref={d}}
@book{d,year=1987}
@book{d,year=1986}
@book{e,crossref={f},year=1985}
@book{f,year=2025}`,
      'bib',
    );
    for (const row of result.entries.slice(0, 3))
      expect(row.issues.join()).toContain('Unresolved reference');
    expect(result.entries[5]?.date).toBe('1985');
  });
  it('matches local file names or metadata and rejects conflicting identifiers', () => {
    const [item] = readBibliography(
      '@article{lin,title={Field Study},doi={10.0000/maps},file={:/other/document.pdf:PDF}}',
      'bib',
    ).entries;
    expect(paperMatcher(item!)('lin.pdf')).toBe('Citation key');
    expect(paperMatcher(item!)('field-study.PDF')).toBe('Title');
    expect(paperMatcher(item!)('document.pdf')).toBe('File name');
    const info = paperInfo(
      { Title: 'Field Study', Author: 'A. Lin' },
      'doi:10.0000/MAPS. Abstract Two results. Introduction More',
    );
    expect(info).toMatchObject({
      doi: '10.0000/MAPS',
      abstract: 'Two results.',
      authors: 'A. Lin',
    });
    expect(paperMatcher(item!)('other.pdf', info)).toBe('DOI');
    expect(paperMatcher(item!)('other.pdf', { ...info, doi: '10.0000/other' })).toBeUndefined();
  });
  it('allocates stable keys, converts records and formats plain text with each CSL style', () => {
    const items = readBibliography(
      'PMID- 101\nFAU - Lin, Mia\nTI  - Studying rivers\nDP  - 2025\nPT  - Journal Article\nJT  - Studies\nLID - 10.0000/maps [doi]\nPMID- 102\nFAU - Lin, Mia\nTI  - Other\nDP  - 2025',
      'nbib',
    ).entries;
    expect(items.map((row) => row.citationKey)).toEqual(['lin2025', 'lin2025-1']);
    for (const [i, format] of conversions.entries()) {
      const roundTrip = readBibliography(
        convert(items, format),
        ['bib', 'ris', 'json', 'enw', 'nbib'][i]!,
      );
      expect(roundTrip.entries).toHaveLength(2);
      expect(roundTrip.entries[0]).toMatchObject({
        title: 'Studying rivers',
        doi: '10.0000/maps',
        date: '2025',
      });
    }
    for (const style of styles) {
      const citation = citations(items.slice(0, 1), style);
      expect(citation).toContain('Lin');
      expect(citation).toContain('2025');
      expect(citation).not.toContain('<span');
    }
    expect(citations(items.slice(0, 1), 'APA')).toContain('Lin, M. (2025). Studying rivers.');
    expect(citations(items.slice(0, 1), 'IEEE')).toContain('[1]');
  });
  it('caps the number of records and the total size of expanded BibTeX strings', () => {
    const many = readBibliography(
      'TY  - JOUR\nTI  - Test\nER  -\n'.repeat(referenceLimit + 1),
      'ris',
    );
    expect(many.entries).toHaveLength(referenceLimit);
    expect(many.notice).toContain('first');
    const repeated =
      '@string{x="0123456789"}\n' + '@string{x=x#x}\n'.repeat(28) + '@book{id,title=x}';
    expect(readBibliography(repeated, 'bib').notice).toContain('expansion');
  });
});
