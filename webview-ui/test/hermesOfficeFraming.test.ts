import { describe, expect, it } from 'vitest';

import { fitOfficeFrame, getOfficeBounds } from '../src/hermes/officeFraming.js';
import { TileType } from '../src/office/types.js';

const sample = {
  cols: 21,
  rows: 22,
  tiles: Array.from({ length: 21 * 22 }, (_, i) =>
    i % 21 < 20 && Math.floor(i / 21) >= 10 && Math.floor(i / 21) <= 20
      ? TileType.FLOOR_1
      : TileType.VOID,
  ),
  furniture: [{ col: 2, row: 9 }],
};

const bounds = getOfficeBounds(sample);

describe('Hermes office framing', () => {
  it.each([
    [1920, 900, 1],
    [390, 650, 3],
    [667, 260, 2],
  ])(
    'anchors the room to its left gutter without changing zoom (%i×%i at DPR %i)',
    (width, height, dpr) => {
      const croppedBounds = { ...bounds, left: 16 };
      const centered = fitOfficeFrame(sample, croppedBounds, width, height, dpr);
      const frame = fitOfficeFrame(sample, croppedBounds, width, height, dpr, 'left');
      const projectedLeft =
        (width * dpr - sample.cols * 16 * frame.zoom) / 2 +
        frame.pan.x +
        croppedBounds.left * frame.zoom;
      const projectedRight =
        projectedLeft + (croppedBounds.right - croppedBounds.left) * frame.zoom;
      expect(frame.zoom).toBe(centered.zoom);
      expect(frame.pan.y).toBe(centered.pan.y);
      expect(projectedLeft).toBeCloseTo(Math.min(20, width * 0.045, height * 0.045) * dpr);
      expect(projectedRight).toBeLessThan(width * dpr);
    },
  );

  it('uses the occupied room, not the blank half of the source map', () => {
    expect(bounds).toEqual({ left: 0, top: 144, right: 320, bottom: 336 });
    const frame = fitOfficeFrame(sample, bounds, 1040, 750, 1);
    expect(frame.zoom).toBeGreaterThan(2.9);
    expect(frame.pan.y).toBe((176 - 240) * frame.zoom);
    expect((bounds.right - bounds.left) * frame.zoom).toBeLessThan(1040);
  });

  it('fits a narrow high-DPI canvas without cutting off the room', () => {
    const frame = fitOfficeFrame(sample, bounds, 390, 650, 3);
    expect((bounds.right - bounds.left) * frame.zoom).toBeLessThan(390 * 3);
    expect(frame.zoom).toBeGreaterThan(3);
  });

  it('keeps a safe frame for an entirely empty layout', () => {
    const empty = { cols: 1, rows: 1, tiles: [TileType.VOID], furniture: [] };
    expect(getOfficeBounds(empty)).toEqual({ left: 0, top: 0, right: 16, bottom: 16 });
  });
});
