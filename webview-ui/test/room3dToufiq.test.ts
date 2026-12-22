import { expect, test } from 'vitest';

import type { HermesCard, HermesFeed } from '../src/hermes/model';
import { project } from '../src/room3d/state/agentProjection';
import { toufiq } from '../src/room3d/state/toufiq';

const live: HermesCard = {
  id: 1,
  title: 'SQL',
  status: 'running',
  heartbeat_state: 'live',
  block: null,
};
const review: HermesCard = { ...live, status: 'review', heartbeat_state: 'not-applicable' };
const ready = { ...review, status: 'ready', title: 'UX CRO · REVIEW · running' };
const block = { kind: 'needs_input', reason: 'Evan : <script>1</script>' };
const blocked = { ...review, status: 'blocked', block };
function fixture(...cards: HermesCard[]): HermesFeed {
  return {
    generated_at: 100,
    refresh_seconds: 10,
    boards: [
      {
        id: 'ops',
        label: 'SQL',
        instance_id: 'qa',
        source_state: 'ok',
        message: null,
        agents: [
          {
            avatar_id: 1,
            visual_status: 'blocked',
            running_proven: true,
            assignee: 'toufiq',
            cards,
          },
        ],
      },
    ],
  };
}
test('raw attribution only, no title or board inference and no mutation', () => {
  const feed = fixture(live, review, blocked, ready);
  const agents = feed.boards[0].agents;
  for (const assignee of ['Toufiq', ' toufiq', 'toufiq ', 'CMO', 'default', 'sourcing'])
    agents.push({ ...agents[0], assignee });
  const before = structuredClone(feed);
  const data = project(feed, 100);
  const snapshot = structuredClone(data);
  const view = toufiq(data);
  expect(view.counts).toEqual({ active: 1, review: 1, blocked: 1, unknown: 1 });
  expect(view.rows.map((r) => r.card.status)).toEqual(['running', 'review', 'blocked', 'ready']);
  expect(view.rows[2].card.block).toEqual(block);
  expect(feed).toEqual(before);
  expect(data).toEqual(snapshot);
});
test('unavailable, empty and missing historical route are distinct', () => {
  expect(toufiq(null).summary).toMatch(/indisponible/);
  const feed = fixture();
  expect(toufiq(project(feed, 100)).summary).toMatch(/Aucune carte Toufiq/);
  feed.boards[0].agents = [];
  expect(toufiq(project(feed, 100)).summary).toMatch(/Toufiq absent.*historique/i);
});
test.each(['expired', 'offline', 'partial', 'unavailable', 'peer', 'stale', 'unproven', 'proof'])(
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
        assignee: 'other',
        cards: [{ ...ready, sourceStale: true }],
      });
    if (scenario === 'stale') board.agents[0].cards[1] = { ...review, heartbeat_state: 'stale' };
    if (scenario === 'unproven')
      board.agents[0].cards.push({ ...live, heartbeat_state: 'unproven' });
    if (scenario === 'proof') board.agents[0].running_proven = false;
    const view = toufiq(project(feed, scenario === 'expired' ? 131 : 100, scenario === 'offline'));
    expect(view.counts).toEqual({
      active: 0,
      review: 0,
      blocked: 0,
      unknown: board.agents[0].cards.length,
    });
    expect(view.summary).toMatch(/non confirmée/);
  },
);
test('duplicate occurrences ignore extensions and ordering', () => {
  let extra: unknown = null;
  for (let i = 0; i < 20000; i++) extra = { extra };
  const deep = { ...blocked, extra, block: { ...block, extra } };
  const feed = fixture(
    deep,
    { ...blocked, block: { reason: 'A', kind: 'dependency' } },
    deep,
    live,
  );
  const view = toufiq(project(feed, 100));
  expect(new Set(view.rows.map((r) => r.key)).size).toBe(4);
  feed.boards[0].agents[0].cards.reverse();
  expect(toufiq(project(feed, 100))).toEqual(view);
  expect(JSON.stringify(view)).not.toContain('extra');
});
