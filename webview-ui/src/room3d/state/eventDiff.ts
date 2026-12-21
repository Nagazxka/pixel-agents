import { type HermesFeed, instanceId } from '../../hermes/model';
import { MAX_AGE_SECONDS, type Profile } from './agentProjection';

const MAX_EVENTS = 32;
const MAX_FIELD = 160;
const valid = (value: string) =>
  value.length > 0 && value.length <= MAX_FIELD && value === value.trim();
type Kind = 'card_started' | 'card_blocked' | 'card_completed' | 'card_reassigned';
type Identity = { instance: string; board: string; id: string | number };
type Observation = Identity & { owner: string; status: string; live: boolean };
export type CardEvent = Identity & { key: string; kind: Kind; from: string; to: string };

function index(feed: HermesFeed) {
  const cards = new Map<string, Observation>();
  const boards = new Set<string>();
  for (const board of feed.boards) {
    const instance = instanceId(board);
    if (board.source_state !== 'ok' || !valid(instance) || !valid(board.id)) return null;
    const boardKey = JSON.stringify([instance, board.id]);
    if (boards.has(boardKey)) return null;
    boards.add(boardKey);
    for (const agent of board.agents) {
      const owner = agent.assignee;
      if (!valid(owner)) return null;
      for (const card of agent.cards) {
        const { id, status } = card;
        if (typeof id === 'string' ? !valid(id) : !Number.isSafeInteger(id)) return null;
        const key = JSON.stringify([instance, board.id, id]);
        if (cards.has(key) || card.sourceStale || !valid(status)) return null;
        if (card.heartbeat_state === 'stale') return null;
        cards.set(key, {
          instance,
          board: board.id,
          id,
          owner,
          status,
          live: agent.running_proven && card.heartbeat_state === 'live',
        });
      }
    }
  }
  return cards;
}

function covers(before: Map<string, Observation>, after: Map<string, Observation>) {
  for (const key of before.keys()) if (!after.has(key)) return false;
  return true;
}

function comparable(previous: HermesFeed | null, feed: HermesFeed, now: number) {
  const cards = index(feed);
  if (!cards?.size) return false;
  const before = previous && index(previous);
  return (
    Math.abs(now - feed.generated_at) <= MAX_AGE_SECONDS &&
    (!previous || (before !== null && covers(before, cards)))
  );
}

export function diffEvents(
  previous: HermesFeed | null,
  current: HermesFeed,
  now: number,
): CardEvent[] {
  if (
    !previous ||
    current.generated_at <= previous.generated_at ||
    ![previous, current].every((f) => Math.abs(now - f.generated_at) <= MAX_AGE_SECONDS)
  )
    return [];
  const before = index(previous),
    after = index(current);
  if (!before || !after || before.size !== after.size || !covers(before, after)) return [];
  const events: CardEvent[] = [];
  for (const identity of [...after.keys()].sort()) {
    const a = before.get(identity),
      b = after.get(identity);
    if (!a || !b) continue;
    const { instance, board, id } = b;
    const emit = (kind: Kind, start: string, end: string) => {
      if (events.length < MAX_EVENTS)
        events.push({
          instance,
          board,
          id,
          kind,
          from: a.owner,
          to: b.owner,
          key: JSON.stringify([identity, kind, start, end, current.generated_at]),
        });
    };
    if (a.owner !== b.owner) emit('card_reassigned', a.owner, b.owner);
    if (a.status !== b.status) {
      if (b.status === 'running' && b.live) emit('card_started', a.status, b.status);
      if (b.status === 'blocked') emit('card_blocked', a.status, b.status);
      if (b.status === 'done' || b.status === 'completed')
        emit('card_completed', a.status, b.status);
    }
    if (events.length === MAX_EVENTS) break;
  }
  return events;
}

const HISTORY_LIMIT = 128,
  QUEUE_LIMIT = 4;
export const EFFECT_MS = 3600;
type Queue = { pending: CardEvent[]; seen: string[]; last?: CardEvent; replay?: boolean };
export const emptyQueue: Queue = { pending: [], seen: [] };

type EffectState = {
  input: HermesFeed | null;
  feed: HermesFeed | null;
  gap: boolean;
  enabled: boolean;
  queue: Queue;
};
export const initialEffects: EffectState = {
  input: null,
  feed: null,
  gap: false,
  enabled: true,
  queue: emptyQueue,
};

export function advance(
  state: EffectState,
  feed: HermesFeed | null,
  now: number,
  enabled: boolean,
): EffectState {
  // Remember rejected inputs separately so React settles without rolling back the baseline.
  const next = { ...state, input: feed, enabled };
  if (!feed || !comparable(state.feed, feed, now)) {
    return { ...next, gap: true, queue: { ...emptyQueue, seen: state.queue.seen } };
  }
  const valid = stillValid(state.queue, feed);
  if (state.feed && feed.generated_at <= state.feed.generated_at) {
    return { ...next, queue: enqueue(valid, [], enabled) };
  }
  // The first valid observation after an outage is a silent restart, not a catch-up.
  const events = state.gap ? [] : diffEvents(state.feed, feed, now);
  return { ...next, feed, gap: false, queue: enqueue(valid, events, enabled) };
}

export function canPlay(flags: { panel: boolean; disabled: boolean; reduced: boolean }) {
  return !flags.panel && !flags.disabled && !flags.reduced;
}
export function enqueue(q: Queue, events: CardEvent[], enabled: boolean): Queue {
  const seen = new Set(q.seen),
    pending = enabled ? q.pending.slice() : [];
  for (const event of events) {
    if (seen.has(event.key)) continue;
    seen.add(event.key);
    if (enabled && pending.length < QUEUE_LIMIT) pending.push(event);
  }
  return { ...q, pending, seen: [...seen].slice(-HISTORY_LIMIT), replay: enabled && q.replay };
}
export function stillValid(q: Queue, feed: HermesFeed): Queue {
  if (!q.pending.length && !q.last) return q;
  const cards = index(feed);
  function matches(e: CardEvent) {
    const card = cards?.get(JSON.stringify([e.instance, e.board, e.id]));
    if (!card || card.owner !== e.to) return false;
    switch (e.kind) {
      case 'card_started':
        return card.status === 'running' && card.live;
      case 'card_blocked':
        return card.status === 'blocked';
      case 'card_completed':
        return card.status === 'done' || card.status === 'completed';
      case 'card_reassigned':
        return true;
    }
  }
  const pending = q.pending.filter(matches);
  return {
    ...q,
    pending,
    last: q.last && matches(q.last) ? q.last : undefined,
    replay: q.replay && pending[0] === q.pending[0],
  };
}
export function finish(q: Queue): Queue {
  return { ...q, pending: q.pending.slice(1), last: q.pending[0] ?? q.last, replay: false };
}
export function stations(event: CardEvent, agents: Profile[]) {
  const seat = (name: string) =>
    agents.find((a) => a.instance === event.instance && a.name === name)?.seat;
  const from = seat(event.from),
    to = seat(event.to);
  return event.kind === 'card_reassigned' && from && to ? { from, to } : null;
}
