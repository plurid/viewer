import { tr } from '@/domain/language/text';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { formatBytes } from '@/domain/files/entries';
import { Button, Empty, Loading } from '@/renderer/ui/primitives';
import { ServerPreview } from './ServerPreview';
import type { ServerPreviewProps } from './ServerPreview';

/** How long the selection rests on an item before it is read, so that passing over it asks nothing. */
const restDelay = 300;
/** The largest file read because it is selected; a larger one waits to be asked for. */
export const askedPreviewBytes = 20_000_000;

/**
 * A server file where the selection is shown, in Columns, the Gallery and Quick Preview. A file
 * only selected is read once the selection rests on it, and a large one when the person asks; Quick
 * Preview was asked for, so it reads at once.
 */
export function ServerItemPreview({
  bytes = 0,
  ...props
}: ServerPreviewProps & { bytes?: number }): ReactNode {
  const { quick = false, active } = props;
  const [rested, setRested] = useState(quick);
  const [asked, setAsked] = useState(quick || bytes <= askedPreviewBytes);
  useEffect(() => {
    if (rested || !active) return;
    const timer = setTimeout(() => setRested(true), restDelay);
    return () => clearTimeout(timer);
  }, [rested, active]);
  if (!asked)
    return (
      <Empty
        icon="eye"
        title={tr('Preview not read yet')}
        detail={tr('This file is {formatBytes} on the server.', {
          formatBytes: formatBytes(bytes),
        })}
      >
        <Button variant="secondary" onClick={() => setAsked(true)}>
          {tr('Show Preview')}
        </Button>
      </Empty>
    );
  if (!rested) return <Loading label={tr('Reading preview…')} />;
  return <ServerPreview {...props} />;
}
