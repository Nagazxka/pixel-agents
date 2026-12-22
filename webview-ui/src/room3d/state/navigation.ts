import { blocked, type InputGate, type Position } from '../player/motion';

export interface Pose extends Position {
  yaw: number;
  pitch: number;
  distance: number;
  facing: number;
}
export type Zone = 'belvedere' | keyof typeof portals;
export const portals = {
  observatoire: { x: -3.32, z: 4.7, radius: 1.85 },
  salomon: { x: 3.32, z: 4.7, radius: 1.65 },
  pingouin: { x: 0, z: 0.5, radius: 1.4 },
  toufiq: { x: 0, z: -3.2, radius: 1.4 },
  ruel: { x: 0, z: -6.25, radius: 1.25 },
  sourcing: { x: 3.5, z: -5.8, radius: 1.35 },
} as const;
const portalIds = Object.keys(portals) as (keyof typeof portals)[];
const spawn = { x: 0, z: 4, yaw: 0, pitch: 0.32, distance: 6, facing: 0 };
export const zones = {
  belvedere: { id: 'belvedere', name: 'Belvédère', to: 'observatoire', spawn },
  observatoire: {
    id: 'observatoire',
    name: 'Observatoire Kanban',
    to: 'belvedere',
    spawn: { ...spawn, z: 0, pitch: 0.38 },
  },
  salomon: {
    id: 'salomon',
    name: 'Salomon · Arbitrages',
    to: 'belvedere',
    spawn: { ...spawn, z: -2, pitch: 0.25 },
  },
  pingouin: {
    id: 'pingouin',
    name: 'Pingouin · Atelier technique',
    to: 'belvedere',
    spawn: { ...spawn, z: -1, pitch: 0.16 },
  },
  toufiq: {
    id: 'toufiq',
    name: 'Toufiq · Studio création & UX',
    to: 'belvedere',
    spawn: { ...spawn, z: -1, pitch: 0.16 },
  },
  ruel: {
    id: 'ruel',
    name: 'Ruel · Tour SEO',
    to: 'belvedere',
    spawn: { ...spawn, z: -1, pitch: 0.16 },
  },
  sourcing: {
    id: 'sourcing',
    name: 'Sourcing · Ligne de qualification',
    to: 'belvedere',
    spawn: { ...spawn, z: -1, pitch: 0.16 },
  },
} as const satisfies { [K in Zone]: { id: K; name: string; to: Zone; spawn: Pose } };
export interface Visit {
  zone: Zone;
  saved?: Pose;
}
export const home: Visit = { zone: 'belvedere' };
export function nearbyDestination(zone: Zone, p: Position): Zone | null {
  if (zone !== 'belvedere') return 'belvedere';
  for (const id of portalIds) {
    const portal = portals[id];
    if (Math.hypot(p.x - portal.x, p.z - portal.z) <= portal.radius) return id;
  }
  return null;
}
export interface Trip {
  arrival: Visit;
  pose: Pose;
  duration: number;
  tunnel: boolean;
}
export function pauseEffects(trip: Trip | null, panel: boolean) {
  return trip !== null || panel;
}
export function scheduleTrip(trip: Trip, swap: () => void, finish: () => void) {
  const midway = setTimeout(swap, trip.duration / 2);
  const end = setTimeout(finish, trip.duration);
  return () => {
    clearTimeout(midway);
    clearTimeout(end);
  };
}
export function depart(
  visit: Visit,
  rig: Pose,
  gate: InputGate,
  quiet: boolean,
  destination?: Zone,
): Trip | null {
  const zone = nearbyDestination(visit.zone, rig);
  if (!gate.canDrag() || !zone || (destination !== undefined && destination !== zone)) return null;
  const { x, z, yaw, pitch, distance, facing } = rig;
  const saved = visit.saved;
  const returning = zone === 'belvedere';
  gate.panel('portal');
  return {
    arrival: returning ? home : { zone, saved: { x, z, yaw, pitch, distance, facing } },
    pose: returning && saved && !blocked(saved.x, saved.z) ? saved : zones[zone].spawn,
    duration: quiet ? 260 : 1250,
    tunnel: !quiet,
  };
}
