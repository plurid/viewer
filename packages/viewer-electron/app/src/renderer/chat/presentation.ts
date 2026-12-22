import { tr } from '@/domain/language/text';
import type { ChatMessage } from '@/domain/models/chat';

export function messageAuthor(message: ChatMessage): string {
  if (message.role === 'user') return tr('You');
  if (message.role === 'tool') return tr('Inspected context');
  return message.provider?.name ?? tr('Assistant');
}
