import type { ComponentType } from 'react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';

import type { Profile, RoomData } from '../src/room3d/state/agentProjection';

test('board, profile and hostile blocker are text in both panels', async () => {
  // Vitest transforms JSX; the Node test tsconfig only compiles .ts.
  const { AgentHologram, KanbanOverlay } = await vi.importActual<{
    AgentHologram: ComponentType<{ agent: Profile }>;
    KanbanOverlay: ComponentType<{ data: RoomData }>;
  }>('../src/room3d/ui/RoomPanels.tsx');
  const feed = structuredClone(sample);
  const board = feed.boards[0];
  const agent = board.agents[0];
  const text = '<script>alert(1)</script>';
  board.label = agent.assignee = agent.cards[0].title = text;
  agent.cards[0].block = { kind: 'test', reason: text };
  const data = project(feed, 100);
  for (const element of [
    createElement(AgentHologram, { agent: data.agents[0] }),
    createElement(KanbanOverlay, { data }),
  ]) {
    const html = renderToStaticMarkup(element);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  }
});
test('an unavailable source cannot make a cached profile look idle', () => {
  const feed = structuredClone(sample);
  feed.boards[0].agents[0].cards = [];
  feed.boards[0].source_state = 'unavailable';
  expect(project(feed, 100).agents[0].state).toBe('stale');
});
import { vi } from 'vitest';

import type { HermesFeed } from '../src/hermes/model';
import { inputGate, move } from '../src/room3d/player/motion';
import { project } from '../src/room3d/state/agentProjection';
import { isQA, pollRoom, type Snapshot } from '../src/room3d/state/roomFeed';

test('both panels flush held keys and lock drag until close', () => {
  const gate = inputGate();
  for (const panel of ['agent', 'kanban']) {
    gate.press('KeyW');
    expect(gate.keys.size).toBe(1);
    gate.panel(panel);
    gate.press('KeyA');
    expect(gate.keys.size).toBe(0);
    expect(gate.canDrag()).toBe(false);
    gate.panel(null);
    expect(gate.canDrag()).toBe(true);
  }
  expect(move({ x: 2, z: -2.2 }, new Set(['KeyW']), 0, 0.05).z).toBe(-2.2);
});
test('QA requires explicit loopback; network failure expires cache and refusal clears it', async () => {
  expect(isQA('localhost.example', '?qa')).toBe(false);
  expect(isQA('127.0.0.1', '')).toBe(false);
  expect(isQA('127.0.0.1', '?qa')).toBe(true);
  vi.useFakeTimers();
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json(sample))
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  vi.stubGlobal('fetch', fetcher);
  const results: Snapshot[] = [];
  try {
    const stop = pollRoom((s) => results.push(s));
    await vi.advanceTimersByTimeAsync(1);
    expect(results[0].feed).toEqual(sample);
    await vi.advanceTimersByTimeAsync(10000);
    expect(results[1]).toEqual({ feed: sample, status: 'network' });
    await vi.advanceTimersByTimeAsync(10000);
    expect(results[2]).toEqual({ feed: null, status: 'denied' });
    stop();
    await vi.advanceTimersByTimeAsync(20000);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
const sample: HermesFeed = {
  generated_at: 100,
  refresh_seconds: 10,
  boards: [
    {
      id: 'a',
      label: 'Studio',
      source_state: 'ok',
      message: null,
      agents: [
        {
          avatar_id: 1,
          assignee: 'A',
          running_proven: true,
          visual_status: 'running',
          cards: [
            { id: 1, title: 'Film', status: 'running', heartbeat_state: 'live', block: null },
          ],
        },
      ],
    },
  ],
};

test('only proven live work activates a station; blockers stay first across boards', () => {
  const feed = structuredClone(sample);
  const agent = feed.boards[0].agents[0];
  const state = () => project(feed, 100).agents[0];
  expect(state().state).toBe('active');
  agent.running_proven = false;
  expect(state().state).toBe('unconfirmed');
  agent.running_proven = true;
  agent.cards[0].heartbeat_state = 'stale';
  expect(state().state).toBe('stale');
  agent.cards[0].heartbeat_state = 'live';
  const other = structuredClone(feed.boards[0]);
  other.id = 'b';
  other.label = 'Studio B';
  feed.boards.push(other);
  const card = other.agents[0].cards[0];
  card.status = 'review';
  expect(state().state).toBe('review');
  card.status = 'blocked';
  card.block = { kind: 'needs_input', reason: 'Palette' };
  expect(state().state).toBe('blocked');
  expect(state().groups.map((g) => g.state)).toEqual(['blocked', 'active']);
  expect(state().groups[0].cards[0].boardLabel).toBe('Studio B');
  expect(project(feed, 200).agents[0].state).toBe('stale');
  other.source_state = 'unavailable';
  expect(state().groups.map((g) => g.state)).toEqual(['active', 'stale']);
});
test('empty profiles are idle, overflow remains available and instances stay separate', () => {
  const feed = structuredClone(sample);
  const b = feed.boards[0];
  b.agents = Array.from({ length: 8 }, (_, i) => ({
    ...b.agents[0],
    assignee: String(i),
    cards: [],
  }));
  feed.boards.push({ ...b, instance_id: 'other', instance_label: 'Other' });
  const { agents } = project(feed, 100);
  expect(agents).toHaveLength(16);
  expect(agents[0].state).toBe('idle');
  expect(agents[8].seat).toBeNull();
  expect(agents.filter((a) => a.seat !== null)).toHaveLength(6);
});
