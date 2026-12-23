import type { ReceiptAccess, TrashReceipt } from '@/desktop/native/macos-files';
import type { ReviewedFileExpectation } from '@/desktop/native/reviewed-file';
import type { Access } from './file-transfer';

/** What the steps of a job on this Mac reach its files through. */
export interface LocalFiles {
  /** Asks for access to these paths, and refuses those the person has not allowed. */
  access: Access;
  /** Moves an item to the Trash, and nothing else: no step here deletes a person's item. */
  trash(file: string, expected?: ReviewedFileExpectation): Promise<void | TrashReceipt>;
  /** Opens an item in the Trash through the receipt of its move there. */
  receiptAccess: ReceiptAccess;
}
