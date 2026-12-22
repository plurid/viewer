/** An item of the macOS Services menu, answered by `tools/services.h`. */
interface ServiceItem {
  NSMessage: string;
  NSPortName: 'Viewer';
  NSMenuItem: { default: string };
  NSRequiredContext: Record<string, never>;
  NSSendFileTypes?: string[];
  NSSendTypes?: string[];
}
const item = (
  message: string,
  title: string,
  accepts: Pick<ServiceItem, 'NSSendFileTypes' | 'NSSendTypes'>,
): ServiceItem => ({
  NSMessage: message,
  NSPortName: 'Viewer',
  NSMenuItem: { default: title },
  NSRequiredContext: {},
  ...accepts,
});

/** What other apps offer under Services. Each only opens something: none returns or removes data. */
export const services: ServiceItem[] = [
  item('openInViewer', 'Open in Viewer', { NSSendFileTypes: ['public.item'] }),
  item('newTextInViewer', 'New Text in Viewer', {
    NSSendTypes: ['public.utf8-plain-text', 'NSStringPboardType'],
  }),
];
