import { describe, expect, it } from 'vitest';

import { parseFeed } from '../src/hermes/feed.js';
import {
  type HermesBoard,
  type HermesCard,
  reconcileAgents,
  TEAM_ASSIGNEES,
} from '../src/hermes/model.js';
import {
  groupWorkload,
  teamAgentStatus,
  teamDecisions,
  workloadLabel,
} from '../src/hermes/workload.js';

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

  it('keeps separate cards with identical prompts and deduplicates only the same identity', () => {
    const item = (id: string) =>
      card(id, 'blocked', { boardId: 'abc', block: { kind: 'evan', reason: 'Valider' } });
    const cards = [item('x'), item('y'), item('x')];
    expect(groupWorkload(cards, true)[0].cards.map((c) => c.id)).toEqual(['x', 'y']);
    expect(
      teamDecisions([{ id: 1, assignee: 'Ruel', cards }]).map((d) => [d.cardId, d.status]),
    ).toEqual([
      ['x', 'blocked'],
      ['y', 'blocked'],
    ]);
  });

  it('separates Evan, follow-up, and incident blocks and deduplicates one decision per card', () => {
    const duplicate = {
      status: 'blocked',
      boardId: 'alpha',
      boardLabel: 'Projet Alpha',
      block: { kind: 'evan', reason: 'Choisir le domaine' },
    } satisfies Partial<HermesCard>;
    const groups = groupWorkload(
      [
        card('evan-a', 'blocked', duplicate),
        card('evan-a', 'blocked', duplicate),
        card('evan-other-project', 'blocked', { ...duplicate, boardId: 'beta' }),
        card('followup', 'blocked', { block: { kind: 'followup', reason: 'Vérifier demain' } }),
        card('incident', 'blocked', { block: { kind: 'incident', reason: 'API en panne' } }),
      ],
      true,
    );

    const legacy = card('legacy', 'blocked', duplicate);
    expect(groupWorkload([legacy])).toEqual([{ state: 'blocked', cards: [legacy] }]);
    expect(groups.map(({ state, cards }) => [state, cards.length])).toEqual([
      ['evan', 2],
      ['followup', 1],
      ['blocked', 1],
    ]);
    expect(workloadLabel('evan', 2)).toBe('2 à toi');
    expect(workloadLabel('followup', 1)).toBe('1 à suivre');
  });

  it('only reports active for a live heartbeat and never reports available during an outage', () => {
    const live = card('live', 'running', { heartbeat_state: 'live' });
    const stale = card('stale', 'running', { heartbeat_state: 'stale' });

    expect(teamAgentStatus([], false)).toEqual({ state: 'available', label: 'Disponible' });
    expect(teamAgentStatus([live], false)).toEqual({ state: 'active', label: 'En cours' });
    expect(teamAgentStatus([stale], false)).toEqual({
      state: 'unconfirmed',
      label: 'Activité non confirmée',
    });
    expect(teamAgentStatus([], true)).toEqual({ state: 'stale', label: 'Source indisponible' });
  });

  it('keeps the three team bots stable and present through empty and populated transitions', () => {
    const board: HermesBoard = {
      id: 'alpha',
      label: 'Projet Alpha',
      source_state: 'ok',
      message: null,
      agents: [],
    };
    const empty = reconcileAgents([board], true);
    const populated = reconcileAgents(
      [
        {
          ...board,
          agents: [
            {
              avatar_id: 999,
              assignee: 'Pingouin',
              visual_status: 'running',
              running_proven: true,
              cards: [card('live', 'running', { heartbeat_state: 'live' })],
            },
          ],
        },
      ],
      true,
    );

    expect(empty.map(({ assignee }) => assignee)).toEqual(TEAM_ASSIGNEES);
    expect(populated.map(({ assignee }) => assignee)).toEqual(TEAM_ASSIGNEES);
    expect(populated.map(({ id }) => id)).toEqual(empty.map(({ id }) => id));
    expect(populated.find(({ assignee }) => assignee === 'Pingouin')?.active).toBe(true);
  });

  it('accepts the explicit team contract and exposes unique Evan decisions by project and bot', () => {
    const parsed = parseFeed({
      team: true,
      generated_at: 1,
      refresh_seconds: 10,
      boards: [
        {
          id: 'alpha',
          label: 'Projet Alpha',
          source_state: 'ok',
          message: null,
          agents: [
            {
              avatar_id: 1,
              assignee: 'Ruel',
              visual_status: 'blocked',
              running_proven: false,
              cards: [
                card('decision', 'blocked', {
                  block: { kind: 'evan', reason: 'Choisir le domaine' },
                }),
              ],
            },
          ],
        },
      ],
    });
    const agents = reconcileAgents(parsed.boards, parsed.team);

    expect(parsed.team).toBe(true);
    expect(teamDecisions(agents)).toEqual([
      expect.objectContaining({
        assignee: 'Ruel',
        boardLabel: 'Projet Alpha',
        reason: 'Choisir le domaine',
      }),
    ]);
  });
});
