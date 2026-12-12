import type { HermesFeed } from './model.js';

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const isText = (x: unknown): x is string => typeof x === 'string';
const isNonEmpty = (x: unknown) => isText(x) && x.trim().length > 0;
const isId = (x: unknown) => (isText(x) ? x.length > 0 : Number.isSafeInteger(x));
const visualStates = ['blocked', 'review', 'running', 'running-stale'];
const heartbeatStates = ['live', 'stale', 'unproven', 'not-applicable'];

export const POLL_INTERVAL_MS = 10_000;

export function parseFeed(value: unknown): HermesFeed {
  const valid =
    isRecord(value) &&
    (value.team === undefined || typeof value.team === 'boolean') &&
    typeof value.generated_at === 'number' &&
    Number.isFinite(value.generated_at) &&
    typeof value.refresh_seconds === 'number' &&
    Number.isFinite(value.refresh_seconds) &&
    value.refresh_seconds > 0 &&
    Array.isArray(value.boards) &&
    value.boards.length > 0 &&
    value.boards.every(
      (board: unknown) =>
        isRecord(board) &&
        isText(board.id) &&
        isText(board.label) &&
        ((board.instance_id === undefined && board.instance_label === undefined) ||
          (isNonEmpty(board.instance_id) && isNonEmpty(board.instance_label))) &&
        (board.source_state === 'ok' || board.source_state === 'unavailable') &&
        (board.message === null || isText(board.message)) &&
        Array.isArray(board.agents) &&
        board.agents.every(
          (agent: unknown) =>
            isRecord(agent) &&
            typeof agent.avatar_id === 'number' &&
            Number.isSafeInteger(agent.avatar_id) &&
            agent.avatar_id >= 0 &&
            isText(agent.assignee) &&
            isText(agent.visual_status) &&
            visualStates.includes(agent.visual_status) &&
            typeof agent.running_proven === 'boolean' &&
            Array.isArray(agent.cards) &&
            agent.cards.every(
              (card: unknown) =>
                isRecord(card) &&
                isId(card.id) &&
                isText(card.title) &&
                isText(card.status) &&
                isText(card.heartbeat_state) &&
                heartbeatStates.includes(card.heartbeat_state) &&
                (card.block === null ||
                  (isRecord(card.block) && isText(card.block.kind) && isText(card.block.reason))),
            ),
        ),
    );
  if (!valid) throw new Error('Invalid Hermes feed');
  return value as unknown as HermesFeed;
}

export class FeedAccessError extends Error {}

export async function requestFeed(
  lifetime: AbortSignal,
  timeoutMs = 5_000,
  endpoint = '/api/hermes',
): Promise<HermesFeed> {
  const controller = new AbortController();
  const cancel = () => controller.abort(lifetime.reason);
  if (lifetime.aborted) cancel();
  else lifetime.addEventListener('abort', cancel, { once: true });
  const timeout = setTimeout(() => controller.abort(new Error('Hermes feed timed out')), timeoutMs);
  try {
    const response = await fetch(endpoint, {
      cache: 'no-store',
      signal: controller.signal,
      credentials: 'same-origin',
      redirect: 'error',
    });
    if (response.status === 401 || response.status === 403)
      throw new FeedAccessError('Hermes feed access denied');
    if (!response.ok) throw new Error(`HTTP ${response.status.toString()}`);
    return parseFeed(await response.json());
  } finally {
    clearTimeout(timeout);
    lifetime.removeEventListener('abort', cancel);
  }
}
