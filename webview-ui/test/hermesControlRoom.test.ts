import { describe, expect, it } from 'vitest';

import { buildControlRoom, expandOpenRoom, planSeats } from '../src/hermes/controlRoom.js';
import type { OfficeLayout } from '../src/office/types.js';
import { TileType } from '../src/office/types.js';

const layout: OfficeLayout = {
  version: 1,
  cols: 21,
  rows: 22,
  tiles: Array(462).fill(1),
  furniture: [
    { uid: 'old', type: 'SOFA_FRONT', col: 13, row: 13 },
    { uid: 'plant', type: 'HANGING_PLANT', col: 1, row: 9 },
  ],
};

const bots = Array.from({ length: 6 }, (_, i) => ({
  id: i,
  assignee: `bot${i}`,
  instanceId: i < 3 ? 'one' : 'two',
}));

describe('Hermes control room', () => {
  it('widens by adding tiles and spreads all eight intact workstations', () => {
    const base = buildControlRoom(layout, 'open');
    const wide = expandOpenRoom(base, 12);
    expect([wide.cols, wide.rows, wide.tiles.length]).toEqual([33, 22, 33 * 22]);
    const desks = wide.furniture.filter((item) => item.type === 'DESK_FRONT');
    expect(desks).toHaveLength(8);
    expect(Math.max(...desks.map((desk) => desk.col))).toBe(28);
    for (const desk of desks) {
      const seatId = desk.uid.slice(0, -5);
      expect(wide.furniture.find((item) => item.uid === seatId)).toMatchObject({
        col: desk.col + 1,
        row: desk.row + 2,
      });
      expect(wide.furniture.find((item) => item.uid === `${seatId}-pc`)).toMatchObject({
        col: desk.col + 1,
        row: desk.row,
      });
    }
    expect(base.cols).toBe(21);
  });

  it('unifies the work floor in single-room mode without changing the original, lounge or boundary', () => {
    const at = (col: number, row: number) => row * layout.cols + col;
    const tiles = Array(462).fill(TileType.VOID);
    const wood = { h: 25, s: 48, b: -43, c: -88 };
    const tileColors = Array(462).fill(null);
    for (let row = 10; row <= 20; row++) {
      for (let col = 0; col <= 19; col++) {
        tiles[at(col, row)] =
          row === 10 || col === 0 || col === 19 || col === 10
            ? TileType.WALL
            : col < 10
              ? TileType.FLOOR_7
              : row < 19
                ? TileType.FLOOR_1
                : TileType.FLOOR_9;
      }
    }
    tileColors[at(9, 12)] = wood;
    const source = { ...layout, tiles, tileColors };
    const open = buildControlRoom(source, 'open');
    for (const col of [9, 10, 11]) expect(open.tiles[at(col, 12)]).toBe(TileType.FLOOR_7);
    expect(open.tileColors?.[at(10, 12)]).toEqual(wood);
    expect(open.tileColors?.[at(11, 12)]).toEqual(wood);
    expect(open.tiles[at(10, 19)]).toBe(TileType.FLOOR_7);
    expect(open.tiles[at(11, 19)]).toBe(TileType.FLOOR_9);
    expect(open.tiles[at(19, 12)]).toBe(TileType.WALL);
    expect(open.tiles[at(10, 10)]).toBe(TileType.WALL);
    expect(open.furniture.filter((f) => f.type === 'PC_FRONT_OFF')).toHaveLength(8);
    expect(buildControlRoom(source, 'split').tiles).toEqual(tiles);
    expect(source.tiles[at(10, 12)]).toBe(TileType.WALL);
    expect(source.tileColors[at(11, 12)]).toBeNull();
  });

  it('replaces the large lounge without expanding or mutating the source map', () => {
    const room = buildControlRoom(layout);
    expect([room.cols, room.rows]).toEqual([21, 22]);
    expect(room.furniture.filter((f) => f.type.startsWith('SOFA'))).toHaveLength(1);
    expect(room.furniture.filter((f) => f.type === 'PC_FRONT_OFF')).toHaveLength(8);
    expect(room.furniture.find((f) => f.uid === 'plant')).toBeDefined();
    expect(layout.furniture[0].uid).toBe('old');
  });

  it('gives two instances separate islands without duplicate seats', () => {
    const placements = planSeats(bots, ['one', 'two']);
    expect(placements.size).toBe(6);
    expect(new Set(placements.values()).size).toBe(6);
    expect(
      [...placements].filter(([id, seat]) => id < 3 === seat.startsWith('hermes-left-')),
    ).toHaveLength(6);
  });

  it('uses the full room in focus, but never silently borrows another island’s seats', () => {
    const more = Array.from({ length: 9 }, (_, i) => ({
      id: i,
      assignee: `bot${i}`,
      instanceId: 'one',
    }));
    expect(planSeats(more, ['one']).size).toBe(8);
    expect(planSeats(more, ['one', 'two']).size).toBe(4);
  });
});
