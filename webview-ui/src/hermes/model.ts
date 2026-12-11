export type HermesVisualStatus = 'blocked' | 'review' | 'running' | 'running-stale';

export interface HermesBlock {
  kind: string;
  reason: string;
}

export interface HermesCard {
  id: string | number;
  title: string;
  status: string;
  heartbeat_state: 'live' | 'stale' | 'unproven' | 'not-applicable';
  block: HermesBlock | null;
  boardId?: string;
  boardLabel?: string;
  sourceStale?: boolean;
}

export interface HermesAgent {
  avatar_id: number;
  assignee: string;
  visual_status: HermesVisualStatus;
  running_proven: boolean;
  cards: HermesCard[];
}

export interface HermesBoard {
  id: string;
  label: string;
  source_state: 'ok' | 'unavailable';
  message: string | null;
  agents: HermesAgent[];
}

export interface HermesFeed {
  generated_at: number;
  refresh_seconds: number;
  boards: HermesBoard[];
}

export interface ReconciledAgent {
  id: number;
  assignee: string;
  active: boolean;
  visualStatus: HermesVisualStatus;
  cards: HermesCard[];
}

const statusRank: Record<HermesVisualStatus, number> = {
  blocked: 0,
  review: 1,
  running: 2,
  'running-stale': 3,
};

export function retainUnavailableBoards(
  next: HermesBoard[],
  previous: HermesBoard[],
): HermesBoard[] {
  return next.map((board) => {
    if (board.source_state === 'ok') return board;
    const cached = previous.find((item) => item.id === board.id);
    return cached ? { ...board, agents: cached.agents } : board;
  });
}

export function reconcileAgents(boards: HermesBoard[]): ReconciledAgent[] {
  const agents = new Map<string, ReconciledAgent>();
  for (const board of boards) {
    for (const source of board.agents) {
      const existing = agents.get(source.assignee);
      const stale = board.source_state === 'unavailable';
      const active = !stale && source.running_proven;
      const visualStatus =
        stale && source.visual_status === 'running' ? 'running-stale' : source.visual_status;
      const cards = source.cards.map((card) => ({
        ...card,
        boardId: board.id,
        boardLabel: board.label,
        sourceStale: stale,
        heartbeat_state:
          stale && card.heartbeat_state === 'live' ? ('stale' as const) : card.heartbeat_state,
      }));
      if (!existing) {
        agents.set(source.assignee, {
          id: source.avatar_id,
          assignee: source.assignee,
          active,
          visualStatus,
          cards,
        });
        continue;
      }
      existing.active ||= active;
      existing.cards.push(...cards);
      if (statusRank[visualStatus] < statusRank[existing.visualStatus]) {
        existing.visualStatus = visualStatus;
      }
    }
  }
  return [...agents.values()].sort(
    (a, b) =>
      statusRank[a.visualStatus] - statusRank[b.visualStatus] ||
      a.assignee.localeCompare(b.assignee),
  );
}
