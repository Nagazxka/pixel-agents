import type { RoomData } from './agentProjection';
import { workshopView } from './pingouin';

export function toufiq(data: RoomData | null) {
  // A contradictory signal anywhere in the snapshot invalidates the entire studio.
  const ambiguous = data?.boards.some((board) =>
    board.agents.some((agent) =>
      agent.cards.some((card) =>
        card.status === 'running'
          ? card.heartbeat_state !== 'live' || agent.running_proven !== true
          : card.heartbeat_state !== 'not-applicable' || !card.status.trim(),
      ),
    ),
  );
  return workshopView(data, 'toufiq', ambiguous);
}
