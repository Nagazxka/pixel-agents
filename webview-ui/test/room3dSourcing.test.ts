import { expect, test } from 'vitest';

import type { HermesCard, HermesFeed } from '../src/hermes/model';
import { project } from '../src/room3d/state/agentProjection';
import { sourcing } from '../src/room3d/state/sourcing';

const ready: HermesCard = {
  id: 1,
  title: 'Review · enrichissement terminé',
  status: 'ready',
  heartbeat_state: 'not-applicable',
  block: null,
};
const live: HermesCard = { ...ready, status: 'running', heartbeat_state: 'live', title: 'Fix CI' };
const block = { kind: 'needs_input', reason: 'Evan : <script>1</script>' };
const blocked = { ...ready, status: 'blocked', block };
function fixture(): HermesFeed {
  const cards = [ready, blocked, live, { ...ready, status: 'review' }];
  return {
    generated_at: 100,
    refresh_seconds: 10,
    boards: [
      {
        id: 'ops',
        label: 'NAF · running · review',
        instance_id: 'qa',
        source_state: 'ok',
        message: null,
        agents: [
          {
            avatar_id: 1,
            visual_status: 'blocked',
            running_proven: true,
            assignee: 'sourcing',
            cards,
          },
        ],
      },
    ],
  };
}
test('raw sourcing only, no business classification by board, title or block reason', () => {
  const feed = fixture();
  const agents = feed.boards[0].agents;
  for (const assignee of ['Sourcing', ' sourcing', 'sourcing ', 'Pingouin', 'seo', 'default'])
    agents.push({ ...agents[0], assignee });
  const before = structuredClone(feed);
  const data = project(feed, 100);
  const snapshot = structuredClone(data);
  const view = sourcing(data);
  expect(view.zone).toBe('sourcing');
  expect(view.note).toContain(
    'le feed ne sépare pas technique et sourcing ; aucune étape métier n’est inférée',
  );
  expect(view.counts).toEqual({ active: 1, review: 1, blocked: 1, unknown: 1 });
  expect(view.rows.map((r) => r.card.status)).toEqual(['running', 'review', 'blocked', 'ready']);
  expect(view.rows[2].card.block).toEqual(block);
  expect(feed).toEqual(before);
  expect(data).toEqual(snapshot);
});
test('empty, absent and unavailable are different', () => {
  const feed = fixture();
  feed.boards[0].agents[0].cards = [];
  expect(sourcing(project(feed, 100)).summary).toMatch(/Aucune carte Sourcing/);
  feed.boards[0].agents = [];
  expect(sourcing(project(feed, 100)).summary).toMatch(/Sourcing absent/);
  expect(sourcing(null).summary).toMatch(/indisponible/);
});
test.each(['expired', 'partial', 'unavailable', 'peer', 'stale', 'unproven', 'proof', 'ambiguous'])(
  'no confirmed rows anywhere on %s',
  (scenario) => {
    const feed = fixture();
    const board = feed.boards[0];
    const agent = board.agents[0];
    if (scenario === 'partial')
      feed.boards.push({ ...board, agents: [], source_state: 'unavailable' });
    if (scenario === 'unavailable') board.source_state = 'unavailable';
    if (scenario === 'proof') agent.running_proven = false;
    if (scenario === 'peer' || scenario === 'ambiguous')
      board.agents.push({
        ...agent,
        assignee: 'seo',
        cards: [
          scenario === 'peer'
            ? { ...ready, sourceStale: true }
            : { ...ready, heartbeat_state: 'live' },
        ],
      });
    if (scenario === 'stale' || scenario === 'unproven')
      agent.cards.push({ ...live, heartbeat_state: scenario });
    const view = sourcing(project(feed, scenario === 'expired' ? 131 : 100));
    expect(view.counts).toEqual({ active: 0, review: 0, blocked: 0, unknown: agent.cards.length });
    expect(view.summary).toMatch(/non confirmée/);
  },
);
test('duplicate occurrences are permutation stable, opaque extensions never escape', () => {
  let extra: unknown = null;
  for (let i = 0; i < 20000; i++) extra = { extra };
  const deep = { ...blocked, extra, block: { ...block, extra } };
  const feed = fixture();
  const cards = feed.boards[0].agents[0].cards;
  cards.push(deep, { ...blocked, block: { ...block, reason: 'A' } }, deep);
  const view = sourcing(project(feed, 100));
  expect(new Set(view.rows.map((r) => r.key)).size).toBe(cards.length);
  cards.reverse();
  expect(sourcing(project(feed, 100))).toEqual(view);
  expect(JSON.stringify(view)).not.toContain('extra');
});
