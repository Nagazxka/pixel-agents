import { blocked, type InputGate, type Position } from '../player/motion';

export interface Pose extends Position {
  yaw: number;
  pitch: number;
  distance: number;
  facing: number;
}
export type Zone = 'belvedere' | 'observatoire';
export const portal = { x: -3.32, z: 4.7, radius: 1.85 };
const spawn = { x: 0, z: 4, yaw: 0, pitch: 0.32, distance: 6, facing: 0 };
export const zones = {
  belvedere: { id: 'belvedere', name: 'Belvédère', to: 'observatoire', spawn },
  observatoire: {
    id: 'observatoire',
    name: 'Observatoire Kanban',
    to: 'belvedere',
    spawn: { ...spawn, z: 0, pitch: 0.38 },
  },
} as const satisfies { [K in Zone]: { id: K; name: string; to: Zone; spawn: Pose } };
export interface Visit {
  zone: Zone;
  saved?: Pose;
}
export const home: Visit = { zone: 'belvedere' };
export function nearPortal(zone: Zone, p: Position) {
  return zone !== 'belvedere' || Math.hypot(p.x - portal.x, p.z - portal.z) <= portal.radius;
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
export function depart(visit: Visit, rig: Pose, gate: InputGate, quiet: boolean): Trip | null {
  if (!gate.canDrag() || !nearPortal(visit.zone, rig)) return null;
  const zone = zones[visit.zone].to;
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
