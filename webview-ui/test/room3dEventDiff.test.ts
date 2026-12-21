import { expect, test } from 'vitest';

import { parseFeed } from '../src/hermes/feed';
import { project } from '../src/room3d/state/agentProjection';
import {
  advance,
  canPlay,
  diffEvents,
  emptyQueue,
  enqueue,
  finish,
  initialEffects,
  stations,
  stillValid,
} from '../src/room3d/state/eventDiff';
import { qaFeed, qaTransferFeed } from '../src/room3d/state/qa';
import { CONTACT, LAND, lift } from '../src/room3d/world/volley';

test('receiver winds up, strikes at contact and drops before impact', () => {
  expect(lift(0)).toBe(0);
  expect(lift(CONTACT - 0.1)).toBeGreaterThan(0);
  expect(lift(CONTACT)).toBeCloseTo(1);
  expect(lift(LAND)).toBe(0);
});

test('bounded sequential playback consumes duplicates even when cancelled', () => {
  const events = diffEvents(first, moved, 101);
  const q = enqueue(emptyQueue, events, true);
  expect(q.pending).toEqual(events);
  expect(finish(q).pending).toEqual(events.slice(1));
  expect(enqueue(finish(finish(q)), events, true).pending).toEqual([]);
  let full = emptyQueue;
  for (let i = 0; i < 200; i++) full = enqueue(full, [{ ...events[0], key: String(i) }], true);
  expect(full.seen.length).toBe(128);
  expect(full.pending.length).toBe(4);
});
test.each(['panel', 'reduced', 'disabled'] as const)(
  'cancel on %s and never resume stale work',
  (mode) => {
    const events = diffEvents(first, moved, 101);
    const q = enqueue(emptyQueue, events, true);
    const stopped = enqueue(q, events, canPlay({ ...allowed, [mode]: true }));
    expect(stopped.pending).toEqual([]);
    expect(enqueue(stopped, events, true).pending).toEqual([]);
  },
);

const allowed = { panel: false, reduced: false, disabled: false };
test('QA changes once and requires both stations', () => {
  expect(diffEvents(qaFeed(100), qaFeed(101, true), 101)).toEqual([]);
  const a = qaTransferFeed(100, false),
    b = qaTransferFeed(101, true);
  const events = diffEvents(a, b, 101);
  expect(events.map((e) => e.kind)).toEqual(['card_reassigned']);
  expect(diffEvents(b, qaTransferFeed(102, true), 102)).toEqual([]);
  const agents = project(qaFeed(101, true), 101).agents;
  expect(stations(events[0], agents)).toBeTruthy();
  expect(stations({ ...events[0], to: 'Vega' }, agents)).toBeNull();
});
test('a replaced feed cancels active, pending and replay', () => {
  const q = enqueue(emptyQueue, diffEvents(first, moved, 101), true);
  expect(stillValid(q, moved).pending).toEqual(q.pending);
  expect(stillValid(q, first).pending).toEqual([]);
  expect(stillValid(finish(q), first).last).toBeUndefined();
});

