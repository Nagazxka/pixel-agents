import { useLayoutEffect, useRef } from 'react';

import { type HermesCard, instanceId } from '../../hermes/model';
import { type Profile, type RoomData, signals } from '../state/agentProjection';
import { zones } from '../state/navigation';
import { channelLabels, type WorkshopView } from '../state/pingouin';
import type { ArbitrationView } from '../state/salomon';

const categories = {
  evan: 'Décision Evan',
  technical: 'Blocage technique',
  active: 'En cours',
  unknown: 'Non confirmé',
  stale: 'Données périmées',
};
export function Arbitrations({ view }: { view: ArbitrationView }) {
  return (
    <>
      <h2 id="panel-title">Salomon · Arbitrages</h2>
      <strong role="status">{view.summary}</strong>
      {view.rows.map(({ card, board, instance, key, kind }) => (
        <article key={key} className={kind === 'evan' ? 'decision' : undefined}>
          <strong>{categories[kind]}</strong>
          <small>
            {instance} / {board} · #{card.id} · {card.status} ·{' '}
            {kind === 'stale' ? 'Non actualisé' : `Flux : ${view.age} s`}
          </small>
          <div>{card.title}</div>
          {card.block?.reason && <p>{card.block.reason}</p>}
        </article>
      ))}
    </>
  );
}

function Chantiers({ view }: { view: WorkshopView }) {
  return (
    <>
      <h2 id="panel-title">{zones[view.zone].name}</h2>
      {view.note && <p>{view.note}</p>}
      <strong role="status">{view.summary}</strong>
      {view.rows.map(({ key, kind, instance, board, card }) => (
        <article key={key}>
          <strong style={{ color: signals[kind === 'unknown' ? 'unconfirmed' : kind][1] }}>
            {channelLabels[kind]}
          </strong>
          <small>
            {instance} / {board} · #{card.id} · {view.complete ? 'Flux' : 'Non actualisé'} :{' '}
            {view.age} s
          </small>
          <div>{card.title}</div>
          <small>
            Statut reçu : {card.status} · Signal : {card.heartbeat_state}
          </small>
          {card.block && (
            <p>
              {card.block.kind} · {card.block.reason}
            </p>
          )}
        </article>
      ))}
    </>
  );
}

function Card({ card }: { card: HermesCard }) {
  return (
    <article>
      <small>
        {card.boardLabel} · {card.status} · Signal : {card.heartbeat_state}
      </small>
      <strong>{card.title}</strong>
      {card.block && <p>{card.block.reason}</p>}
    </article>
  );
}
export function AgentHologram({ agent }: { agent: Profile }) {
  const [label, color] = signals[agent.state];
  return (
    <>
      <h2 id="panel-title">{agent.name}</h2>
      <div>
        {agent.instance} · {agent.seat ? 'En station' : 'Sans siège'} ·{' '}
        <strong style={{ color }}>{label}</strong>
      </div>
      {!agent.groups.length && <p>{agent.boards.join(' · ')} · Aucune carte</p>}
      {agent.groups.map((group) => (
        <div key={group.state}>
          <h3 style={{ color: signals[group.state][1] }}>
            {signals[group.state][0]} · {group.cards.length}
          </h3>
          {group.cards.map((card, i) => (
            <Card key={i} card={card} />
          ))}
        </div>
      ))}{' '}
    </>
  );
}
export function KanbanOverlay({ data }: { data: RoomData | null }) {
  return (
    <>
      <h2 id="panel-title">Kanban</h2>
      {data?.boards.map((board, index) => {
        const items = data.agents
          .filter((agent) => agent.instance === instanceId(board))
          .flatMap((agent) =>
            agent.groups.flatMap((group) =>
              group.cards
                .filter((card) => card.boardId === board.id)
                .map((card) => ({ card, agent, state: group.state })),
            ),
          );
        return (
          <div key={index}>
            <h3>{board.label}</h3>
            <small>
              {board.instance_label ?? instanceId(board)}
              {board.source_state === 'unavailable' ? ' · Source indisponible' : ''}
            </small>
            {!items.length && <p>Aucune carte disponible</p>}
            <div className="cards">
              {items.map(({ card, agent, state }, i) => (
                <div key={i}>
                  <strong style={{ color: signals[state][1] }}>
                    {agent.name} · {signals[state][0]}
                  </strong>
                  <Card card={card} />
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </>
  );
}
export function RoomPanel({
  workshop,
  arbitration,
  panel,
  close,
  data,
  notice,
}: {
  panel: string;
  arbitration?: ArbitrationView;
  workshop?: WorkshopView;
  close: () => void;
  data: RoomData | null;
  notice: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const agent = data?.agents.find((a) => a.key === panel);
  return (
    <dialog
      ref={ref}
      aria-labelledby="panel-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      className={panel === 'kanban' ? 'wide' : ''}
    >
      <div className="bar">
        <small>{notice}</small>
        <button onClick={close}>Fermer</button>
      </div>
      <div className="detail" tabIndex={0}>
        {workshop && panel === workshop.zone ? (
          <Chantiers view={workshop} />
        ) : panel === 'salomon' && arbitration ? (
          <Arbitrations view={arbitration} />
        ) : panel === 'kanban' ? (
          <KanbanOverlay data={data} />
        ) : agent ? (
          <AgentHologram agent={agent} />
        ) : (
          <h2 id="panel-title">Profil indisponible</h2>
        )}
      </div>
    </dialog>
  );
}
