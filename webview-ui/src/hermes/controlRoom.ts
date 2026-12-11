import type { OfficeLayout, PlacedFurniture } from '../office/types.js';
import { TileType } from '../office/types.js';
import type { ReconciledAgent } from './model.js';

const stations = [
  { side: 'left', col: 2, row: 12 },
  { side: 'left', col: 6, row: 12 },
  { side: 'left', col: 2, row: 16 },
  { side: 'left', col: 6, row: 16 },
  { side: 'right', col: 11, row: 12 },
  { side: 'right', col: 16, row: 12 },
  { side: 'right', col: 11, row: 16 },
  { side: 'right', col: 16, row: 16 },
].map((station, index) => ({ ...station, id: `hermes-${station.side}-${index.toString()}` }));

const decoration =
  /^(HANGING_PLANT|DOUBLE_BOOKSHELF|SMALL_PAINTING(?:_2)?|LARGE_PAINTING|CLOCK|PLANT(?:_2)?|BIN)$/;

export const workstationIds = stations.map(({ id }) => id);

/** Remove the bundled map's internal partition, leaving the outer walls and lounge intact. */
function openWorkFloor(source: OfficeLayout): OfficeLayout {
  if (source.cols !== 21 || source.rows !== 22) return source;
  const at = (col: number, row: number) => row * source.cols + col;
  if (
    source.tiles[at(9, 12)] !== TileType.FLOOR_7 ||
    source.tiles[at(10, 12)] !== TileType.WALL ||
    source.tiles[at(11, 12)] !== TileType.FLOOR_1
  )
    return source;

  const tiles = [...source.tiles];
  const tileColors = source.tileColors?.slice();
  for (let row = 11; row <= 20; row++) {
    const sample = at(9, row);
    for (let col = 10; col <= 18; col++) {
      const index = at(col, row);
      const tile = source.tiles[index];
      if (col === 10 || tile === TileType.FLOOR_1) {
        tiles[index] = source.tiles[sample];
        if (tileColors) tileColors[index] = source.tileColors?.[sample] ?? null;
      }
    }
  }
  return { ...source, tiles, ...(tileColors ? { tileColors } : {}) };
}

/** Furnished variants of the bundled office, used only in /hermes. */
export function buildControlRoom(
  source: OfficeLayout,
  mode: 'open' | 'split' = 'split',
): OfficeLayout {
  const furniture: PlacedFurniture[] = source.furniture.filter((item) =>
    decoration.test(item.type),
  );
  for (const { id, col, row } of stations) {
    furniture.push(
      { uid: `${id}-desk`, type: 'DESK_FRONT', col, row },
      { uid: `${id}-pc`, type: 'PC_FRONT_OFF', col: col + 1, row },
      { uid: id, type: 'CUSHIONED_BENCH', col: col + 1, row: row + 2 },
    );
  }
  furniture.push(
    { uid: 'hermes-rest-sofa', type: 'SOFA_FRONT', col: 13, row: 19 },
    { uid: 'hermes-rest-table', type: 'COFFEE_TABLE', col: 16, row: 19 },
  );
  return { ...(mode === 'open' ? openWorkFloor(source) : source), furniture };
}

/** Widen the three aisles between workstation columns; never stretch a sprite. */
export function expandOpenRoom(room: OfficeLayout, extra: number): OfficeLayout {
  if (!extra) return room;
  const cuts = [5, 10, 15].map((col, i) => ({
    col,
    added: Math.floor((extra + i) / 3),
  }));
  const shift = (col: number) =>
    col + cuts.reduce((n, cut) => n + (col >= cut.col ? cut.added : 0), 0);
  const indices = room.tiles.flatMap((_, i) => {
    const col = i % room.cols;
    const count = cuts.find((cut) => cut.col - 1 === col)?.added ?? 0;
    return Array<number>(count + 1).fill(i);
  });
  return {
    ...room,
    cols: room.cols + extra,
    tiles: indices.map((i) => room.tiles[i]),
    tileColors: room.tileColors && indices.map((i) => room.tileColors?.[i] ?? null),
    carpetTiles: room.carpetTiles && indices.map((i) => room.carpetTiles?.[i] ?? null),
    areaTiles: room.areaTiles && indices.map((i) => room.areaTiles?.[i] ?? null),
    furniture: room.furniture.map((item) => ({ ...item, col: shift(item.col) })),
  };
}

/** A second instance gets its own seats, never a borrowed one across the aisle. */
export function planSeats(
  agents: readonly Pick<ReconciledAgent, 'id' | 'assignee' | 'instanceId'>[],
  visibleInstances: readonly string[],
): Map<number, string> {
  const result = new Map<number, string>();
  for (const [index, instance] of visibleInstances.entries()) {
    const group = agents
      .filter((agent) => agent.instanceId === instance)
      .sort((a, b) => a.assignee.localeCompare(b.assignee) || a.id - b.id);
    const seats =
      visibleInstances.length === 1
        ? stations
        : stations.filter((seat) => seat.side === (index === 0 ? 'left' : 'right'));
    for (const [i, seat] of seats.entries()) {
      const bot = group[i];
      if (bot) result.set(bot.id, seat.id);
    }
  }
  return result;
}
