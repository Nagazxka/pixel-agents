import { describe, expect, it } from 'vitest';

import {
  type HermesBoard,
  reconcileAgents,
  retainUnavailableBoards,
  TEAM_ASSIGNEES,
} from '../src/hermes/model.js';
import { teamDecisions } from '../src/hermes/workload.js';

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

  it('keeps the resting trio first and adds every backend-authorized team identity unchanged', () => {
    const result = reconcileAgents(
      [
        {
          ...board,
          agents: [
            {
              ...board.agents[0],
              avatar_id: 2_100_001,
              assignee: 'Iris',
              cards: [{ ...board.agents[0].cards[0], title: 'Décision Iris' }],
            },
            {
              ...board.agents[0],
              avatar_id: 2_100_001,
              assignee: 'Agent · seo_safe-1.0',
              cards: [{ ...board.agents[0].cards[1], title: 'Audit profil' }],
            },
          ],
        },
      ],
      true,
    );

    expect(result.map(({ assignee }) => assignee)).toEqual([
      ...TEAM_ASSIGNEES,
      'Agent · seo_safe-1.0',
      'Iris',
    ]);
    expect(result.find(({ assignee }) => assignee === 'Iris')?.cards[0].title).toBe('Décision Iris');
    expect(result.find(({ assignee }) => assignee === 'Agent · seo_safe-1.0')?.cards[0].title).toBe(
      'Audit profil',
    );
  });

  it('keeps fixed and dynamic team ids unique and stable across arrivals and departures', () => {
    const agent = (assignee: string) => ({
      ...board.agents[0],
      avatar_id: 2_100_001,
      assignee,
    });
    const snapshot = (assignees: string[]) =>
      reconcileAgents(
        [{ ...board, agents: assignees.map(agent) }],
        true,
      );
    const irisOnly = snapshot(['Iris']);
    const together = snapshot(['Agent · futur', 'Iris', 'Pingouin']);
    const futureOnly = snapshot(['Agent · futur']);

    expect(irisOnly.slice(0, 3).map(({ id }) => id)).toEqual([2_100_001, 2_100_002, 2_100_003]);
    expect(together.slice(0, 3).map(({ id }) => id)).toEqual([2_100_001, 2_100_002, 2_100_003]);
    expect(new Set(together.map(({ id }) => id)).size).toBe(together.length);
    expect(together.find(({ assignee }) => assignee === 'Iris')?.id).toBe(
      irisOnly.find(({ assignee }) => assignee === 'Iris')?.id,
    );
    expect(together.find(({ assignee }) => assignee === 'Agent · futur')?.id).toBe(
      futureOnly.find(({ assignee }) => assignee === 'Agent · futur')?.id,
    );
  });

  it('keeps decisions from dynamic identities addressable by their own rendered agent', () => {
    const [decision] = teamDecisions(
      reconcileAgents(
        [
          {
            ...board,
            agents: [
              {
                ...board.agents[0],
                assignee: 'Iris',
                cards: [
                  {
                    ...board.agents[0].cards[0],
                    block: { kind: 'evan', reason: 'Choisir la variante' },
                  },
                ],
              },
            ],
          },
        ],
        true,
      ),
    );

    expect(decision).toEqual(
      expect.objectContaining({ assignee: 'Iris', reason: 'Choisir la variante' }),
    );
    expect(decision.agentId).toBe(
      reconcileAgents([{ ...board, agents: [{ ...board.agents[0], assignee: 'Iris' }] }], true).find(
        ({ assignee }) => assignee === 'Iris',
      )?.id,
    );
  });
});
