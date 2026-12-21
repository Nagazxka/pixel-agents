import { seats } from '../state/agentProjection';

export function inputGate() {
  const keys = new Set<string>();
  let paused = false;
  let generation = 0;
  return {
    generation: () => generation,
    keys,
    press(code: string) {
      if (!paused) keys.add(code);
    },
    canDrag: () => !paused,
    panel(value: string | null) {
      generation++;
      paused = value !== null;
      keys.clear();
    },
  };
}
export type InputGate = ReturnType<typeof inputGate>;

export interface Position {
  x: number;
  z: number;
}
const SPEED = 4;
const MAX_STEP_SECONDS = 0.05;
export const EDGE = 7;
export const PLANTERS = [-4, 4];
export const HALF_WIDTH = 1.6;
export const HALF_DEPTH = 0.85;
const RADIUS = 0.4;
const limit = (v: number) => Math.min(EDGE - RADIUS, Math.max(RADIUS - EDGE, v));
export function blocked(x: number, z: number) {
  if (limit(x) !== x || limit(z) !== z) return true;
  if (seats.some((seat) => Math.hypot(x - seat.x, z - seat.z) < 1.05)) return true;
  return (
    Math.abs(z) < HALF_DEPTH + RADIUS &&
    PLANTERS.some((center) => Math.abs(center - x) < HALF_WIDTH + RADIUS)
  );
}

export function move(
  p: Position,
  keys: ReadonlySet<string>,
  yaw: number,
  dt: number,
  furnished = true,
): Position {
  const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
  const right = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
  const length = Math.hypot(forward, right);
  if (!length) return p;
  const step = (SPEED * Math.min(dt, MAX_STEP_SECONDS)) / length;
  const x = p.x + step * (right * Math.cos(yaw) + forward * Math.sin(yaw));
  const z = p.z + step * (right * Math.sin(yaw) - forward * Math.cos(yaw));
  // Resolve axes separately for sliding. A capped step is shorter than either footprint.
  const nextX = furnished && blocked(limit(x), p.z) ? p.x : limit(x);
  return { x: nextX, z: furnished && blocked(nextX, limit(z)) ? p.z : limit(z) };
}
