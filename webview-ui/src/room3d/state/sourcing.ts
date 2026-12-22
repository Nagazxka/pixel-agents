import type { RoomData } from './agentProjection';
import { ambiguousSnapshot, workshopView } from './pingouin';

export function sourcing(data: RoomData | null) {
  const view = workshopView(data, 'sourcing', ambiguousSnapshot(data), {
    zone: 'sourcing',
    name: 'Sourcing',
  });
  return {
    ...view,
    note: 'Profil sourcing : le feed ne sépare pas technique et sourcing ; aucune étape métier n’est inférée.',
  };
}
