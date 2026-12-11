import { ZOOM_MAX } from '../constants.js';
import { type OfficeLayout, TILE_SIZE, TileType } from '../office/types.js';

type Grid = Pick<OfficeLayout, 'cols' | 'rows'>;
type Room = Grid & { tiles: readonly number[]; furniture: readonly { col: number; row: number }[] };

type Bounds = { left: number; top: number; right: number; bottom: number };

export function getOfficeBounds(layout: Room): Bounds {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  const include = (col: number, row: number) => {
    left = Math.min(left, col);
    top = Math.min(top, row);
    right = Math.max(right, col + 1);
    bottom = Math.max(bottom, row + 1);
  };
  layout.tiles.forEach((tile, index) => {
    if (tile !== TileType.VOID) include(index % layout.cols, Math.floor(index / layout.cols));
  });
  layout.furniture.forEach(({ col, row }) => include(col, row));
  if (!Number.isFinite(left))
    return { left: 0, top: 0, right: layout.cols * TILE_SIZE, bottom: layout.rows * TILE_SIZE };
  return {
    left: left * TILE_SIZE,
    top: top * TILE_SIZE,
    right: right * TILE_SIZE,
    bottom: bottom * TILE_SIZE,
  };
}

export function fitOfficeFrame(
  layout: Grid,
  bounds: Bounds,
  width: number,
  height: number,
  dpr: number,
  horizontal: 'center' | 'left' = 'center',
) {
  // Use device pixels like OfficeCanvas. A quarter step keeps each 16px tile
  // on an integer device-pixel width without sacrificing too much usable space.
  const gutter = Math.min(20, width * 0.045, height * 0.045);
  const fit = Math.min(
    ((width - 2 * gutter) * dpr) / Math.max(TILE_SIZE, bounds.right - bounds.left),
    ((height - 2 * gutter) * dpr) / Math.max(TILE_SIZE, bounds.bottom - bounds.top),
  );
  const zoom = Math.min(ZOOM_MAX, fit >= 0.25 ? Math.floor(fit * 4) / 4 : Math.max(0.01, fit));
  return {
    zoom,
    pan: {
      x:
        horizontal === 'left'
          ? gutter * dpr - (width * dpr - layout.cols * TILE_SIZE * zoom) / 2 - bounds.left * zoom
          : ((layout.cols * TILE_SIZE - bounds.left - bounds.right) * zoom) / 2,
      y: ((layout.rows * TILE_SIZE - bounds.top - bounds.bottom) * zoom) / 2,
    },
  };
}
