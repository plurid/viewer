/** Puts sample files in the folders macOS gives every home: a review scene's home has them empty. */
import { constants } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import path from 'node:path';
import { sampleFiles, sampleFolders } from '@tools/review/samples';

const { samples, kinds } = sampleFolders;

/** What each folder gets, by the sample folder it is copied from. */
export const homeFiles: readonly (readonly [folder: string, from: string, file: string])[] = [
  ['Desktop', samples, sampleFiles.text],
  ['Desktop', samples, sampleFiles.picture],
  ['Desktop', kinds, 'Field trip.eml'],
  ['Documents', samples, sampleFiles.pdf],
  ['Documents', kinds, 'Materials.docx'],
  ['Documents', kinds, 'Field notes.epub'],
  ['Downloads', kinds, 'Field notes.zip'],
  ['Downloads', kinds, 'Image study.png'],
  ['Downloads', kinds, 'Example.html'],
  ['Movies', samples, sampleFiles.movie],
  ['Music', kinds, 'Soft tone.wav'],
  ['Music', kinds, 'Daybreak.mid'],
];

export async function fillHome(home: string): Promise<void> {
  await Promise.all(
    homeFiles.map(([folder, from, file]) =>
      copyFile(
        path.join(home, from, file),
        path.join(home, folder, file),
        constants.COPYFILE_EXCL,
      ).catch((error: NodeJS.ErrnoException) => {
        // the kinds come from the playground, which this Mac may not have
        if (error.code !== 'ENOENT') throw error;
      }),
    ),
  );
}
