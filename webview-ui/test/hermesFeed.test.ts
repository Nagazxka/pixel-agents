import { afterEach, describe, expect, it, vi } from 'vitest';

import * as feed from '../src/hermes/feed.js';

const valid = {
  generated_at: 1700000000,
  refresh_seconds: 10,
  boards: [
    {
      id: 'one',
      label: 'One',
      source_state: 'ok',
      message: null,
      agents: [
        {
          avatar_id: 1,
          assignee: 'seo',
          visual_status: 'blocked',
          running_proven: false,
          cards: [
            {
              id: 'task',
              title: 'Review',
              status: 'blocked',
              heartbeat_state: 'not-applicable',
              block: { kind: 'needs_input', reason: 'Choose' },
            },
          ],
        },
      ],
    },
  ],
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Hermes feed boundary', () => {
  it('reads the protected same-origin module feed and classifies denied sessions', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 403 }));
    vi.stubGlobal('fetch', fetch);
    await expect(
      feed.requestFeed(new AbortController().signal, 50, './feed'),
    ).rejects.toBeInstanceOf(feed.FeedAccessError);
    expect(fetch).toHaveBeenCalledWith(
      './feed',
      expect.objectContaining({ credentials: 'same-origin', redirect: 'error' }),
    );
  });
  it('accepts a complete snapshot', () => expect(feed.parseFeed(valid)).toEqual(valid));
  it('rejects malformed or empty board lists', () => {
    expect(() => feed.parseFeed({ ...valid, boards: {} })).toThrow();
    expect(() => feed.parseFeed({ ...valid, boards: [] })).toThrow();
  });
  it('rejects malformed nested fields before they reach React', () => {
    const bad = structuredClone(valid);
    Object.assign(bad.boards[0].agents[0].cards[0].block, { reason: {} });
    expect(() => feed.parseFeed(bad)).toThrow();
  });
  it('aborts a response stalled while reading its body', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init: RequestInit) =>
        Promise.resolve({
          ok: true,
          json: () =>
            new Promise((_resolve, reject) => {
              init.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
                once: true,
              });
            }),
        }),
      ),
    );
    const result = expect(feed.requestFeed(new AbortController().signal, 50)).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(50);
    await result;
  });
});
