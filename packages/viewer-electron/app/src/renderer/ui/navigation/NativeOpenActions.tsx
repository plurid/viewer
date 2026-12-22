import { tr, trMessage } from '@/domain/language/text';
import { useMemo, useState } from 'react';
import { OpenWithDialog } from './OpenWithDialog';
import { OpenDefaultButton } from './OpenDefaultButton';
import { errorText } from '@/renderer/ui/error-text';
import { hasRemoteLocationScheme } from '@/domain/remote/location';

export function NativeOpenActions({ path }: { path: string }) {
  const paths = useMemo(() => [path], [path]);
  const [chooser, setChooser] = useState(false);
  const [error, setError] = useState('');
  // a file read from a server is not on this Mac for an app to open
  if (hasRemoteLocationScheme(path)) return null;
  return (
    <>
      <div className="native-open-actions">
        <OpenDefaultButton
          path={path}
          onOpen={() => setError('')}
          onError={(error) => setError(errorText(error))}
        />
        <button onClick={() => setChooser(true)}>{tr('Open With…')}</button>
      </div>
      {error && (
        <p className="error" role="alert">
          {trMessage(error)}
        </p>
      )}
      {chooser && <OpenWithDialog paths={paths} onClose={() => setChooser(false)} />}
    </>
  );
}
