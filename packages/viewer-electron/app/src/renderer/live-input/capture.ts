import { tr } from '@/domain/language/text';
import worklet from '@/renderer/speech/capture.worklet?worker&url';
import { microphoneStartError } from '@/renderer/speech/capture';
import { readMicrophones } from '@/renderer/speech/devices';
import { speechSampleRate } from '@/domain/speech/recognition';

export interface LiveCapture {
  /** Lets go of the microphone and every audio node. */
  stop(): void;
}

interface LiveCaptureOptions {
  /** The microphone chosen in Settings, or empty for the system's. */
  microphone: string;
  signal: AbortSignal;
  /** The next audio: mono 16-bit PCM at 16 kHz, about a fifth of a second. */
  chunk(bytes: Uint8Array<ArrayBuffer>): void;
  /** The microphone went away. The capture has stopped. */
  failed(message: string): void;
}

/**
 * The microphone as a stream of audio, for as long as a live transcript listens. It holds nothing:
 * each piece is handed on as it comes, and `stop` or the signal ends every track and node.
 */
export async function captureLive(options: LiveCaptureOptions): Promise<LiveCapture> {
  const { signal } = options;
  signal.throwIfAborted();
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        ...(options.microphone ? { deviceId: { exact: options.microphone } } : {}),
      },
      video: false,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw microphoneStartError(error, options.microphone);
  }
  void readMicrophones().catch(() => {});
  const release = () => stream.getTracks().forEach((track) => track.stop());
  if (signal.aborted) {
    release();
    signal.throwIfAborted();
  }
  let context: AudioContext;
  try {
    context = new AudioContext({ sampleRate: speechSampleRate });
  } catch (error) {
    release();
    throw error;
  }
  let source: MediaStreamAudioSourceNode | undefined;
  let node: AudioWorkletNode | undefined;
  let closed = false;
  const stop = () => {
    if (closed) return;
    closed = true;
    signal.removeEventListener('abort', stop);
    stream.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });
    source?.disconnect();
    node?.disconnect();
    node?.port.close();
    void context.close().catch(() => {});
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    await context.audioWorklet.addModule(worklet);
    signal.throwIfAborted();
    source = context.createMediaStreamSource(stream);
    node = new AudioWorkletNode(context, 'viewer-speech-capture', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: 1,
      processorOptions: { live: true },
    });
    node.port.onmessage = (event: MessageEvent<unknown>) => {
      if (closed || !(event.data instanceof Uint8Array) || !event.data.byteLength) return;
      options.chunk(event.data as Uint8Array<ArrayBuffer>);
    };
    source.connect(node);
    node.connect(context.destination);
    for (const track of stream.getAudioTracks()) {
      track.onended = () => {
        stop();
        options.failed(
          tr('The microphone disconnected. Choose an available microphone and start again.'),
        );
      };
    }
    await context.resume();
    signal.throwIfAborted();
    return { stop };
  } catch (error) {
    stop();
    throw error;
  }
}
