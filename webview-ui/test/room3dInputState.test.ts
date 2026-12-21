import { expect, test } from 'vitest';

import { move } from '../src/room3d/player/motion';

test('player slides along a planter and stays inside the roof', () => {
  const start = { x: 2, z: 0 };
  const slide = move(start, new Set(['KeyW', 'KeyD']), 0, 0.05);
  expect(slide.x).toBe(2);
  expect(slide.z).toBeLessThan(0);
  let p = { x: 0, z: 0 };
  for (let i = 0; i < 100; i++) p = move(p, new Set(['KeyW']), 0, 1);
  expect(p.z).toBeCloseTo(-6.6);
});

const origin = { x: 0, z: 0 };
test('WASD follows camera heading without a diagonal boost or catch-up after sleep', () => {
  const forward = move(origin, new Set(['KeyW']), 0, 0.05);
  expect(forward.z).toBeLessThan(0);
  const diagonal = move(origin, new Set(['KeyW', 'KeyD']), 0, 0.05);
  expect(Math.hypot(diagonal.x, diagonal.z)).toBeCloseTo(-forward.z);
  expect(move(origin, new Set(['KeyW']), Math.PI / 2, 0.05).x).toBeCloseTo(-forward.z);
  expect(move(origin, new Set(['KeyS']), 0, 60).z).toBeCloseTo(-forward.z);
  expect(move(origin, new Set(['KeyA', 'KeyD']), 0, 0.05)).toEqual(origin);
});
