import { type ComponentType, createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';

import { parseFeed } from '../src/hermes/feed';
import type { HermesCard, HermesFeed } from '../src/hermes/model';
import { project } from '../src/room3d/state/agentProjection';
import { salomon } from '../src/room3d/state/salomon';

test('distinguishes missing data, an empty workload and a missing profile', () => {
  expect(salomon(null).summary).toMatch(/indisponible · décisions non confirmées/);
  const feed = fixture();
  expect(salomon(project(feed, 100)).summary).toMatch(/Aucune décision/);
  feed.boards[0].agents = [];
  expect(salomon(project(feed, 100)).summary).toMatch(/Salomon non confirmé/);
  const peer = fixture({ ...gate, sourceStale: true }).boards[0].agents[0];
  feed.boards[0].agents.push({ ...peer, assignee: 'seo' });
  expect(salomon(project(feed, 100)).summary).toBe(
    'Salomon non confirmé · flux partiel · décisions non confirmées',
  );
});

test.each([
  ['expired', 'périmé', 1],
  ['offline', 'périmé', 1],
  ['unavailable', 'indisponible', 1],
  ['partial', 'partiel', 2],
  ['stale card', 'partiel', 2],
  ['stale peer', 'partiel', 1],
] as const)(
  '%s: keep the question visible without confirming any decision',
  (scenario, state, rowCount) => {
    const feed = fixture(gate);
    const board = feed.boards[0];
    const agent = board.agents[0];
    if (scenario === 'unavailable') board.source_state = 'unavailable';
    if (scenario === 'partial')
      feed.boards.push({ ...board, id: 'two', source_state: 'unavailable' });
    if (scenario === 'stale card') agent.cards.push({ ...gate, id: 'b', sourceStale: true });
    if (scenario === 'stale peer')
      board.agents.push({
        ...agent,
        assignee: 'seo',
        cards: [{ ...gate, heartbeat_state: 'stale' }],
      });
    const view = salomon(project(feed, scenario === 'expired' ? 131 : 100, scenario === 'offline'));
    expect(view.count).toBe(0);
    expect(view.rows).toHaveLength(rowCount);
    expect(view.rows.every((row) => row.kind === 'stale')).toBe(true);
    expect(view.rows[0].card).toEqual(gate);
    expect(view.summary).toBe(`Flux ${state} · décisions non confirmées`);
  },
);
test.each([
  'evan:x',
  'EVAN : x',
  'evan : x',
  'Evan:x',
  'Evan: x',
  'Evan :x',
  'Evan  : x',
  'Evan :  x',
  'Evan\t: x',
  'Evan :\nx',
  'Evan : \u00a0x',
  ' Evan : x',
  'Evan : ',
])('rejects noncanonical or empty decision marker %j', (reason) => {
  const feed = fixture({ ...gate, block: { kind: 'needs_input', reason } });
  expect(salomon(project(feed, 100))).toMatchObject({ count: 0, rows: [{ kind: 'unknown' }] });
});

test.each(['technical', 'active'])('a second unavailable board invalidates %s', (kind) => {
  const card: HermesCard =
    kind === 'technical'
      ? { ...gate, block: { kind: 'capability', reason: 'Réseau indisponible' } }
      : { ...gate, status: 'running', block: null, heartbeat_state: 'live' };
  const feed = fixture(card);
  expect(salomon(project(feed, 100)).rows[0].kind).toBe(kind);
  feed.boards.push({ ...feed.boards[0], id: 'two', source_state: 'unavailable', agents: [] });
  expect(salomon(project(feed, 100))).toMatchObject({
    count: 0,
    rows: [{ card, kind: 'stale' }],
    summary: 'Flux partiel · décisions non confirmées',
  });
});

test('an unproven worker is unknown on a complete feed and stale on a degraded feed', () => {
  const feed = fixture({
    ...gate,
    id: 'b',
    status: 'running',
    block: null,
    heartbeat_state: 'live',
  });
  const agent = feed.boards[0].agents[0];
  agent.running_proven = false;
  expect(salomon(project(feed, 100)).rows.map((r) => r.kind)).toEqual(['unknown']);
  agent.cards.push({ ...gate, sourceStale: true });
  expect(salomon(project(feed, 100)).rows.map((r) => r.kind)).toEqual(['stale', 'stale']);
});

test('duplicate identities keep every question in a stable order with unique keys', () => {
  const other = { ...gate, block: { kind: 'needs_input', reason: 'Evan : valider C ?' } };
  const view = salomon(project(fixture(gate, other), 100));
  expect(view.rows.map((row) => row.card)).toEqual([gate, other]);
  expect(salomon(project(fixture(other, gate), 100))).toEqual(view);
  expect(new Set(view.rows.map((row) => row.key)).size).toBe(2);
});

test('duplicate views ignore extension fields and their insertion order', () => {
  const expected = salomon(project(fixture(gate, gate), 100));
  expect(new Set(expected.rows.map((row) => row.key)).size).toBe(2);
  const first = { a: 1, z: 2 };
  const second = { z: 2, a: 1 };
  const copy = (extra: typeof first) => ({ ...gate, extra, block: { ...gate.block!, extra } });
  const a = copy(first);
  const b = copy(second);
  for (const cards of [
    [a, b],
    [b, a],
  ]) {
    const feed = fixture(...cards);
    const before = structuredClone(feed);
    expect(salomon(project(parseFeed(feed), 100))).toStrictEqual(expected);
    expect(feed).toStrictEqual(before);
  }
});

test('deep JSON extensions accepted by the feed cannot overflow duplicate sorting', () => {
  const depth = 20_000;
  const extra: unknown = JSON.parse('['.repeat(depth) + '0' + ']'.repeat(depth));
  const card = { ...gate, extra, block: { ...gate.block!, extra } };
  const feed = parseFeed(fixture(Object.assign(card, { boardId: extra }), gate));
  const view = salomon(project(feed, 100));
  expect(view).toStrictEqual(salomon(project(fixture(gate, gate), 100)));
});

test('identical copies and different ranks cannot collide on the same identity', () => {
  const technical = { ...gate, block: { kind: 'capability', reason: 'Réseau' } };
  const view = salomon(project(fixture(gate, technical, { ...gate }), 100));
  expect(view.rows.map((row) => row.kind)).toEqual(['evan', 'evan', 'technical']);
  expect(new Set(view.rows.map((row) => row.key)).size).toBe(3);
});

test('the arbitration panel escapes all feed text', async () => {
  const { Arbitrations } = await vi.importActual<{
    Arbitrations: ComponentType<{ view: ReturnType<typeof salomon> }>;
  }>('../src/room3d/ui/RoomPanels.tsx');
  expect(Arbitrations).toBeDefined();
  const feed = fixture({
    ...gate,
    block: { kind: 'needs_input', reason: 'Evan : <script>1</script>' },
  });
  feed.boards[0].label = '<svg>';
  const html = renderToStaticMarkup(
    createElement(Arbitrations, { view: salomon(project(feed, 100)) }),
  );
  for (const tag of ['img', 'script', 'svg']) {
    expect(html).toContain('&lt;' + tag);
    expect(html).not.toContain('<' + tag);
  }
});

const gate: HermesCard = {
  id: 'a',
  title: '<img src=x onerror=alert(1)>',
  status: 'blocked',
  heartbeat_state: 'not-applicable',
  block: { kind: 'needs_input', reason: 'Evan : choisir A ou B ?' },
};
function fixture(...cards: HermesCard[]): HermesFeed {
  return {
    generated_at: 100,
    refresh_seconds: 10,
    boards: [
      {
        id: 'one',
        label: 'QA',
        message: null,
        source_state: 'ok',
        agents: [
          {
            avatar_id: 1,
            assignee: 'default',
            visual_status: 'blocked',
            running_proven: true,
            cards,
          },
        ],
      },
    ],
  };
}

test('only the Salomon profile and explicitly addressed input count; stable order, inert text, immutable feed', () => {
  const feed = fixture(
    { ...gate, id: 'z', status: 'review', block: null },
    {
      ...gate,
      id: 'd',
      title: 'GATE EVAN',
      block: { kind: 'needs_input', reason: 'Attente interne' },
    },
    { ...gate, id: 'c', status: 'running', heartbeat_state: 'live', block: null },
    { ...gate, id: 'b', block: { kind: 'capability', reason: 'Evan : réseau indisponible' } },
    gate,
  );
  for (const assignee of ['default ', 'seo', 'Salomon QA'])
    feed.boards[0].agents.push({ ...feed.boards[0].agents[0], assignee, cards: [gate] });
  const copy = structuredClone(feed);
  const view = salomon(project(feed, 100));
  expect(view.count).toBe(1);
  expect(view.rows.map((r) => [r.card.id, r.kind])).toEqual([
    ['a', 'evan'],
    ['b', 'technical'],
    ['c', 'active'],
    ['d', 'unknown'],
    ['z', 'unknown'],
  ]);
  expect(view.rows[0].card.title).toBe(gate.title);
  expect(feed).toEqual(copy);
  feed.boards[0].agents[0].cards.reverse();
  expect(salomon(project(feed, 100))).toEqual(view);
});
