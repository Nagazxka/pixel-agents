export const CONTACT = 0.63;
export const LAND = 0.79;
const WINDUP = 0.36;
export const clamp = (t: number) => Math.max(0, Math.min(1, t));

export function lift(t: number) {
  return t < CONTACT
    ? clamp((t - WINDUP) / (CONTACT - WINDUP))
    : 1 - clamp((t - CONTACT) / (LAND - CONTACT));
}
