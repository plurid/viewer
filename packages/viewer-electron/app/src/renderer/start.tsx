import { tr } from '@/domain/language/text';
import { createRoot } from 'react-dom/client';
import { initialize } from './state/store';
import { markStartup } from './app/startup';
import { Empty } from './ui/primitives';
import { QuitHint } from './app/QuitHint';
import { DialogHost } from './dialogs/DialogHost';

const root = createRoot(document.getElementById('viewer')!);
const failed = (error: Error) =>
  root.render(<Empty icon="warning" title={tr('Viewer could not start')} detail={error.message} />);
// Each window loads only its own interface: Settings and the workspace share little code. Both
// show the first ⌘Q's reminder.
if (new URLSearchParams(location.search).get('window') === 'settings')
  import('./ui/settings/Settings')
    .then(({ SettingsWindow }) =>
      root.render(
        <>
          <SettingsWindow />
          <QuitHint />
          <DialogHost />
        </>,
      ),
    )
    .catch(failed);
else
  // the interface's code loads while the desktop prepares the saved state
  Promise.all([window.viewer.bootstrap(), import('./App')])
    .then(([bootstrap, { App }]) => {
      markStartup('viewer:bootstrap');
      initialize(bootstrap);
      root.render(
        <>
          <App />
          <QuitHint />
          <DialogHost />
        </>,
      );
    })
    .catch(failed);
