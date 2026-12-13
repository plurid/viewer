/** Message files and mailboxes that use the mail reader. */
export const outlookStoreFormats: readonly string[] = ['pst', 'ost'];
export const attachmentFormats: readonly string[] = ['eml', 'emlx', 'mbox', 'msg'];
export const mailFormats: readonly string[] = [...attachmentFormats, ...outlookStoreFormats];
/** The messages a mailbox lists and the attachments a message lists. A saved attachment is named
 * by its place in these lists, so the plan that saves one is checked without the readers. */
export const mailListLimits = { messages: 10_000, attachments: 500 } as const;
