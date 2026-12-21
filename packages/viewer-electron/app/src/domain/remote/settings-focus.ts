import { connectionID } from './location';

/** The server Settings opens at, and whether to ask about removing it. */
export interface ServerSettingsTarget {
  id: string;
  remove?: boolean;
}

const page = 'servers';
const removal = 'remove';

/** What `openSettings` is given to show one saved server on the Servers page. */
export function serverSettingsFocus({ id, remove }: ServerSettingsTarget): string {
  return [page, id, ...(remove ? [removal] : [])].join('.');
}

/** Whether a focus is the Servers page, and the server it names, if it names one. */
export function readServerSettingsFocus(
  focus: string,
): { target?: ServerSettingsTarget } | undefined {
  const [name, id, action, ...rest] = focus.split('.');
  if (name !== page) return undefined;
  if (rest.length || !connectionID.safeParse(id).success) return {};
  return { target: { id: id!, remove: action === removal } };
}
