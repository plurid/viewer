import path from 'node:path';

export const journalFolder = (profile: string) => path.join(profile, 'journal');
export const journalFile = (folder: string) => path.join(folder, 'events.jsonl');
