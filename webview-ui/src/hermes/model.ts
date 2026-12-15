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
  instance_id?: string;
  instance_label?: string;
  source_state: 'ok' | 'unavailable';
  message: string | null;
  agents: HermesAgent[];
}

export interface HermesFeed {
  team?: boolean;
  generated_at: number;
  refresh_seconds: number;
  boards: HermesBoard[];
}

export const TEAM_ASSIGNEES = ['Pingouin', 'Ruel', 'Salomon'] as const;
const teamAgentIds = new Map<string, number>(
  TEAM_ASSIGNEES.map((name, index) => [name, 2_100_001 + index]),
);
const fixedTeamAgentIds = new Set(teamAgentIds.values());

function dynamicTeamAgentId(assignee: string): number {
  let high = 2_166_136_261;
  let low = 5_381;
  for (let index = 0; index < assignee.length; index += 1) {
    const code = assignee.charCodeAt(index);
    high = Math.imul(high ^ code, 16_777_619);
    low = Math.imul(low, 33) ^ code;
  }
  return (high >>> 0) * 0x20_0000 + (low & 0x1f_ffff);
}

function dynamicTeamAgentIds(boards: readonly HermesBoard[]): Map<string, number> {
  const assignees = [
    ...new Set(
      boards.flatMap((board) =>
        board.agents
          .map(({ assignee }) => assignee)
          .filter((assignee) => !teamAgentIds.has(assignee)),
      ),
    ),
  ].sort((a, b) => a.localeCompare(b));
  const used = new Set(fixedTeamAgentIds);
  return new Map(
    assignees.map((assignee) => {
      let id = dynamicTeamAgentId(assignee);
      while (used.has(id)) id = id === Number.MAX_SAFE_INTEGER ? 0 : id + 1;
      used.add(id);
      return [assignee, id];
    }),
  );
}

export interface ReconciledAgent {
  id: number;
  assignee: string;
  instanceId: string;
  active: boolean;
  visualStatus: HermesVisualStatus;
  cards: HermesCard[];
}

export const instanceId = (board: HermesBoard) => board.instance_id ?? 'local';

export function listInstances(boards: readonly HermesBoard[]) {
  const instances = new Map<string, { id: string; label: string }>();
  for (const board of boards) {
    const id = instanceId(board);
    instances.set(id, { id, label: board.instance_label ?? 'Hermes local' });
  }
  return [...instances.values()];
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
    const cached = previous.find(
      (item) => item.id === board.id && instanceId(item) === instanceId(board),
    );
    return cached ? { ...board, agents: cached.agents } : board;
  });
}

export function reconcileAgents(boards: HermesBoard[], team = false): ReconciledAgent[] {
  const agents = new Map<string, ReconciledAgent>();
  const dynamicIds = team ? dynamicTeamAgentIds(boards) : new Map<string, number>();
  const usedIds = new Set<number>();
  for (const board of boards) {
    const scope = instanceId(board);
    for (const source of board.agents) {
      const key = JSON.stringify(team ? ['team', source.assignee] : [scope, source.assignee]);
      const existing = agents.get(key);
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
        let id = team
          ? (teamAgentIds.get(source.assignee) ?? dynamicIds.get(source.assignee)!)
          : source.avatar_id;
        if (!team) {
          while (usedIds.has(id)) id = id === Number.MAX_SAFE_INTEGER ? 0 : id + 1;
          usedIds.add(id);
        }
        agents.set(key, {
          id,
          assignee: source.assignee,
          instanceId: team ? 'team' : scope,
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
  if (team) {
    for (const assignee of TEAM_ASSIGNEES) {
      const key = JSON.stringify(['team', assignee]);
      if (agents.has(key)) continue;
      agents.set(key, {
        id: teamAgentIds.get(assignee)!,
        assignee,
        instanceId: 'team',
        active: false,
        visualStatus: 'running-stale',
        cards: [],
      });
    }
    const fixed = TEAM_ASSIGNEES.map(
      (assignee) => agents.get(JSON.stringify(['team', assignee]))!,
    );
    const dynamic = [...agents.values()]
      .filter(({ assignee }) => !teamAgentIds.has(assignee))
      .sort((a, b) => a.assignee.localeCompare(b.assignee));
    return [...fixed, ...dynamic];
  }
  return [...agents.values()].sort(
    (a, b) =>
      statusRank[a.visualStatus] - statusRank[b.visualStatus] ||
      a.assignee.localeCompare(b.assignee),
  );
}
