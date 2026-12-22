import { errorMessage } from '@/domain/errors';
import { trMessage } from '@/domain/language/text';

/** What went wrong, in the person's language. Code that recognizes an error by its words, a log or
 * an agent reads `errorMessage`, which stays English. */
export const errorText = (error: unknown): string => trMessage(errorMessage(error));
