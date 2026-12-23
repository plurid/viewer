import type { Codes } from '@/desktop/barcodes/codes';
import { requireAbsoluteLocalPath } from '@/desktop/files/local-path';
import type { Operations } from '@/desktop/operations/operations';
import type { Resources } from '@/desktop/previews/resources';
import type { ApiHandlers } from './schemas';

type CodeHandlers = Pick<
  ApiHandlers,
  'imageCodes' | 'createCode' | 'pictureCodes' | 'saveCodeTable'
>;
interface CodePorts {
  codes: Pick<Codes, 'inFile' | 'inPage' | 'make'>;
  resources: Pick<Resources, 'documentRead'>;
  operations: Pick<Operations, 'createFile'>;
  isAgent(owner: number): boolean;
}

/**
 * Codes are read from a picture the window already holds a preview of, and a new code is the
 * person's own: what a code holds can be a password, and no agent route reads or makes one.
 */
export function createCodeHandlers(ports: CodePorts): CodeHandlers {
  const person = (owner: number, what: string) => {
    if (ports.isAgent(owner)) throw new Error(`Only a person can ${what}.`);
  };
  return {
    imageCodes: async ([id, requestID], owner) => {
      person(owner, 'read the codes in a picture');
      return ports.resources.documentRead(
        id,
        requestID,
        (file, signal) => ports.codes.inFile(file, signal),
        owner,
      );
    },
    pictureCodes: async ([png], owner) => {
      person(owner, 'read the codes in a page');
      return ports.codes.inPage(png, AbortSignal.timeout(30_000));
    },
    saveCodeTable: async ([{ destination, name, csv }], owner) => {
      person(owner, 'save a table of codes');
      requireAbsoluteLocalPath(destination);
      // a taken name gets a free one, as for every new file
      return ports.operations.createFile(destination, name, Buffer.from(csv, 'utf8'), 'person');
    },
    createCode: async ([request], owner) => {
      person(owner, 'make a code');
      requireAbsoluteLocalPath(request.destination);
      const bytes = await ports.codes.make(request, AbortSignal.timeout(30_000));
      return ports.operations.createFile(request.destination, request.name, bytes, 'person');
    },
  };
}
