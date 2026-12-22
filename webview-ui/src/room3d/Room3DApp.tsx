import { Canvas } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';

import { inputGate } from './player/motion';
import { PlayerController } from './player/PlayerController';
import type { Rig } from './player/ThirdPersonCamera';
import { project, type RoomData, signals } from './state/agentProjection';
import { stations } from './state/eventDiff';
import {
  depart,
  home,
  pauseEffects,
  scheduleTrip,
  type Trip,
  type Zone,
  zones,
} from './state/navigation';
import { pingouin, type WorkshopView } from './state/pingouin';
import { qaFeed, qaTransferFeed } from './state/qa';
import { isQA, pollRoom, type Snapshot } from './state/roomFeed';
import { ruel } from './state/ruel';
import { salomon } from './state/salomon';
import { sourcing } from './state/sourcing';
import { toufiq } from './state/toufiq';
import { useEffects } from './state/useEffects';
import { RoomPanel } from './ui/RoomPanels';
import { WebGLFallback } from './ui/WebGLFallback';
import { AgentRoomScene } from './world/AgentRoomScene';
import { StationLabels } from './world/AgentStation';
import { HandoffEffect } from './world/HandoffEffect';
import { Tunnel } from './world/Portal';

function available() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  } catch {
    return false;
  }
}

