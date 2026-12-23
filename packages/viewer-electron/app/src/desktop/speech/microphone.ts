import type { WindowRecords } from '@/desktop/windows/window-records';
import type { Speech } from './service';

interface MicrophonePorts {
  records: Pick<WindowRecords, 'window'>;
  speech: Pick<Speech, 'allowsMicrophone' | 'allowsMicrophoneEnumeration'>;
  allowedURL(url: string): boolean;
}

/** Whether a page may use the microphone: one of Viewer's own windows, for the person's speech. */
export class MicrophoneAccess {
  constructor(private readonly ports: MicrophonePorts) {}

  allowed(owner: number): boolean {
    return this.isViewerPage(owner) && this.ports.speech.allowsMicrophone(owner);
  }
  enumerationAllowed(owner: number): boolean {
    return this.isViewerPage(owner) && this.ports.speech.allowsMicrophoneEnumeration(owner);
  }
  private isViewerPage(owner: number): boolean {
    const window = this.ports.records.window(owner);
    return !!window && !window.isDestroyed() && this.ports.allowedURL(window.webContents.getURL());
  }
}
