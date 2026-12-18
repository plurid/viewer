import { Notification } from 'electron';

/** Shown notifications, kept until they close: one that is collected loses its click. */
const shown = new Set<Notification>();

export const notificationsSupported = () => Notification.isSupported();

/** Shows one system notification. `opened` runs when the person clicks it, `failed` when the
 * system does not show it. */
export function showNotification(
  { title, subtitle, body }: { title: string; subtitle: string; body: string },
  silent: boolean,
  opened: () => void,
  failed: () => void,
): void {
  const notification = new Notification({ title, subtitle, body, silent });
  const forget = () => shown.delete(notification);
  notification.on('click', () => {
    forget();
    opened();
  });
  notification.on('close', forget);
  notification.on('failed', () => {
    forget();
    failed();
  });
  shown.add(notification);
  for (const earlier of shown) {
    if (shown.size <= 30) break;
    shown.delete(earlier);
  }
  notification.show();
}
