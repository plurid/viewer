import { z } from 'zod';
import { tr } from '@/domain/language/text';

/**
 * The gallery: tools that ship with Viewer, one folder each in `assets/gallery`, so that adding one
 * needs no network. Someone else's tool joins by a reviewed change to Viewer's source and names its
 * author.
 */
export const galleryToolIDs = [
  'chart-table',
  'compare-pictures',
  'cut-list',
  'box-maker',
  'checklist',
] as const;
export const galleryToolSchema = z.enum(galleryToolIDs);
export type GalleryToolID = z.infer<typeof galleryToolSchema>;

export interface GalleryTool {
  id: GalleryToolID;
  title: string;
  detail: string;
  /** Who wrote it, when it was not Viewer's own makers: shown with the Reviewed mark. */
  author?: string;
}

const texts: Readonly<Record<GalleryToolID, () => Omit<GalleryTool, 'id'>>> = {
  'chart-table': () => ({
    title: tr('Chart a Table'),
    detail: tr('Draws a CSV or TSV file as lines, bars or points, and sums up its columns.'),
  }),
  'compare-pictures': () => ({
    title: tr('Compare Two Pictures'),
    detail: tr(
      'Puts two pictures over each other with a divider, side by side, or as the difference between them.',
    ),
  }),
  'cut-list': () => ({
    title: tr('Plan a Cut List'),
    detail: tr(
      'Fits the pieces you need into boards, bars or pipes with little waste, counting the width of the saw cut.',
    ),
  }),
  'box-maker': () => ({
    title: tr('Make a Box'),
    detail: tr(
      'Draws a box with finger joints for a laser cutter, from its size and the thickness of the sheet, and saves it as DXF.',
    ),
  }),
  checklist: () => ({
    title: tr('Keep a Checklist'),
    detail: tr(
      'Steps to tick off, from a Markdown or text file you drop on it or typed by hand, saved as Markdown.',
    ),
  }),
};

/** The name a tool is added under: the one the gallery shows. */
export const galleryTitle = (id: GalleryToolID): string => texts[id]().title;

export const galleryTools = (): GalleryTool[] =>
  galleryToolIDs.map((id) => ({ id, ...texts[id]() }));
