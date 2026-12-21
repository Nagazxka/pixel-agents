import { useEffect, useState } from 'react';

import type { HermesFeed } from '../../hermes/model';
import { advance, canPlay, EFFECT_MS, finish, initialEffects } from './eventDiff';

export function useEffects(feed: HermesFeed | null, now: number, panel: boolean) {
  const [media] = useState(() => matchMedia('(prefers-reduced-motion: reduce)'));
  const [reduced, setReduced] = useState(media.matches);
  const [disabled, setDisabled] = useState(false);
  useEffect(() => {
    const change = () => setReduced(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, [media]);
  const enabled = canPlay({ panel, reduced, disabled });
  const [state, setState] = useState(() => advance(initialEffects, feed, now, enabled));
  const { queue } = state;
  // Derive before painting: never show an old flight on a changed or denied source.
  if (feed !== state.input || enabled !== state.enabled) {
    setState(advance(state, feed, now, enabled));
  }
  const current = queue.pending[0];
  useEffect(() => {
    if (!current) return;
    const timer = setTimeout(
      () =>
        setState((s) => (s.queue.pending[0] === current ? { ...s, queue: finish(s.queue) } : s)),
      EFFECT_MS,
    );
    return () => clearTimeout(timer);
  }, [current]);
  function replay() {
    if (enabled && !current && queue.last)
      setState({ ...state, queue: { ...queue, pending: [queue.last], replay: true } });
  }
  return {
    current,
    reduced,
    disabled,
    toggle: () => setDisabled(!disabled),
    replaying: queue.replay,
    replay: enabled && !current && queue.last ? replay : null,
  };
}
