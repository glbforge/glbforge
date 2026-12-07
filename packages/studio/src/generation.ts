/**
 * What the Studio needs to know about a hosted generation without asking the
 * network: who made it, what to call it, and how large to rasterise an SVG
 * before a generator sees it. Pure, so it is tested without a browser.
 */

/**
 * The provider behind a task, from the `kind` the hosted API stores with it:
 * Meshy tasks carry Meshy's own task type (`image-to-3d`), fal.ai tasks carry
 * `fal:<app id>` (`fal:fal-ai/trellis`, `fal:fal-ai/hunyuan3d/v2`).
 */
export function providerOfKind(kind: string): string {
  if (!kind.startsWith('fal:')) return 'meshy';
  const app = kind.slice(4).split('/')[1] ?? '';
  if (app.startsWith('hunyuan')) return 'hunyuan';
  return app || 'fal';
}

/** `trellis-01a2520e`: the provider and the first eight characters of the task id. */
export const generationName = (kind: string, taskId: string): string =>
  `${providerOfKind(kind)}-${taskId.slice(0, 8)}`;

/** Longest side, in pixels, of the PNG an SVG becomes for a generator. */
export const SVG_RASTER_LONGEST = 1536;

/**
 * The canvas size for an SVG headed to a generator: its own aspect ratio,
 * longest side `SVG_RASTER_LONGEST`. An SVG with no intrinsic size reports 0
 * (or a browser default box), so a missing dimension falls back to square
 * rather than to a one-pixel canvas.
 */
export function svgRasterSize(naturalWidth: number, naturalHeight: number): { width: number; height: number } {
  const w = naturalWidth > 0 ? naturalWidth : 0;
  const h = naturalHeight > 0 ? naturalHeight : 0;
  if (!w || !h) return { width: SVG_RASTER_LONGEST, height: SVG_RASTER_LONGEST };
  const scale = SVG_RASTER_LONGEST / Math.max(w, h);
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

/** True for an image the generators cannot take as it is. */
export const isSvg = (image: { name: string; mime: string }): boolean =>
  image.mime === 'image/svg+xml' || /\.svg$/i.test(image.name);
