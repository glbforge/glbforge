import { describe, it, expect } from 'vitest';
import { generationName, isSvg, providerOfKind, svgRasterSize, SVG_RASTER_LONGEST } from '../src/generation';

describe('naming a hosted generation', () => {
  it('reads the provider from the kind the API stores with the task', () => {
    expect(providerOfKind('image-to-3d')).toBe('meshy');
    expect(providerOfKind('text-to-3d')).toBe('meshy');
    expect(providerOfKind('fal:fal-ai/trellis')).toBe('trellis');
    expect(providerOfKind('fal:fal-ai/hunyuan3d/v2')).toBe('hunyuan');
    // A model the worker no longer sells still has rows in a user's history.
    expect(providerOfKind('fal:fal-ai/triposr')).toBe('triposr');
    expect(providerOfKind('fal:')).toBe('fal');
  });

  it('names a task by its provider, not by "meshy" whatever made it', () => {
    expect(generationName('fal:fal-ai/trellis', '01a2520e-2cfc-7383-a3aa-38a3d101283b')).toBe('trellis-01a2520e');
    expect(generationName('image-to-3d', '0193f2a1-aaaa-bbbb-cccc-000000000000')).toBe('meshy-0193f2a1');
  });
});

describe('rasterising an SVG for a generator', () => {
  it('keeps the aspect ratio with the longest side at the target', () => {
    expect(svgRasterSize(512, 512)).toEqual({ width: SVG_RASTER_LONGEST, height: SVG_RASTER_LONGEST });
    expect(svgRasterSize(300, 150)).toEqual({ width: SVG_RASTER_LONGEST, height: SVG_RASTER_LONGEST / 2 });
    expect(svgRasterSize(100, 400)).toEqual({ width: SVG_RASTER_LONGEST / 4, height: SVG_RASTER_LONGEST });
    expect(svgRasterSize(4000, 1000)).toEqual({ width: SVG_RASTER_LONGEST, height: SVG_RASTER_LONGEST / 4 });
  });

  it('falls back to a square when the SVG reports no size', () => {
    for (const [w, h] of [[0, 0], [0, 150], [300, 0], [NaN, NaN]]) {
      expect(svgRasterSize(w, h)).toEqual({ width: SVG_RASTER_LONGEST, height: SVG_RASTER_LONGEST });
    }
  });

  it('never returns a zero-pixel side for an extreme aspect ratio', () => {
    expect(svgRasterSize(100000, 1).height).toBe(1);
  });

  it('knows an SVG by its type or its name', () => {
    expect(isSvg({ name: 'logo.svg', mime: '' })).toBe(true);
    expect(isSvg({ name: 'LOGO.SVG', mime: 'application/octet-stream' })).toBe(true);
    expect(isSvg({ name: 'logo', mime: 'image/svg+xml' })).toBe(true);
    expect(isSvg({ name: 'logo.png', mime: 'image/png' })).toBe(false);
  });
});
