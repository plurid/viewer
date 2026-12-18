/**
 * Marks content that zooms itself: a map, an image, a drawing or a 3D model. In the space, Plurid
 * gives a trackpad pinch over marked content to that content while its plane has the wheel, as it
 * does a scroll. Unmarked, the pinch zooms the space, and a model in a plane could not be zoomed
 * from a trackpad at all.
 */
export const pinchZooms = { 'data-plurid-pinch': '' } as const;

/** How much one pinch event zooms. Chromium sends a pinch as a wheel event with Control set and
 * -100 ln(scale) pixels. */
export function pinchScale(event: Pick<WheelEvent, 'deltaY'>): number {
  return Math.exp(-event.deltaY / 100);
}
