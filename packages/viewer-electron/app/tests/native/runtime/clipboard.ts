/**
 * The Mac's own clipboard, for the few steps whose subject it is. It belongs to the person at the
 * Mac: `clipboardStep` runs each such step and skips it when VIEWER_TEST_NO_CLIPBOARD=1.
 */
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const execNative = promisify(execFile);

/** Whether this run must leave the Mac's clipboard alone. */
export const clipboardBlocked = () => process.env.VIEWER_TEST_NO_CLIPBOARD === '1';

/** Runs a step that reads or writes the Mac's clipboard, or says that this run skips it. */
export async function clipboardStep(name: string, step: () => Promise<void>): Promise<void> {
  if (clipboardBlocked()) {
    console.log(`Skipped with VIEWER_TEST_NO_CLIPBOARD=1: ${name}.`);
    return;
  }
  await step();
}

/** The clipboard's plain text. */
export async function clipboardText(): Promise<string> {
  return (await execNative('/usr/bin/pbpaste')).stdout;
}

/** Every clipboard item and type, images and rich text included, for `restoreClipboard`: the
 * snapshot is private, so nothing logs it. */
export async function captureClipboard(): Promise<string> {
  try {
    const { stdout } = await execNative(
      '/usr/bin/osascript',
      [
        '-l',
        'JavaScript',
        '-e',
        `
        ObjC.import('AppKit');
        const items = $.NSPasteboard.generalPasteboard.pasteboardItems;
        const saved = [];
        for (let i = 0; i < items.count; i++) {
          const item = items.objectAtIndex(i);
          const types = item.types;
          const fields = [];
          for (let j = 0; j < types.count; j++) {
            const type = ObjC.unwrap(types.objectAtIndex(j));
            const data = item.dataForType(type);
            if (data) fields.push([type, ObjC.unwrap(data.base64EncodedStringWithOptions(0))]);
          }
          saved.push(fields);
        }
        JSON.stringify(saved);
        `,
      ],
      { maxBuffer: 32 * 1024 * 1024 },
    );
    return stdout;
  } catch {
    throw new Error('Could not preserve the test clipboard.');
  }
}

/** Restore a captured pasteboard through stdin; private clipboard data never becomes a file or argv. */
export function restoreClipboard(snapshot: string, expectedText: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      '/usr/bin/osascript',
      [
        '-l',
        'JavaScript',
        '-e',
        `
        ObjC.import('AppKit');
        ObjC.import('Foundation');
        const bytes = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
        const text = ObjC.unwrap($.NSString.alloc.initWithDataEncoding(bytes, $.NSUTF8StringEncoding));
        const request = JSON.parse(text);
        const board = $.NSPasteboard.generalPasteboard;
        if (ObjC.unwrap(board.stringForType('public.utf8-plain-text')) === request.expectedText) {
          const items = $.NSMutableArray.alloc.init;
          for (const fields of request.items) {
            const item = $.NSPasteboardItem.alloc.init;
            for (const [type, encoded] of fields)
              item.setDataForType($.NSData.alloc.initWithBase64EncodedStringOptions(encoded, 0), type);
            items.addObject(item);
          }
          board.clearContents;
          if (request.items.length && !board.writeObjects(items))
            throw new Error('Clipboard restoration failed.');
        }
        `,
      ],
      { stdio: ['pipe', 'ignore', 'ignore'] },
    );
    const timeout = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error('Clipboard restoration timed out.'));
    }, 10_000);
    child.once('error', () => {
      clearTimeout(timeout);
      reject(new Error('Could not start clipboard restoration.'));
    });
    child.once('close', (code) => {
      clearTimeout(timeout);
      if (code === 0) resolve();
      else reject(new Error('Could not restore the test clipboard.'));
    });
    child.stdin.on('error', () => {
      child.kill('SIGTERM');
      reject(new Error('Could not send the private clipboard snapshot for restoration.'));
    });
    child.stdin.end(JSON.stringify({ items: JSON.parse(snapshot), expectedText }));
  });
}
