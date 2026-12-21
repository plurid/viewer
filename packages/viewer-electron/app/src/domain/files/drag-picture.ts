import { z } from 'zod';

/** What a window may send as the picture of a native drag: a small PNG, twice as fine as drawn. */
export const dragPictureLimits = {
  prefix: 'data:image/png;base64,',
  characters: 600_000,
  scale: 2,
  /** The longest side the desktop takes, in the picture's own pixels. */
  pixels: 3000,
} as const;

export const dragPicture = z
  .string()
  .max(dragPictureLimits.characters)
  .regex(/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/);
export type DragPicture = z.infer<typeof dragPicture>;
