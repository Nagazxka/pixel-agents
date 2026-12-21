import { FeedAccessError, POLL_INTERVAL_MS, requestFeed } from '../../hermes/feed';
import { type HermesFeed, retainUnavailableBoards } from '../../hermes/model';

export type Snapshot = { feed: HermesFeed | null; status: 'loading' | 'network' | 'denied' | 'ok' };
export const isQA = (host: string, search: string) =>
  host === '127.0.0.1' && new URLSearchParams(search).has('qa');

export function pollRoom(update: (snapshot: Snapshot) => void) {
  const lifetime = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  let feed: HermesFeed | null = null;
  async function refresh() {
    try {
      const next = await requestFeed(lifetime.signal, undefined, './feed');
      if (lifetime.signal.aborted) return;
      feed = { ...next, boards: retainUnavailableBoards(next.boards, feed?.boards ?? []) };
      update({ status: 'ok', feed });
    } catch (error) {
      if (lifetime.signal.aborted) return;
      const denied = error instanceof FeedAccessError;
      if (denied) feed = null;
      update({ status: denied ? 'denied' : 'network', feed });
    }
    if (!lifetime.signal.aborted) timer = setTimeout(refresh, POLL_INTERVAL_MS);
  }
  void refresh();
  return () => {
    lifetime.abort();
    clearTimeout(timer);
  };
}
