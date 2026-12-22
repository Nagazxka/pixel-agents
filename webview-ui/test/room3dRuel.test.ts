import { expect, test } from 'vitest';

import type { HermesCard, HermesFeed } from '../src/hermes/model';
import { project } from '../src/room3d/state/agentProjection';
import { ruel } from '../src/room3d/state/ruel';

const live: HermesCard = {
  id: 1,
  title: 'Misc',
  status: 'running',
  heartbeat_state: 'live',
  block: null,
};
const review: HermesCard = { ...live, status: 'review', heartbeat_state: 'not-applicable' };
const ready = { ...review, status: 'ready', title: 'SEO audit · review · running' };
const block = { kind: 'needs_input', reason: 'Evan : <script>1</script>' };
const blocked = { ...review, status: 'blocked', block };
function fixture(...cards: HermesCard[]): HermesFeed {
  return {
    generated_at: 100,
    refresh_seconds: 10,
    boards: [
      {
        id: 'ops',
        label: 'review · running',
        instance_id: 'qa',
        source_state: 'ok',
        message: null,
        agents: [
          { avatar_id: 1, visual_status: 'blocked', running_proven: true, assignee: 'seo', cards },
        ],
      },
    ],
  };
}
test('only raw seo; board, title and display status never determine activity', () => {
  const feed = fixture(live, review, blocked, ready);
  const agents = feed.boards[0].agents;
  for (const assignee of ['SEO', ' seo', 'seo ', 'Ruel', 'ruel', 'default', 'toufiq', 'sourcing'])
    agents.push({ ...agents[0], assignee });
  const before = structuredClone(feed);
  const data = project(feed, 100);
  const snapshot = structuredClone(data);
  const view = ruel(data);
  expect(view.zone).toBe('ruel');
  expect(view.counts).toEqual({ active: 1, review: 1, blocked: 1, unknown: 1 });
  expect(view.rows.map((r) => r.card.status)).toEqual(['running', 'review', 'blocked', 'ready']);
  expect(view.rows[2].card.block).toEqual(block);
  expect(feed).toEqual(before);
  expect(data).toEqual(snapshot);
});
test('absence is not an empty workload or a missing feed', () => {
  expect(ruel(null).summary).toMatch(/indisponible/);
  const feed = fixture();
  expect(ruel(project(feed, 100)).summary).toMatch(/Aucune carte Ruel/);
  feed.boards[0].agents = [];
  expect(ruel(project(feed, 100)).summary).toMatch(/Ruel absent/);
});
test.each(['expired', 'partial', 'unavailable', 'peer', 'stale', 'unproven', 'proof', 'ambiguous'])(
  'global uncertainty: %s',
  (scenario) => {
    const feed = fixture(live, review, blocked);
    const board = feed.boards[0];
    const agent = board.agents[0];
    if (scenario === 'partial')
      feed.boards.push({ ...board, agents: [], source_state: 'unavailable' });
    if (scenario === 'unavailable') board.source_state = 'unavailable';
    if (scenario === 'peer' || scenario === 'ambiguous')
      board.agents.push({
        ...agent,
        assignee: 'other',
        cards: [
          scenario === 'peer'
            ? { ...ready, sourceStale: true }
            : { ...review, heartbeat_state: 'live' },
        ],
      });
    if (scenario === 'stale' || scenario === 'unproven')
      agent.cards.push({ ...live, heartbeat_state: scenario });
    if (scenario === 'proof') agent.running_proven = false;
    const view = ruel(project(feed, scenario === 'expired' ? 131 : 100));
    expect(view.counts).toEqual({ active: 0, review: 0, blocked: 0, unknown: agent.cards.length });
    expect(view.summary).toMatch(/non confirmée/);
  },
);
test('duplicate keys and order ignore deep extensions and feed order', () => {
  let extra: unknown = null;
  for (let i = 0; i < 20000; i++) extra = { extra };
  const deep = { ...blocked, extra, block: { ...block, extra } };
  const feed = fixture(deep, { ...blocked, block: { ...block, reason: 'A' } }, deep, live);
  const view = ruel(project(feed, 100));
  expect(new Set(view.rows.map((r) => r.key)).size).toBe(4);
  feed.boards[0].agents[0].cards.reverse();
  expect(ruel(project(feed, 100))).toEqual(view);
  expect(JSON.stringify(view)).not.toContain('extra');
});
