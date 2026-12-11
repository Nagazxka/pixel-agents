import { describe, expect, it } from 'vitest';

import { type HermesBoard, reconcileAgents, retainUnavailableBoards } from '../src/hermes/model.js';

const board: HermesBoard = {
  id: 'alpha',
  label: 'Alpha',
  source_state: 'ok',
  message: null,
  agents: [
    {
      avatar_id: 17,
      assignee: 'seo',
      visual_status: 'blocked',
      running_proven: true,
      cards: [
        {
          id: 2,
          title: 'Needs a decision',
          status: 'blocked',
          heartbeat_state: 'not-applicable',
          block: { kind: 'needs_input', reason: 'Choose A or B' },
        },
        {
          id: 1,
          title: 'Live work',
          status: 'running',
          heartbeat_state: 'live',
          block: null,
        },
      ],
    },
  ],
};

describe('reconcileAgents', () => {
  it('does not merge identical assignées or overwrite same numeric IDs across instances', () => {
    const agents = reconcileAgents([
      { ...board, instance_id: 'a', instance_label: 'Instance A' },
      { ...board, id: 'beta', instance_id: 'b', instance_label: 'Instance B' },
    ]);
    expect(agents).toHaveLength(2);
    expect(agents.map((entry) => entry.instanceId)).toEqual(['a', 'b']);
    expect(new Set(agents.map((entry) => entry.id)).size).toBe(2);
    expect(agents.every((entry) => entry.cards.length === 2)).toBe(true);
  });
  it('retains the last board on failure, but never animates its stale work as active', () => {
    const failed: HermesBoard = { ...board, source_state: 'unavailable', agents: [] };
    const merged = retainUnavailableBoards([failed], [board]);
    const [agent] = reconcileAgents(merged);
    expect(agent.active).toBe(false);
    expect(agent.visualStatus).toBe('blocked');
    expect(agent.cards.find((card) => card.status === 'running')?.heartbeat_state).toBe('stale');
  });
  it('keeps stable numeric avatar ids and marks proven running avatars active', () => {
    const result = reconcileAgents([board]);

    expect(result).toEqual([
      expect.objectContaining({ id: 17, assignee: 'seo', active: true, visualStatus: 'blocked' }),
    ]);
  });

  it('deduplicates one avatar per assignee across boards while preserving all cards', () => {
    const second: HermesBoard = {
      ...board,
      id: 'beta',
      label: 'Beta',
      agents: [
        {
          ...board.agents[0],
          avatar_id: 17,
          cards: [
            {
              id: 9,
              title: 'Review beta',
              status: 'review',
              heartbeat_state: 'not-applicable',
              block: null,
            },
          ],
        },
      ],
    };

    const result = reconcileAgents([board, second]);

    expect(result).toHaveLength(1);
    expect(result[0].cards.map((card) => card.title)).toEqual([
      'Needs a decision',
      'Live work',
      'Review beta',
    ]);
  });
});
