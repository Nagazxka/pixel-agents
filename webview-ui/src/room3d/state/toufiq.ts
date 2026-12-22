import type { RoomData } from './agentProjection';
import { ambiguousSnapshot, workshopView } from './pingouin';

export function toufiq(data: RoomData | null) {
  return workshopView(data, 'toufiq', ambiguousSnapshot(data));
}
