import type { HermesCard } from './model.js';

const states = ['blocked', 'review', 'active', 'unconfirmed', 'stale'] as const;
export type WorkState = (typeof states)[number];
export type WorkGroup = { state: WorkState; cards: HermesCard[] };

const labels: Record<WorkState, readonly [string, string, string]> = {
  blocked: ['Bloquées', 'bloquée', 'bloquées'],
  review: ['À valider', 'à valider', 'à valider'],
  active: ['En cours', 'en cours', 'en cours'],
  unconfirmed: ['Activité non confirmée', 'non confirmée', 'non confirmées'],
  stale: ['Données périmées', 'périmée', 'périmées'],
};

export const workloadHeading = (state: WorkState) => labels[state][0];
export const workloadLabel = (state: WorkState, count: number) =>
  `${count.toString()} ${labels[state][count === 1 ? 1 : 2]}`;

function classify(card: HermesCard): WorkState {
  if (card.sourceStale) return 'stale';
  if (card.status === 'blocked') return 'blocked';
  if (card.status === 'review' || card.status === 'in_review') return 'review';
  if (card.status === 'running' && card.heartbeat_state === 'live') return 'active';
  return 'unconfirmed';
}

export function groupWorkload(cards: readonly HermesCard[]): WorkGroup[] {
  const groups = states.map((state): WorkGroup => ({ state, cards: [] }));
  const byState = new Map(groups.map((group) => [group.state, group.cards]));
  for (const card of cards) byState.get(classify(card))?.push(card);
  return groups.filter((group) => group.cards.length > 0);
}
