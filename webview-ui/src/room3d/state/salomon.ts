import { type HermesCard, instanceId } from '../../hermes/model';
import type { RoomData } from './agentProjection';

const rank = { evan: 0, technical: 1, active: 2, unknown: 3, stale: 4 };
function stale(card: HermesCard) {
  return card.sourceStale || card.heartbeat_state === 'stale';
}
function classify(card: HermesCard, proven: boolean): keyof typeof rank {
  if (card.status === 'blocked' && card.block) {
    const { kind, reason } = card.block;
    // Canonical human gate only. Neither a title nor needs_input alone identifies Evan.
    if (kind === 'needs_input' && typeof reason === 'string' && /^Evan : \S/.test(reason))
      return 'evan';
    if (kind === 'capability' || kind === 'transient') return 'technical';
  }
  if (proven && card.status === 'running' && card.heartbeat_state === 'live') return 'active';
  return 'unknown';
}

// Only project known scalars, in fixed order. Feed extensions (even inside block)
// can be arbitrarily deep; neither the view nor the sort should traverse them.
function diagnostic({
  id,
  title,
  status,
  heartbeat_state,
  block,
  boardId,
  boardLabel,
  sourceStale,
}: HermesCard) {
  const card: HermesCard = {
    id,
    title,
    status,
    heartbeat_state,
    block: block && { kind: block.kind, reason: block.reason },
  };
  if (typeof boardId === 'string') card.boardId = boardId;
  if (typeof boardLabel === 'string') card.boardLabel = boardLabel;
  if (typeof sourceStale === 'boolean') card.sourceStale = sourceStale;
  return card;
}

export function salomon(data: RoomData | null) {
  const boards = data?.boards ?? [];
  // Verify the whole snapshot before filtering down to Salomon's rows.
  const complete =
    !data?.expired &&
    boards.every(
      (board) => board.source_state === 'ok' && !board.agents.some((a) => a.cards.some(stale)),
    );
  // The pilot emits the raw profile id, not a display name.
  const sources = boards.flatMap((board) =>
    board.agents.filter((agent) => agent.assignee === 'default').map((agent) => ({ board, agent })),
  );
  const entries = sources.flatMap(({ board, agent }) =>
    agent.cards.map((card) => {
      const row = {
        card: diagnostic(card),
        board: board.label || board.id,
        instance: instanceId(board),
        key: JSON.stringify([instanceId(board), board.id, card.id]),
        kind: complete ? classify(card, agent.running_proven) : ('stale' as const),
      };
      return { row, tie: JSON.stringify([row.board, row.card]) };
    }),
  );
  function compare(a: string, b: string) {
    return a < b ? -1 : a > b ? 1 : 0;
  }
  entries.sort(
    (a, b) =>
      rank[a.row.kind] - rank[b.row.kind] || compare(a.row.key, b.row.key) || compare(a.tie, b.tie),
  );
  const rows = entries.map(({ row }) => row);
  // One identity can span ranks. Number copies only after sorting, including exact repeats.
  const occurrences = new Map<string, number>();
  for (const row of rows) {
    const ordinal = occurrences.get(row.key) ?? 0;
    occurrences.set(row.key, ordinal + 1);
    if (ordinal) row.key = `${row.key}:${ordinal}`;
  }
  const count = rows.filter((row) => row.kind === 'evan').length;
  let summary = count === 1 ? '1 décision attend Evan' : `${count} décisions attendent Evan`;
  if (data?.expired) summary = 'Flux périmé · décisions non confirmées';
  else if (!boards.some((b) => b.source_state === 'ok'))
    summary = 'Flux indisponible · décisions non confirmées';
  else if (!sources.some((s) => s.board.source_state === 'ok'))
    summary = complete
      ? 'Salomon non confirmé'
      : 'Salomon non confirmé · flux partiel · décisions non confirmées';
  else if (!complete) summary = 'Flux partiel · décisions non confirmées';
  else if (!count) summary = 'Aucune décision Evan confirmée';
  return { count, rows, summary, age: data?.age };
}
export type ArbitrationView = ReturnType<typeof salomon>;
