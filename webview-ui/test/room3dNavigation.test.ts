import { expect, test, vi } from 'vitest';

import { blocked, inputGate } from '../src/room3d/player/motion';
import { advance, initialEffects } from '../src/room3d/state/eventDiff';
import {
  depart,
  home,
  nearbyDestination,
  pauseEffects,
  portals,
  scheduleTrip,
  zones,
} from '../src/room3d/state/navigation';
import { qaTransferFeed } from '../src/room3d/state/qa';

test('closed route with safe spawns and a reachable light gate outside spawn', () => {
  expect(Object.keys(zones)).toEqual([
    'belvedere',
    'observatoire',
    'salomon',
    'pingouin',
    'toufiq',
    'ruel',
    'sourcing',
  ]);
  for (const other of [portals.observatoire, portals.salomon]) {
    const p = portals.pingouin;
    expect(Math.hypot(p.x - other.x, p.z - other.z)).toBeGreaterThan(p.radius + other.radius);
  }
  for (const zone of Object.values(zones)) {
    expect(zone.to).toBe(zone.id === 'belvedere' ? 'observatoire' : 'belvedere');
    expect(blocked(zone.spawn.x, zone.spawn.z)).toBe(false);
  }
  expect(nearbyDestination(home.zone, zones.belvedere.spawn)).toBeNull();
  expect(nearbyDestination(home.zone, pose)).toBe('observatoire');
  const { observatoire: west, salomon: east } = portals;
  expect(Math.hypot(east.x - west.x, east.z - west.z)).toBeGreaterThan(east.radius + west.radius);
  for (const [id, point] of Object.entries(portals)) {
    expect(blocked(point.x, point.z)).toBe(false);
    expect(nearbyDestination(home.zone, point)).toBe(id);
    expect(nearbyDestination(home.zone, { ...point, z: point.z - point.radius - 0.01 })).toBeNull();
  }
});
const pose = { x: -1.6, z: 4.15, yaw: 0.71, pitch: 0.49, distance: 6, facing: 1.2 };
test('one crossing locks movement and further departures, even before React paints', () => {
  const gate = inputGate();
  expect(depart(home, zones.belvedere.spawn, gate, false)).toBeNull();
  gate.panel('kanban');
  expect(depart(home, pose, gate, false)).toBeNull();
  gate.panel(null);
  gate.press('KeyW');
  const trip = depart(home, pose, gate, false)!;
  expect(trip.duration).toBeGreaterThan(0);
  expect(trip.duration).toBeLessThanOrEqual(1500);
  expect(gate.keys.size).toBe(0);
  expect(depart(home, pose, gate, false)).toBeNull();
  gate.press('KeyD');
  expect(gate.keys.size).toBe(0);
  expect(gate.canDrag()).toBe(false);
});
test('quiet crossing and exact return by value, not by rig reference', () => {
  const rig = { ...pose };
  const trip = depart(home, rig, inputGate(), true)!;
  expect(trip.tunnel).toBe(false);
  expect(trip.duration).toBeLessThan(400);
  Object.assign(rig, trip.pose);
  expect(rig).toEqual(zones.observatoire.spawn);
  const back = depart(trip.arrival, rig, inputGate(), false)!;
  expect(back.tunnel).toBe(true);
  expect(back.arrival).toEqual(home);
  expect(back.pose).toEqual(pose);
  expect(
    depart({ ...trip.arrival, saved: { ...pose, x: 4, z: 0 } }, rig, inputGate(), false)?.pose,
  ).toEqual(zones.belvedere.spawn);
});
test('each gate rejects the other destination and returns to its own exact pose', () => {
  const gate = inputGate();
  const east = { ...pose, x: 2.3 };
  expect(depart(home, zones.belvedere.spawn, gate, false, 'salomon')).toBeNull();
  expect(depart(home, pose, gate, false, 'salomon')).toBeNull();
  expect(depart(home, east, gate, false, 'observatoire')).toBeNull();
  const trip = depart(home, east, gate, false, 'salomon')!;
  expect(trip.arrival.zone).toBe('salomon');
  expect(trip.pose).toEqual(zones.salomon.spawn);
  expect(depart(home, pose, gate, false)).toBeNull();
  gate.panel(null);
  expect(depart(trip.arrival, trip.pose, gate, false, 'salomon')).toBeNull();
  expect(depart(trip.arrival, trip.pose, gate, true, 'observatoire')).toBeNull();
  expect(depart(trip.arrival, trip.pose, gate, true)).toMatchObject({ arrival: home, pose: east });
  const west = depart(home, pose, inputGate(), false)!;
  expect(depart(west.arrival, west.pose, inputGate(), true, 'salomon')).toBeNull();
});
test('workshop is exclusive, locks immediately and restores the entire pose', () => {
  const gate = inputGate();
  const rig = { ...pose, x: 0, z: 0.5 };
  for (const id of ['salomon', 'observatoire'] as const)
    expect(depart(home, rig, gate, false, id)).toBeNull();
  const trip = depart(home, rig, gate, false, 'pingouin');
  expect(trip?.arrival.zone).toBe('pingouin');
  expect(depart(home, rig, gate, false)).toBeNull();
  gate.panel(null);
  expect(depart(trip!.arrival, trip!.pose, gate, true)?.pose).toEqual(rig);
});
test('studio has its own exclusive gate, synchronous lock and exact return', () => {
  const gate = inputGate();
  const p = portals.toufiq;
  const rig = { ...pose, x: p.x, z: p.z };
  for (const id of ['observatoire', 'salomon', 'pingouin'] as const) {
    const other = portals[id];
    expect(Math.hypot(p.x - other.x, p.z - other.z)).toBeGreaterThan(p.radius + other.radius);
    expect(depart(home, rig, gate, false, id)).toBeNull();
    expect(depart(home, { ...pose, ...other }, gate, false, 'toufiq')).toBeNull();
  }
  const trip = depart(home, rig, gate, false, 'toufiq')!;
  expect(trip.arrival.zone).toBe('toufiq');
  expect(depart(home, rig, gate, false)).toBeNull();
  gate.panel(null);
  expect(depart(trip.arrival, trip.pose, gate, true)?.pose).toEqual(rig);
});
test('tower is exclusive and restores the entire pose after locking inputs', () => {
  const gate = inputGate();
  const p = portals.ruel;
  const rig = { ...pose, x: p.x, z: p.z };
  for (const other of Object.values(portals)) {
    if (other === p) continue;
    expect(Math.hypot(p.x - other.x, p.z - other.z)).toBeGreaterThan(p.radius + other.radius);
    expect(depart(home, { ...pose, ...other }, gate, false, 'ruel')).toBeNull();
  }
  const trip = depart(home, rig, gate, false, 'ruel')!;
  expect(trip.arrival.zone).toBe('ruel');
  gate.press('KeyW');
  expect(gate.keys.size).toBe(0);
  expect(depart(home, rig, gate, false)).toBeNull();
  gate.panel(null);
  expect(depart(trip.arrival, trip.pose, gate, true)?.pose).toEqual(rig);
});
test('sourcing is disjoint, locks on entry and restores the exact pose', () => {
  const gate = inputGate();
  const p = portals.sourcing;
  const rig = { ...pose, x: p.x, z: p.z };
  for (const other of Object.values(portals)) {
    if (other === p) continue;
    expect(Math.hypot(p.x - other.x, p.z - other.z)).toBeGreaterThan(p.radius + other.radius);
    expect(depart(home, { ...pose, ...other }, gate, false, 'sourcing')).toBeNull();
  }
  const trip = depart(home, rig, gate, false, 'sourcing')!;
  expect(trip.arrival.zone).toBe('sourcing');
  expect(depart(home, rig, gate, false)).toBeNull();
  gate.press('KeyW');
  expect(gate.keys.size).toBe(0);
  gate.panel(null);
  expect(depart(trip.arrival, trip.pose, gate, true)?.pose).toEqual(rig);
});
test('transition consumes handoffs without replay on arrival', () => {
  const trip = depart(home, pose, inputGate(), false)!;
  const start = advance(initialEffects, qaTransferFeed(100, false), 100, true);
  const moving = advance(start, qaTransferFeed(101, true), 101, !pauseEffects(trip, false));
  expect(moving.queue.pending).toEqual([]);
  expect(advance(moving, qaTransferFeed(102, true), 102, true).queue.pending).toEqual([]);
});
test.each([
  { quiet: false, duration: 1250 },
  { quiet: true, duration: 260 },
])('swaps at midpoint and unlocks once at $duration ms unless cancelled', ({ quiet, duration }) => {
  vi.useFakeTimers();
  try {
    const trip = depart(home, pose, inputGate(), quiet)!;
    expect(trip.duration).toBe(duration);
    const calls: string[] = [];
    const start = () =>
      scheduleTrip(
        trip,
        () => calls.push('swap'),
        () => calls.push('done'),
      );
    start()();
    start();
    vi.advanceTimersByTime(duration / 2 - 1);
    expect(calls).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(calls).toEqual(['swap']);
    vi.advanceTimersByTime(duration / 2 - 1);
    expect(calls).toEqual(['swap']);
    vi.advanceTimersByTime(1);
    expect(calls).toEqual(['swap', 'done']);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
