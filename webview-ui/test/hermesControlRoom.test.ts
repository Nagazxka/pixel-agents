import { describe, expect, it } from 'vitest';

import { buildControlRoom, planSeats } from '../src/hermes/controlRoom.js';
import type { OfficeLayout } from '../src/office/types.js';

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