function sample(status = 'ready', owner = 0, time = 101) {
  const feed = qaFeed(time);
  const agents = feed.boards[0].agents;
  for (const agent of agents) agent.cards = [];
  agents[owner].running_proven = true;
  agents[owner].cards.push({
    id: 'a',
    status,
    heartbeat_state: status === 'running' ? 'live' : 'not-applicable',
    title: '<img src=x>',
    block: null,
  });
  return feed;
}
const first = sample('ready', 0, 100);
const moved = sample('running', 1);
test('older or equal snapshots cannot manufacture a handoff on the next poll', () => {
  for (const time of [100, 101]) {
    const b = advance(initialEffects, moved, 101, true);
    const rejected = advance(b, sample('running', 0, time), 101, true);
    expect(advance(rejected, sample('running', 1, 102), 102, true).queue.pending).toEqual([]);
    expect(advance(rejected, sample('running', 0, 102), 102, true).queue.pending).toHaveLength(1);
  }
});
test('a source gap cancels work and cannot admit a late poll or replay on recovery', () => {
  const active = advance(advance(initialEffects, first, 100, true), moved, 101, true);
  const offline = sample('ready', 0, 102);
  offline.boards[0].source_state = 'unavailable';
  const stale = sample('running', 0, 102);
  stale.boards[0].agents[0].cards[0].heartbeat_state = 'stale';
  for (const bad of [null, offline, stale, sample('ready', 0, NaN), sample('ready', 0, 200)]) {
    const gap = advance(active, bad, 102, true);
    expect(gap.feed).toBe(moved);
    expect(gap.queue.pending).toEqual([]);
    expect(gap.queue.last).toBeUndefined();
    const late = advance(gap, first, 102, true);
    expect(advance(late, sample('running', 1, 103), 103, true).queue.pending).toEqual([]);
    expect(advance(late, sample('ready', 0, 103), 103, true).queue.pending).toEqual([]);
  }
});
test.each([
  'offline',
  'empty offline',
  'duplicate',
  'invalid id',
  'stale source',
  'stale heartbeat',
  'missing card',
])(
  'rejects the entire multi-board snapshot on %s, keeps the baseline and recovers silently',
  (mode) => {
    function snapshot(time: number, owner: number) {
      const feed = sample('ready', owner, time);
      feed.boards[0].id = 'b';
      feed.boards.unshift({ ...sample('running', 0, time).boards[0], id: 'a' });
      return feed;
    }
    const baseline = snapshot(100, 0);
    const partial = snapshot(101, 1);
    const a = partial.boards[0];
    const card = a.agents[0].cards[0];
    if (mode === 'offline' || mode === 'empty offline') a.source_state = 'unavailable';
    if (mode === 'empty offline') a.agents = [];
    if (mode === 'duplicate') a.agents[1].cards.push(card);
    if (mode === 'invalid id') card.id = ' ';
    if (mode === 'stale source') card.sourceStale = true;
    if (mode === 'stale heartbeat') card.heartbeat_state = 'stale';
    if (mode === 'missing card') a.agents[0].cards = [];

    const gap = advance(advance(initialEffects, baseline, 100, true), partial, 101, true);
    expect(gap.queue.pending).toEqual([]);
    expect(gap.feed).toBe(baseline);
    expect(diffEvents(baseline, partial, 101)).toEqual([]);
    expect(diffEvents(partial, snapshot(102, 0), 102)).toEqual([]);
    const recovered = advance(gap, snapshot(102, 1), 102, true);
    expect(recovered.queue.pending).toEqual([]);
    expect(advance(recovered, snapshot(103, 0), 103, true).queue.pending).toMatchObject([
      { kind: 'card_reassigned', board: 'b' },
    ]);
  },
);
test.each(['instance', 'board', 'assignee', 'status'])(
  'rejects peripheral whitespace in network %s without replay on recovery',
  (field) => {
    const baseline = sample('running', 0, 100);
    const raw = sample('running');
    const board = raw.boards[0];
    if (field === 'instance') {
      board.instance_id = ' local';
      board.instance_label = 'Local';
    }
    if (field === 'board') board.id = ' qa';
    if (field === 'assignee') board.agents[0].assignee = 'Nova ';
    if (field === 'status') board.agents[0].cards[0].status = 'running ';
    const padded = parseFeed(raw);
    const clean = sample('running', 0, 102);
    expect(diffEvents(baseline, padded, 101)).toEqual([]);
    expect(diffEvents(padded, clean, 102)).toEqual([]);
    expect(advance(initialEffects, padded, 101, true).feed).toBeNull();
    const gap = advance(advance(initialEffects, baseline, 100, true), padded, 101, true);
    expect(gap.feed).toBe(baseline);
    expect(gap.gap).toBe(true);
    expect(gap.queue.pending).toEqual([]);
    expect(advance(gap, clean, 102, true).queue.pending).toEqual([]);
  },
);
test.each(['card_reassigned', 'card_started'] as const)(
  '%s repeats after reversal but not on duplicate delivery, polling or remount',
  (kind) => {
    const target = (time: number) =>
      kind === 'card_started' ? sample('running', 0, time) : sample('ready', 1, time);
    const start = advance(initialEffects, first, 100, true);
    const once = advance(start, target(101), 101, true);
    const event = once.queue.pending[0];
    expect(event.kind).toBe(kind);
    const consumed = finish(once.queue);
    expect(enqueue(consumed, diffEvents(first, target(101), 101), true).pending).toEqual([]);
    const inverse = advance({ ...once, queue: consumed }, sample('ready', 0, 102), 102, true);
    expect(inverse.queue.pending).toHaveLength(kind === 'card_started' ? 0 : 1);
    const again = advance(inverse, target(103), 103, true);
    expect(again.queue.pending.map((e) => e.kind)).toEqual([kind]);
    expect(again.queue.pending[0].key).not.toBe(event.key);
    const poll = target(104);
    poll.boards[0].agents.find((a) => a.cards.length)!.cards[0].title = 'cosmetic';
    const finished = { ...again, queue: finish(again.queue) };
    expect(advance(finished, poll, 104, true).queue.pending).toEqual([]);
    expect(advance(initialEffects, poll, 104, true).queue.pending).toEqual([]);
  },
);
test('requires a pair of fresh observations; names the exact transition', () => {
  expect(diffEvents(null, moved, 101)).toEqual([]);
  expect(diffEvents(first, moved, 101).map((e) => e.kind)).toEqual([
    'card_reassigned',
    'card_started',
  ]);
  for (const [status, kind] of [
    ['blocked', 'card_blocked'],
    ['done', 'card_completed'],
  ]) {
    expect(diffEvents(sample('running', 0, 100), sample(status), 101).map((e) => e.kind)).toEqual([
      kind,
    ]);
  }
});
test('silence on ambiguity, age, outage, invalid identity or missing heartbeat proof', () => {
  expect(diffEvents(first, moved, 140)).toEqual([]);
  expect(diffEvents(moved, first, 101)).toEqual([]);
  for (const mode of [
    'missing',
    'duplicate',
    'empty',
    'stale',
    'offline',
    'anonymous',
    'unknown',
  ]) {
    const next = structuredClone(moved);
    const board = next.boards[0];
    const agent = board.agents[1];
    const card = agent.cards[0];
    if (mode === 'missing') agent.cards = [];
    if (mode === 'duplicate') board.agents[0].cards.push(card);
    if (mode === 'empty') card.id = ' ';
    if (mode === 'stale') card.heartbeat_state = 'stale';
    if (mode === 'offline') board.source_state = 'unavailable';
    if (mode === 'anonymous') agent.assignee = '';
    if (mode === 'unknown') board.instance_id = '';
    expect(diffEvents(first, next, 101), mode).toEqual([]);
  }
  const weak = sample('running');
  weak.boards[0].agents[0].running_proven = false;
  expect(diffEvents(first, weak, 101)).toEqual([]);
});
test('instance, board and typed id disambiguate equal hostile titles regardless of order', () => {
  function multi(feed: typeof first) {
    const boards = ['z', 'a', 'a'].map((id, i) => {
      const b = structuredClone(feed.boards[0]);
      b.id = id;
      b.instance_id = i === 2 ? 'two' : 'one';
      const cards = b.agents.find((a) => a.cards.length)!.cards;
      cards.push({ ...cards[0], id: 0 });
      return b;
    });
    return { ...feed, boards };
  }
  const before = multi(first),
    after = multi(sample('ready', 1));
  const events = diffEvents(before, after, 101);
  expect(new Set(events.map((e) => e.key)).size).toBe(6);
  expect(JSON.stringify(events)).not.toContain('<img');
  after.boards.reverse();
  expect(diffEvents(before, after, 101)).toEqual(events);
  after.boards.forEach((b) => b.agents[1].cards.forEach((c) => (c.title = 'cosmetic')));
  expect(diffEvents(before, after, 101)).toEqual(events);
});
