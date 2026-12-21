import type { HermesAgent, HermesCard, HermesFeed } from '../../hermes/model';

export function qaFeed(generated_at: number): HermesFeed {
  const names = ['Nova', 'Lune', 'Atlas', 'Sora', 'Echo', 'Nox', 'Vega'];
  const work = ['blocked', 'review', 'live', 'stale', 'unproven', 'idle', 'idle'];
  const titles = [
    'Choisir la palette',
    'Relire le storyboard',
    'Composer le générique',
    'Exporter les plans',
    'Assembler les sons',
  ];
  const agents = names.map((assignee, avatar_id): HermesAgent => {
    const state = work[avatar_id];
    const running = state === 'live' || state === 'blocked';
    const cards: HermesCard[] =
      state === 'idle'
        ? []
        : [
            {
              id: avatar_id,
              title: titles[avatar_id],
              status: state === 'blocked' || state === 'review' ? state : 'running',
              heartbeat_state:
                state === 'live' || state === 'stale' || state === 'unproven'
                  ? state
                  : 'not-applicable',
              block:
                state === 'blocked'
                  ? { kind: 'needs_input', reason: 'En attente du nuancier' }
                  : null,
            },
          ];
    if (state === 'blocked')
      cards.push({
        id: 9,
        status: 'running',
        heartbeat_state: 'live',
        title: 'Tester le filtre : <img src=x onerror=alert(1)>',
        block: null,
      });
    return {
      avatar_id,
      assignee,
      running_proven: running,
      visual_status:
        state === 'blocked' || state === 'review' ? state : running ? 'running' : 'running-stale',
      cards,
    };
  });
  return {
    generated_at,
    refresh_seconds: 10,
    boards: [{ id: 'qa', label: 'Atelier solaire', source_state: 'ok', message: null, agents }],
  };
}
