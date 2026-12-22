import { type HermesCard, instanceId } from '../../hermes/model';
import type { RoomData } from './agentProjection';

export const channels = ['active', 'review', 'blocked', 'unknown'] as const;
type Channel = (typeof channels)[number];
export const channelLabels = {
  active: 'Actif prouvé',
  review: 'En revue',
  blocked: 'Bloqué',
  unknown: 'Non confirmé',
};

function classify(card: HermesCard, proven: boolean): Channel {
  if (card.status === 'running' && card.heartbeat_state === 'live' && proven === true)
    return 'active';
  if (card.status === 'review' || card.status === 'blocked') return card.status;
  return 'unknown';
}

export function pingouin(data: RoomData | null) {
  return workshopView(data, 'sourcing');
}

export function ambiguousSnapshot(data: RoomData | null) {
  return data?.boards.some((board) =>
    board.agents.some((agent) =>
      agent.cards.some((card) =>
        card.status === 'running'
          ? card.heartbeat_state !== 'live' || agent.running_proven !== true
          : card.heartbeat_state !== 'not-applicable' || !card.status.trim(),
      ),
    ),
  );
}

const workshops = {
  sourcing: { zone: 'pingouin', name: 'Pingouin' },
  toufiq: { zone: 'toufiq', name: 'Toufiq' },
  seo: { zone: 'ruel', name: 'Ruel' },
} as const;

export function workshopView(
  data: RoomData | null,
  assignee: keyof typeof workshops,
  ambiguous = false,
  destination:
    (typeof workshops)[keyof typeof workshops] | { zone: 'sourcing'; name: 'Sourcing' } = workshops[
    assignee
  ],
) {
  const { zone, name } = destination;
  const boards = data?.boards ?? [];
  // Check every source, including other assignees, before claiming any activity.
  const complete =
    !ambiguous &&
    !data?.expired &&
    boards.length > 0 &&
    boards.every(
      (b) =>
        b.source_state === 'ok' &&
        b.agents.every((a) =>
          a.cards.every((c) => !c.sourceStale && c.heartbeat_state !== 'stale'),
        ),
    );
  const sources = boards.flatMap((board) =>
    board.agents.filter((a) => a.assignee === assignee).map((agent) => ({ board, agent })),
  );
  const counts = { active: 0, review: 0, blocked: 0, unknown: 0 };
  const entries = sources.flatMap(({ board, agent }) =>
    agent.cards.map(({ id, title, status, heartbeat_state, block }) => {
      // Fixed scalar projection: extension objects must never enter sorting or the DOM.
      const card = {
        id,
        title,
        status,
        heartbeat_state,
        block: block && { kind: block.kind, reason: block.reason },
      };
      const kind: Channel = complete ? classify(card, agent.running_proven) : 'unknown';
      counts[kind]++;
      const instance = instanceId(board);
      const row = { kind, card, board: board.label || board.id, instance };
      return {
        row,
        identity: JSON.stringify([instance, board.id, id]),
        tie: JSON.stringify([row.board, card]),
      };
    }),
  );
  const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  entries.sort(
    (a, b) =>
      channels.indexOf(a.row.kind) - channels.indexOf(b.row.kind) ||
      compare(a.identity, b.identity) ||
      compare(a.tie, b.tie),
  );
  const copies = new Map<string, number>();
  const rows = entries.map(({ row, identity }) => {
    const n = copies.get(identity) ?? 0;
    copies.set(identity, n + 1);
    return { ...row, key: `${identity}:${n}` };
  });
  let summary = `Actifs : ${counts.active} · En revue : ${counts.review} · Bloqués : ${counts.blocked} · Non confirmés : ${counts.unknown}`;
  if (data?.expired) summary = 'Flux périmé · activité non confirmée';
  else if (!boards.some((b) => b.source_state === 'ok'))
    summary = 'Flux indisponible · activité non confirmée';
  else if (!complete) summary = 'Flux partiel · activité non confirmée';
  else if (!sources.length)
    summary =
      zone === 'toufiq'
        ? 'Toufiq absent du flux · profil historique non observé parmi les actifs'
        : `${name} absent du flux`;
  else if (!rows.length) summary = `Aucune carte ${name}`;
  return { zone, counts, rows, summary, complete, age: data?.age } as const;
}
export type WorkshopView = ReturnType<typeof pingouin> & { note?: string };
