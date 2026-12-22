import '../room3d.css';
import './tour.css';

import { Canvas, useFrame } from '@react-three/fiber';
import { useEffect,useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Group } from 'three';

import type { HermesAgent } from '../../hermes/model';
import { project, seats } from '../state/agentProjection';
import { EFFECT_MS } from '../state/eventDiff';
import { type Zone,zones } from '../state/navigation';
import { pingouin } from '../state/pingouin';
import { ruel } from '../state/ruel';
import { salomon } from '../state/salomon';
import { sourcing } from '../state/sourcing';
import { toufiq } from '../state/toufiq';
import { RoomPanel } from '../ui/RoomPanels';
import { AgentRoomScene } from '../world/AgentRoomScene';
import { HandoffEffect } from '../world/HandoffEffect';
import { Tunnel } from '../world/Portal';

const stops = ['salomon', 'pingouin', 'toufiq', 'ruel', 'sourcing', 'observatoire'] as const;
const tools = { pingouin, toufiq, ruel, sourcing };
const names = ['Salomon', 'Pingouin', 'Toufiq', 'Ruel', 'Sourcing'];
const jobs = [
  'Arbitrer le lancement',
  'Assembler la version 3D',
  'Composer la page d’accueil',
  'Suivre les positions SEO',
  'Qualifier le fichier de prospects',
];
const scenes = [
  ['Deux budgets en balance', 'Budget validé · 2 400 €'],
  ['Assemblage des modules', 'Compilation réussie · 12 modules'],
  ['Essai de palettes', 'Direction corail retenue'],
  ['Suivi du mot-clé « studio »', 'Position 18 → 4'],
  ['Tri des fiches · N0 → N3', '36 prospects qualifiés sur 60'],
  ['Les cartes changent de colonne', 'Projet Orbite · revue collective'],
];
const colors = ['gold', 'skyblue', 'hotpink', 'springgreen', 'plum', 'aquamarine'];
function fixture(stop: number, advanced: boolean) {
  const agents = names
    .map((name, i): HermesAgent => {
      const assignee =
        stop < 0 || stop === 5 ? name : ['default', 'sourcing', 'toufiq', 'seo', 'sourcing'][i];
      const status =
        stop === 5 && i === 2 ? 'review' : advanced ? 'review' : i === 0 ? 'blocked' : 'running';
      return {
        assignee,
        avatar_id: i,
        running_proven: status === 'running',
        visual_status: status,
        cards: [
          {
            id: i + 1,
            status,
            heartbeat_state: status === 'running' ? 'live' : 'not-applicable',
            block:
              status === 'blocked'
                ? { kind: 'needs_input', reason: 'Evan : quel budget retenir ?' }
                : null,
            title: 'Orbite · ' + jobs[i],
          },
        ],
      };
    })
    .filter((_, i) => stop < 0 || stop === 5 || stop === i);
  return project(
    {
      generated_at: 1,
      refresh_seconds: 10,
      boards: [{ id: 'demo', label: 'Orbite', source_state: 'ok', message: null, agents }],
    },
    1,
  );
}
function Diorama({ index }: { index: number }) {
  const ref = useRef<Group>(null);
  const clock = useRef(0);
  useFrame((_, dt) => {
    const t = (clock.current += Math.min(dt, 0.1));
    const g = ref.current!;
    g.children.forEach((m, i) => {
      const u = (t * 0.22 + i / 10) % 1;
      if (index === 0) {
        m.position.set(
          (i ? 1 : -1) * 1.45,
          1.6 + (i ? 1 : -1) * Math.sin(Math.min(t, 4.7) * 2) * 0.7,
          0,
        );
        m.rotation.y = t;
      }
      if (index === 1) {
        const p = Math.min(1, Math.max(0, t * 0.7 - i * 0.23));
        m.position.set(((i % 4) - 1.5) * 0.81, 0.55 + Math.floor(i / 4) * 0.69 + 5 * (1 - p), 0);
        m.rotation.y = (1 - p) * 4;
      }
      if (index === 2) {
        m.position.set((i - 2) * 1.06, 1.6 + 0.34 * Math.sin(t * 3 + i), 0);
        m.rotation.y = Math.sin(t * 1.6 + i) * 0.65;
        m.rotation.z = (2 - i) * 0.12;
      }
      if (index === 3) {
        const h = 0.25 + (i + 1) * 0.29 * Math.min(1, t / (0.6 + i * 0.42));
        m.scale.y = h;
        m.position.set((i - 4.5) * 0.56, h / 2, 0);
      }
      if (index === 4) {
        m.position.set(
          (u - 0.5) * 7,
          0.75 + (i % 3 === 0 ? -0.6 : 0.65) * Math.max(0, (u - 0.45) * 3),
          0,
        );
        m.rotation.y = t * 1.4;
      }
      if (index === 5) {
        m.position.set(
          -2.2 + Math.min(2, Math.max(0, t * 0.85 - i * 0.45)) * 2.2,
          2.7 - i * 0.52,
          0,
        );
      }
    });
  });
  return (
    <group position={[0, 0, -1.7]} ref={ref}>
      {Array.from({ length: [2, 12, 5, 10, 10, 5][index] }, (_, i) => (
        <mesh key={i}>
          {index === 0 ? (
            <octahedronGeometry args={[0.85]} />
          ) : (
            <boxGeometry
              args={
                (
                  [
                    [1, 1, 1],
                    [0.75, 0.62, 0.75],
                    [0.96, 2.05, 0.14],
                    [0.43, 1, 0.48],
                    [0.38, 0.46, 0.38],
                    [1.7, 0.41, 0.13],
                  ] as [number, number, number][]
                )[index]
              }
            />
          )}
          <meshStandardMaterial
            color={
              index === 4
                ? i % 3
                  ? 'aquamarine'
                  : 'salmon'
                : index === 2 || index === 5
                  ? colors[i]
                  : colors[index]
            }
            metalness={0.22}
            roughness={0.37}
          />
        </mesh>
      ))}
    </group>
  );
}
function Dolly({ home }: { home: boolean }) {
  const t = useRef(0);
  useFrame(({ camera }, dt) => {
    t.current += dt;
    camera.position.set(
      Math.sin(t.current * 0.5) * (home ? 0.65 : 1.55),
      home ? 4.3 : 3.6,
      home ? 8.2 : 7.3,
    );
    camera.lookAt(0, home ? 1.95 : 1.75, home ? -2 : -3.7);
  });
  return null;
}
const total = 5 + stops.length;
export function Tour() {
  const [step, go] = useState(0);
  const [phase, show] = useState(0);
  const [paused, pause] = useState(false);
  const stop = step - 5,
    home = stop < 0,
    done = step === total;
  const zone: Zone = stops[stop] ?? 'belvedere';
  const data = fixture(stop, phase === 3);
  const workshop = zone in tools ? tools[zone as keyof typeof tools](data) : undefined;
  const arbitration = salomon(data);
  const order = [2, 3, 0, 1, 2, 0];
  const from = seats[order[step] ?? 0],
    to = seats[order[step + 1] ?? 1];
  const advance = (n: number) => {
    show(0);
    go(n);
    pause(false);
  };
  useEffect(() => {
    if (done || paused) return;
    const wait = home ? EFFECT_MS + 950 : [1050, 5100, 5200, 3300][phase];
    const id = setTimeout(() => {
      if (!home && phase < 3) show(phase + 1);
      else advance(step + 1);
    }, wait);
    return () => clearTimeout(id);
  }, [step, phase, paused, done, home]);
  const dialog = !home && !done && phase === 2;
  const label = done ? 'Visite terminée' : home ? `Smash ${step + 1} / 5` : zones[zone].name;
  return (
    <main data-step={done ? 'fin' : home ? step + 1 : zone}>
      <Canvas
        dpr={[1, 1.4]}
        camera={{ fov: 48, position: [0, 4, 8] }}
        fallback={<p>WebGL 2 requis dans Chrome</p>}
      >
        <Dolly home={home || done} />
        <AgentRoomScene
          zone={zone}
          agents={data.agents}
          workshop={workshop}
          decisions={arbitration.count}
          open={() => {}}
          receiver={
            home ? { seat: to, side: Math.sign(from.x - to.x), key: String(step) } : undefined
          }
        />
        {home && <HandoffEffect key={step} from={from} to={to} />}
        {!home && !done && <Diorama key={zone} index={stop} />}
        {!home && !done && !phase && <Tunnel />}
      </Canvas>
      <section className="showcase" style={{ borderColor: colors[stop] ?? 'aquamarine' }}>
        <b>SOLISTERN / SIMULATION HORS LIGNE</b>
        <h1>{label}</h1>
        <span>
          {done
            ? '5 smashs · 6 destinations'
            : home
              ? `Orbite  ${data.agents[order[step]].name}  →  ${data.agents[order[step + 1]].name}`
              : scenes[stop][Number(phase === 3)]}
        </span>
      </section>
      <section className="remote">
        {!done && (
          <>
            <button onClick={() => pause(!paused)}>{paused ? 'Reprendre' : 'Pause auto'}</button>
            <button onClick={() => advance(step + 1)}>Suivant →</button>
          </>
        )}
        <button onClick={() => window.location.reload()}>Rejouer</button>
      </section>
      {dialog && (
        <RoomPanel
          notice="SIMULATION · Orbite · Données fictives"
          data={data}
          panel={zone === 'observatoire' ? 'kanban' : zone}
          workshop={workshop}
          arbitration={arbitration}
          close={() => show(3)}
        />
      )}
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<Tour />);