export function Room3DApp() {
  const [ready, setReady] = useState(available);
  if (!ready) return <WebGLFallback />;
  return <Room onLoss={() => setReady(false)} />;
}
const qa = isQA(location.hostname, location.search);
const seconds = () => Math.floor(Date.now() / 1000);
const qaTransferAt = seconds() + 4;
const labels = {
  card_reassigned: 'Transmission',
  card_completed: 'Terminée',
  card_started: 'Démarrée',
  card_blocked: 'Bloquée',
};
const workshops: Partial<Record<Zone, (data: RoomData | null) => WorkshopView>> = {
  pingouin,
  toufiq,
  ruel,
  sourcing,
};
function Room({ onLoss }: { onLoss: () => void }) {
  const [gate] = useState(inputGate);
  const [rig] = useState<Rig>(() => ({ ...zones.belvedere.spawn, frame: 0 }));
  const [visit, setVisit] = useState(home);
  const [trip, setTrip] = useState<Trip | null>(null);
  const [near, setNear] = useState<Zone | null>(null);
  const here = zones[visit.zone];
  const outside = visit.zone !== 'belvedere';
  useEffect(() => {
    if (!trip) return;
    return scheduleTrip(
      trip,
      () => {
        Object.assign(rig, trip.pose);
        setVisit(trip.arrival);
      },
      () => {
        gate.panel(null);
        setTrip(null);
      },
    );
  }, [gate, rig, trip]);
  const layer = useRef<HTMLDivElement>(null);
  const [panel, setPanel] = useState<string | null>(null);
  const [now, tick] = useState(seconds);
  const [snapshot, setSnapshot] = useState<Snapshot>({ feed: null, status: 'loading' });
  useEffect(() => {
    const clock = setInterval(() => tick(seconds()), 1000);
    const stop = qa ? null : pollRoom(setSnapshot);
    return () => {
      clearInterval(clock);
      stop?.();
    };
  }, []);
  const feed = useMemo(
    () => (qa ? qaFeed(now, now >= qaTransferAt) : snapshot.feed),
    [now, snapshot.feed],
  );
  const data = feed ? project(feed, now, snapshot.status === 'network') : null;
  const agents = data?.agents ?? [];
  const arbitration = visit.zone === 'salomon' ? salomon(data) : undefined;
  const workshop = workshops[visit.zone]?.(data);
  const effectFeed = useMemo(
    () => (qa ? qaTransferFeed(now, now >= qaTransferAt) : feed),
    [feed, now],
  );
  const fx = useEffects(
    data?.expired ? null : effectFeed,
    now,
    !!workshop || pauseEffects(trip, panel !== null),
  );
  const tunnel = trip?.tunnel && !fx.reduced;
  function cross(destination?: Zone) {
    if (trip || document.querySelector('nav details[open]')) return;
    const next = depart(visit, rig, gate, fx.reduced || fx.disabled, destination);
    if (next) setTrip(next);
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.code === 'KeyE' &&
        !e.repeat &&
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.defaultPrevented
      )
        cross();
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  const event = fx.current;
  const route = !outside && event && stations(event, agents);
  const source = qa
    ? 'QA · Simulation'
    : snapshot.status === 'loading'
      ? 'Chargement…'
      : snapshot.status === 'denied'
        ? 'Accès refusé'
        : snapshot.status === 'network'
          ? 'Erreur réseau ou flux invalide'
          : data?.boards.some((b) => b.source_state === 'unavailable') && !data.expired
            ? 'Source indisponible'
            : agents.length
              ? 'Hermes'
              : 'Aucun agent';
  const notice =
    source + (data ? ` · ${data.expired ? 'Périmé · ' : ''}${Math.max(0, data.age)} s` : '');
  function open(key: string | null) {
    if (trip || (key !== null && !gate.canDrag())) return;
    gate.panel(key);
    setPanel(key);
  }
  return (
    <>
      <main inert={!!trip} data-zone={visit.zone} onContextMenu={(e) => e.preventDefault()}>
        <Canvas
          dpr={[1, 1.5]}
          camera={{ fov: 54, near: 0.1, far: 150 }}
          fallback={<WebGLFallback />}
          onCreated={({ gl }) =>
            gl.domElement.addEventListener('webglcontextlost', onLoss, { once: true })
          }
        >
          <PlayerController gate={gate} rig={rig} zone={visit.zone} onNear={setNear} />
          <AgentRoomScene
            workshop={workshop}
            decisions={arbitration?.count ?? 0}
            agents={agents}
            zone={visit.zone}
            open={open}
            receiver={
              route
                ? { seat: route.to, side: route.from.x < route.to.x ? -1 : 1, key: event.key }
                : undefined
            }
          />
          <StationLabels layer={layer} />
          {route && <HandoffEffect key={event.key} {...route} />}
          {tunnel && <Tunnel />}
        </Canvas>
        <div ref={layer} className="labels">
          {!outside &&
            agents.map(
              (a, index) =>
                a.seat && (
                  <button key={a.key} className="tag" data-seat={index} onClick={() => open(a.key)}>
                    {a.name}
                    <small style={{ color: signals[a.state][1] }}>{signals[a.state][0]}</small>
                  </button>
                ),
            )}
          {!arbitration && !workshop && (
            <button className="tag board" onClick={() => open('kanban')}>
              Kanban
            </button>
          )}
        </div>
        <header>
          <i /> SOLISTERN <span>/</span> {here.name}
        </header>
        {arbitration && (
          <button className="arbitrations" aria-haspopup="dialog" onClick={() => open('salomon')}>
            <strong aria-live="polite">{arbitration.summary}</strong>
            <small>Consulter les cartes →</small>
          </button>
        )}
        {workshop && (
          <button className="workshop" aria-haspopup="dialog" onClick={() => open(workshop.zone)}>
            <strong aria-live="polite">{workshop.summary}</strong>
            {workshop.note && <small>{workshop.note}</small>}
            <small>Consulter les chantiers →</small>
          </button>
        )}
        {!outside && (
          <button
            className="sourcing-route"
            disabled={near !== 'sourcing' || !!trip}
            aria-keyshortcuts={near === 'sourcing' ? 'E' : undefined}
            onClick={() => cross('sourcing')}
          >
            {near === 'sourcing' ? 'E · ' : 'Octogone mauve · '}Sourcing
          </button>
        )}
        {!outside && (
          <button
            className="ruel-route"
            disabled={near !== 'ruel' || !!trip}
            aria-keyshortcuts={near === 'ruel' ? 'E' : undefined}
            onClick={() => cross('ruel')}
          >
            {near === 'ruel' ? 'E · ' : 'Pentagone vert · '}Ruel
          </button>
        )}
        {!outside && (
          <button
            className="toufiq-route"
            disabled={near !== 'toufiq' || !!trip}
            aria-keyshortcuts={near === 'toufiq' ? 'E' : undefined}
            onClick={() => cross('toufiq')}
          >
            {near === 'toufiq' ? 'E · ' : 'Triangle rose · '}Toufiq
          </button>
        )}
        {!outside && (
          <button
            className="pingouin-route"
            disabled={near !== 'pingouin' || !!trip}
            aria-keyshortcuts={near === 'pingouin' ? 'E' : undefined}
            onClick={() => cross('pingouin')}
          >
            {near === 'pingouin' ? 'E · ' : 'Hexagone bleu · '}Pingouin
          </button>
        )}
        {!outside && (
          <button
            className="salomon-route"
            disabled={near !== 'salomon' || !!trip}
            aria-keyshortcuts={near === 'salomon' ? 'E' : undefined}
            onClick={() => cross('salomon')}
          >
            {near === 'salomon' ? 'E · ' : 'Losange ambre · '}
            {zones.salomon.name}
          </button>
        )}
        <button
          className="portal"
          disabled={near !== here.to || !!trip}
          aria-keyshortcuts={near === here.to ? 'E' : undefined}
          onClick={() => cross(here.to)}
        >
          {near === here.to ? <b>E</b> : 'Anneau menthe · '}
          {outside ? 'Retour au ' : ''}
          {zones[here.to].name}
        </button>
        <nav>
          <small role="status">{source}</small>
          {workshop ? (
            <button onClick={() => open(workshop.zone)}>Chantiers</button>
          ) : (
            <button onClick={() => open('kanban')}>Kanban</button>
          )}
          {!workshop && agents.length > 0 && (
            <details>
              <summary>Équipe · {agents.length}</summary>
              <div className="roster">
                {agents.map((a) => (
                  <button
                    key={a.key}
                    onClick={(e) => {
                      e.currentTarget.closest('details')?.removeAttribute('open');
                      open(a.key);
                    }}
                  >
                    {a.name} · {a.instance}
                    {!a.seat ? ' · Sans siège' : ''}
                    <small style={{ color: signals[a.state][1] }}>{signals[a.state][0]}</small>
                  </button>
                ))}
              </div>
            </details>
          )}
        </nav>
        <div className="effects">
          <button
            aria-pressed={!fx.disabled && !fx.reduced}
            disabled={fx.reduced}
            onClick={fx.toggle}
          >
            Effets · {fx.reduced ? 'Mouvement réduit' : fx.disabled ? 'Non' : 'Oui'}
          </button>
          {fx.replay && <button onClick={fx.replay}>Rejouer en local</button>}
        </div>
        {event && (
          <div
            className="transmission"
            key={event.key}
            role="status"
            data-replay={Boolean(fx.replaying)}
          >
            <small>
              {fx.replaying ? 'Replay local · ' : ''}
              {labels[event.kind]} · {event.instance} / {event.board} · #{event.id}
            </small>
            <strong>
              {event.kind === 'card_reassigned' ? `${event.from} → ` : ''}
              {event.to}
            </strong>
          </div>
        )}
        {data?.expired && <div className="expired">Données périmées · {data.age} s</div>}
        {panel && (
          <RoomPanel
            workshop={workshop}
            arbitration={arbitration}
            panel={panel}
            data={data}
            notice={notice}
            close={() => open(null)}
          />
        )}
        <aside>
          <b>W</b>
          <b>A</b>
          <b>S</b>
          <b>D</b> Marcher <span>·</span> Glisser pour tourner <span>·</span> Cliquer pour consulter
        </aside>
        <footer>Exploration limitée · Clavier physique requis</footer>
      </main>
      {trip && (
        <div role="status" className="crossing" data-tunnel={!!tunnel}>
          <div>
            <small>PASSAGE VERS</small>
            {zones[trip.arrival.zone].name}
          </div>
        </div>
      )}
    </>
  );
}
