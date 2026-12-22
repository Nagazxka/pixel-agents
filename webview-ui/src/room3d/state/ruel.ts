import type { RoomData } from './agentProjection';
import { ambiguousSnapshot, workshopView } from './pingouin';

export function ruel(data: RoomData | null) {
  return workshopView(data, 'seo', ambiguousSnapshot(data));
}
