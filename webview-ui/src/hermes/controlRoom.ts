import type { OfficeLayout, PlacedFurniture } from '../office/types.js';
import type { ReconciledAgent } from './model.js';

const stations = [
  { side: 'left', col: 2, row: 12 },
  { side: 'left', col: 6, row: 12 },
  { side: 'left', col: 2, row: 16 },
  { side: 'left', col: 6, row: 16 },
  { side: 'right', col: 11, row: 12 },
  { side: 'right', col: 16, row: 12 },
  { side: 'right', col: 11, row: 16 },
  { side: 'right', col: 16, row: 16 },
].map((station, index) => ({ ...station, id: `hermes-${station.side}-${index.toString()}` }));

const decoration =
  /^(HANGING_PLANT|DOUBLE_BOOKSHELF|SMALL_PAINTING(?:_2)?|LARGE_PAINTING|CLOCK|PLANT(?:_2)?|BIN)$/;

export const workstationIds = stations.map(({ id }) => id);

/** A furnished variant of the bundled 21×22 office, used only in /hermes. */
export function buildControlRoom(source: OfficeLayout): OfficeLayout {
  const furniture: PlacedFurniture[] = source.furniture.filter((item) =>
    decoration.test(item.type),
  );
  for (const { id, col, row } of stations) {
    furniture.push(
      { uid: `${id}-desk`, type: 'DESK_FRONT', col, row },
      { uid: `${id}-pc`, type: 'PC_FRONT_OFF', col: col + 1, row },
      { uid: id, type: 'CUSHIONED_BENCH', col: col + 1, row: row + 2 },
    );
  }
  furniture.push(
    { uid: 'hermes-rest-sofa', type: 'SOFA_FRONT', col: 13, row: 19 },
    { uid: 'hermes-rest-table', type: 'COFFEE_TABLE', col: 16, row: 19 },
  );
  return { ...source, furniture };
}

/** A second instance gets its own seats, never a borrowed one across the aisle. */
export function planSeats(
  agents: readonly Pick<ReconciledAgent, 'id' | 'assignee' | 'instanceId'>[],
  visibleInstances: readonly string[],
): Map<number, string> {
  const result = new Map<number, string>();
  for (const [index, instance] of visibleInstances.entries()) {
    const group = agents
      .filter((agent) => agent.instanceId === instance)
      .sort((a, b) => a.assignee.localeCompare(b.assignee) || a.id - b.id);
    const seats =
      visibleInstances.length === 1
        ? stations
        : stations.filter((seat) => seat.side === (index === 0 ? 'left' : 'right'));
    for (const [i, seat] of seats.entries()) {
      const bot = group[i];
      if (bot) result.set(bot.id, seat.id);
    }
  }
  return result;
}
