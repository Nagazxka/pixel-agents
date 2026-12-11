import { describe, expect, it } from 'vitest';

import type { HermesCard } from '../src/hermes/model.js';
import { groupWorkload, workloadLabel } from '../src/hermes/workload.js';

function card(id: string, status: string, extra: Partial<HermesCard> = {}): HermesCard {
  return { id, title: id, status, heartbeat_state: 'not-applicable', block: null, ...extra };
}

describe('one bot with parallel tasks', () => {
  it('counts a live workstream separately from a blocked one, preserving both board identities', () => {
    const live = card('same-id', 'running', { heartbeat_state: 'live', boardId: 'one' });
    const blocked = card('same-id', 'blocked', { boardId: 'two' });
    expect(groupWorkload([live, blocked])).toEqual([
      { state: 'blocked', cards: [blocked] },
      { state: 'active', cards: [live] },
    ]);
    expect(workloadLabel('blocked', 1)).toBe('1 bloquée');
    expect(workloadLabel('active', 1)).toBe('1 en cours');
  });

  it('splits review, uncertain heartbeat, and unavailable-board cards without double counting', () => {
    const cards = [
      card('stale-board-active', 'running', { sourceStale: true, heartbeat_state: 'live' }),
      card('unproven', 'running', { heartbeat_state: 'unproven' }),
      card('stale-board-blocked', 'blocked', { sourceStale: true }),
      card('review-a', 'in_review'),
      card('review-b', 'review'),
      card('stale-heartbeat', 'running', { heartbeat_state: 'stale' }),
    ];
    const groups = groupWorkload(cards);
    expect(groups.map(({ state, cards }) => [state, cards.length])).toEqual([
      ['review', 2],
      ['unconfirmed', 2],
      ['stale', 2],
    ]);
    expect(groups.flatMap((group) => group.cards)).toHaveLength(cards.length);
  });

  it('does not imply activity for an unknown state', () => {
    expect(groupWorkload([card('unexpected', 'future-state')])[0].state).toBe('unconfirmed');
  });
});
