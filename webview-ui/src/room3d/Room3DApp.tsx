import { Canvas } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';

import { inputGate } from './player/motion';
import { project, signals } from './state/agentProjection';
import { stations } from './state/eventDiff';
import { qaFeed, qaTransferFeed } from './state/qa';
import { isQA, pollRoom, type Snapshot } from './state/roomFeed';
import { useEffects } from './state/useEffects';
import { RoomPanel } from './ui/RoomPanels';
import { WebGLFallback } from './ui/WebGLFallback';
import { AgentRoomScene } from './world/AgentRoomScene';
import { StationLabels } from './world/AgentStation';
import { HandoffEffect } from './world/HandoffEffect';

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
function Room({ onLoss }: { onLoss: () => void }) {
  const [gate] = useState(inputGate);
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
  const effectFeed = useMemo(
    () => (qa ? qaTransferFeed(now, now >= qaTransferAt) : feed),
    [feed, now],
  );
  const fx = useEffects(data?.expired ? null : effectFeed, now, panel !== null);
  const event = fx.current;
  const route = event && stations(event, agents);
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
    gate.panel(key);
    setPanel(key);
  }
  return (
    <main onContextMenu={(e) => e.preventDefault()}>
      <Canvas
        dpr={[1, 1.5]}
        camera={{ fov: 54, near: 0.1, far: 150 }}
        fallback={<WebGLFallback />}
        onCreated={({ gl }) =>
          gl.domElement.addEventListener('webglcontextlost', onLoss, { once: true })
        }
      >
        <AgentRoomScene
          agents={agents}
          gate={gate}
          open={open}
          receiver={
            route
              ? { seat: route.to, side: route.from.x < route.to.x ? -1 : 1, key: event.key }
              : undefined
          }
        />
        <StationLabels layer={layer} />
        {route && <HandoffEffect key={event.key} {...route} />}
      </Canvas>
      <div ref={layer} className="labels">
        {agents.map(
          (a, index) =>
            a.seat && (
              <button key={a.key} className="tag" data-seat={index} onClick={() => open(a.key)}>
                {a.name}
                <small style={{ color: signals[a.state][1] }}>{signals[a.state][0]}</small>
              </button>
            ),
        )}
        <button className="tag board" onClick={() => open('kanban')}>
          Kanban
        </button>
      </div>
      <header>
        <i /> SOLISTERN <span>/</span> Belvédère
      </header>
      <nav>
        <small role="status">{source}</small>
        <button onClick={() => open('kanban')}>Kanban</button>
        {agents.length > 0 && (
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
      {panel && <RoomPanel panel={panel} data={data} notice={notice} close={() => open(null)} />}
      <aside>
        <b>W</b>
        <b>A</b>
        <b>S</b>
        <b>D</b> Marcher <span>·</span> Glisser pour tourner <span>·</span> Cliquer pour consulter
      </aside>
      <footer>Exploration limitée · Clavier physique requis</footer>
    </main>
  );
}
