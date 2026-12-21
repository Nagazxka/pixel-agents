import { expect, test } from 'vitest';

import type { HermesCard, HermesFeed } from '../src/hermes/model';
import { project } from '../src/room3d/state/agentProjection';
import { pingouin } from '../src/room3d/state/pingouin';

const live: HermesCard = {
  id: 1,
  title: 'QA',
  status: 'running',
  heartbeat_state: 'live',
  block: null,
};
const review: HermesCard = { ...live, status: 'review', heartbeat_state: 'not-applicable' };
const block = { kind: 'needs_input', reason: 'Evan : <script>1</script>' };
const blocked = { ...review, status: 'blocked', block };
function fixture(...cards: HermesCard[]): HermesFeed {
  return {
    generated_at: 100,
    refresh_seconds: 10,
    boards: [
      {
        id: 'qa',
        label: 'QA',
        source_state: 'ok',
        message: null,
        agents: [
          {
            avatar_id: 1,
            visual_status: 'running',
            running_proven: true,
            assignee: 'sourcing',
            cards,
          },
        ],
      },
    ],
  };
}

test('only raw sourcing; proof, review and blocker are independent of display status', () => {
  const feed = fixture(
    live,
    review,
    blocked,
    { ...review, status: 'ready' },
    { ...live, heartbeat_state: 'unproven' },
  );
  const agents = feed.boards[0].agents;
  for (const assignee of ['Sourcing', ' sourcing', 'sourcing ', 'Pingouin', 'default'])
    agents.push({ ...agents[0], assignee });
  agents.push({ ...agents[0], running_proven: false, cards: [live] });
  const before = structuredClone(feed);
  const data = project(feed, 100);
  const snapshot = structuredClone(data);
  const view = pingouin(data);
  expect(view.counts).toEqual({ active: 1, review: 1, blocked: 1, unknown: 3 });
  expect(view.rows.find((r) => r.kind === 'blocked')?.card.block).toEqual(block);
  expect(feed).toEqual(before);
  expect(data).toEqual(snapshot);
});
test('missing vs empty', () => {
  expect(pingouin(null).summary).toMatch(/indisponible/);
  const feed = fixture();
  expect(pingouin(project(feed, 100)).summary).toMatch(/Aucune carte/);
  feed.boards[0].agents = [];
  expect(pingouin(project(feed, 100)).summary).toMatch(/Pingouin absent/);
});
test.each(['expired', 'offline', 'partial', 'unavailable', 'peer', 'stale'])(
  'global uncertainty: %s',
  (scenario) => {
    const feed = fixture(live, review, blocked);
    const board = feed.boards[0];
    if (scenario === 'partial')
      feed.boards.push({ ...board, agents: [], source_state: 'unavailable' });
    if (scenario === 'unavailable') board.source_state = 'unavailable';
    if (scenario === 'peer')
      board.agents.push({
        ...board.agents[0],
        assignee: 'seo',
        cards: [{ ...live, sourceStale: true }],
      });
    if (scenario === 'stale') board.agents[0].cards[1] = { ...review, heartbeat_state: 'stale' };
    const view = pingouin(
      project(feed, scenario === 'expired' ? 131 : 100, scenario === 'offline'),
    );
    expect(view.counts).toEqual({ active: 0, review: 0, blocked: 0, unknown: 3 });
    expect(view.rows.map((r) => r.kind)).toEqual(['unknown', 'unknown', 'unknown']);
    expect(view.summary).toMatch(/non confirmée/);
  },
);
test('canonical occurrences ignore deep extensions and input order', () => {
  let extra: unknown = null;
  for (let i = 0; i < 20000; i++) extra = { extra };
  const deep = { ...blocked, extra, block: { ...block, extra } };
  const feed = fixture(
    deep,
    { ...blocked, block: { reason: 'A', kind: 'dependency' } },
    live,
    deep,
  );
  const view = pingouin(project(feed, 100));
  expect(new Set(view.rows.map((r) => r.key)).size).toBe(4);
  feed.boards[0].agents[0].cards.reverse();
  expect(pingouin(project(feed, 100))).toEqual(view);
  expect(JSON.stringify(view)).not.toContain('extra');
});
