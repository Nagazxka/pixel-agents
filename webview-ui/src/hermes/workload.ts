import type { HermesCard } from './model.js';

const states = ['evan', 'followup', 'blocked', 'review', 'active', 'unconfirmed', 'stale'] as const;
export type WorkState = (typeof states)[number];
export type WorkGroup = { state: WorkState; cards: HermesCard[] };

const labels: Record<WorkState, readonly [string, string, string]> = {
  evan: ['À toi', 'à toi', 'à toi'],
  followup: ['À suivre', 'à suivre', 'à suivre'],
  blocked: ['Bloquées', 'bloquée', 'bloquées'],
  review: ['À valider', 'à valider', 'à valider'],
  active: ['En cours', 'en cours', 'en cours'],
  unconfirmed: ['Activité non confirmée', 'non confirmée', 'non confirmées'],
  stale: ['Données périmées', 'périmée', 'périmées'],
};

export const workloadHeading = (state: WorkState) => labels[state][0];
export const workloadLabel = (state: WorkState, count: number) =>
  `${count.toString()} ${labels[state][count === 1 ? 1 : 2]}`;

function classify(card: HermesCard, team: boolean): WorkState {
  if (card.sourceStale) return 'stale';
  if (card.status === 'blocked') {
    if (team && card.block?.kind === 'evan') return 'evan';
    if (team && card.block?.kind === 'followup') return 'followup';
    return 'blocked';
  }
  if (card.status === 'review' || card.status === 'in_review') return 'review';
  if (card.status === 'running' && card.heartbeat_state === 'live') return 'active';
  return 'unconfirmed';
}

export const decisionKey = (card: HermesCard) =>
  JSON.stringify([card.boardId ?? '', card.id, card.status]);

export function groupWorkload(cards: readonly HermesCard[], team = false): WorkGroup[] {
  const groups = states.map((state): WorkGroup => ({ state, cards: [] }));
  const byState = new Map(groups.map((group) => [group.state, group.cards]));
  const decisions = new Set<string>();
  for (const card of cards) {
    const state = classify(card, team);
    if (state === 'evan') {
      const key = decisionKey(card);
      if (decisions.has(key)) continue;
      decisions.add(key);
    }
    byState.get(state)?.push(card);
  }
  return groups.filter((group) => group.cards.length > 0);
}

export interface TeamDecision {
  key: string;
  cardId: HermesCard['id'];
  status: string;
  title: string;
  agentId: number;
  assignee: string;
  boardId: string;
  boardLabel: string;
  reason: string;
}

export type TeamAgentState = WorkState | 'available';

export function teamAgentStatus(
  cards: readonly HermesCard[],
  unavailable: boolean,
): { state: TeamAgentState; label: string } {
  if (unavailable) return { state: 'stale', label: 'Source indisponible' };
  const first = groupWorkload(cards, true)[0];
  if (!first) return { state: 'available', label: 'Disponible' };
  const statusLabels: Record<WorkState, string> = {
    evan: 'À toi',
    followup: 'À suivre',
    blocked: 'Bloqué',
    review: 'À valider',
    active: 'En cours',
    unconfirmed: 'Activité non confirmée',
    stale: 'Source indisponible',
  };
  return { state: first.state, label: statusLabels[first.state] };
}

export function teamDecisions(
  agents: readonly { id: number; assignee: string; cards: readonly HermesCard[] }[],
): TeamDecision[] {
  const seen = new Set<string>();
  const decisions: TeamDecision[] = [];
  for (const agent of agents) {
    const cards =
      groupWorkload(agent.cards, true).find(({ state }) => state === 'evan')?.cards ?? [];
    for (const card of cards) {
      const key = decisionKey(card);
      if (seen.has(key)) continue;
      seen.add(key);
      decisions.push({
        key,
        cardId: card.id,
        status: card.status,
        title: card.title,
        agentId: agent.id,
        assignee: agent.assignee,
        boardId: card.boardId ?? '',
        boardLabel: card.boardLabel ?? 'Projet',
        reason: card.block?.reason ?? '',
      });
    }
  }
  return decisions;
}
