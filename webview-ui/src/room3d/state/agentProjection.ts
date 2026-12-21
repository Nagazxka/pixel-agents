import { type HermesFeed, instanceId, reconcileAgents } from '../../hermes/model';
import { groupWorkload, type WorkState } from '../../hermes/workload';

export const seats = [
  { x: -2, z: -3.2 },
  { x: 2, z: -3.2 },
  { x: -4.6, z: -3.2 },
  { x: 4.6, z: -3.2 },
  { x: -3.5, z: 2.6 },
  { x: 3.5, z: 2.6 },
];
export const signals = {
  blocked: ['Bloqué', 'salmon'],
  review: ['À valider', 'gold'],
  active: ['En cours', 'aquamarine'],
  stale: ['Périmé', 'plum'],
  unconfirmed: ['Non confirmé', 'lightskyblue'],
  idle: ['Au repos', 'silver'],
} as const;
export const MAX_AGE_SECONDS = 30;
export function project(feed: HermesFeed, now: number, offline = false) {
  const age = Math.floor(now - feed.generated_at);
  const expired = offline || age > MAX_AGE_SECONDS || age < -MAX_AGE_SECONDS;
  const boards = feed.boards.map((board) => ({
    ...board,
    source_state: expired ? ('unavailable' as const) : board.source_state,
    agents: board.agents.map((agent) => ({
      ...agent,
      cards: agent.cards.map((card) => ({
        ...card,
        heartbeat_state:
          !agent.running_proven && card.heartbeat_state === 'live'
            ? ('unproven' as const)
            : card.heartbeat_state,
      })),
    })),
  }));
  const agents = reconcileAgents(boards).map((agent, index) => {
    const groups = groupWorkload(
      agent.cards.map((card) => ({
        ...card,
        sourceStale:
          card.sourceStale || (card.status === 'running' && card.heartbeat_state === 'stale'),
      })),
    );
    const sources = boards.filter(
      (b) =>
        instanceId(b) === agent.instanceId && b.agents.some((a) => a.assignee === agent.assignee),
    );
    const state: WorkState | 'idle' =
      groups[0]?.state ?? (sources.some((b) => b.source_state === 'ok') ? 'idle' : 'stale');
    return {
      key: JSON.stringify([agent.instanceId, agent.assignee]),
      name: agent.assignee,
      boards: sources.map((b) => b.label),
      instance: agent.instanceId,
      groups,
      state,
      seat: seats[index] ?? null,
    };
  });
  return { agents, boards, expired, age };
}
export type RoomData = ReturnType<typeof project>;
export type Profile = RoomData['agents'][number];
