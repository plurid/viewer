/**
 * The event a worker posts, with a call's `id` and the progress as its `value`, to say that the
 * call is still moving. Apart from the client, so a worker that posts it loads nothing of Electron.
 */
export const callProgressEvent = 'progress';
