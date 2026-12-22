import { RoundedBox } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import type { Group } from 'three';

import { ink } from '../palette';
import { nearbyDestination, type Zone } from '../state/navigation';
import { type InputGate, move } from './motion';
import { type Rig, ThirdPersonCamera } from './ThirdPersonCamera';

const DRAG_SPEED = 0.005;
const WALK_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD'];
const STRIDE = 3.4;
// Keep the gates and workshop racks in frame without changing the saved rig.
const GATE_FRAME_ASPECT = 1.95;
function controls(canvas: HTMLCanvasElement, rig: Rig, gate: InputGate) {
  const { keys } = gate;
  const controller = new AbortController();
  const options = { signal: controller.signal };
  let drag: PointerEvent | null = null;
  let generation = gate.generation();
  function reset() {
    keys.clear();
    drag = null;
  }
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || !WALK_KEYS.includes(e.code)) return;
      if (
        e.target !== document.body &&
        e.target !== canvas &&
        !(e.target instanceof HTMLButtonElement)
      )
        return;
      gate.press(e.code);
    },
    options,
  );
  window.addEventListener('keyup', (e) => keys.delete(e.code), options);
  window.addEventListener('blur', reset, options);
  document.addEventListener('visibilitychange', reset, options);
  document.addEventListener('focusin', reset, options);
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (!gate.canDrag() || e.button !== 0 || !e.isPrimary) return;
      canvas.setPointerCapture(e.pointerId);
      generation = gate.generation();
      drag = e;
    },
    options,
  );
  canvas.addEventListener(
    'pointermove',
    (e) => {
      if (
        !gate.canDrag() ||
        generation !== gate.generation() ||
        !drag ||
        drag.pointerId !== e.pointerId
      )
        return;
      rig.yaw += (e.clientX - drag.clientX) * DRAG_SPEED;
      rig.pitch = Math.min(
        0.9,
        Math.max(0.25, rig.pitch + (e.clientY - drag.clientY) * DRAG_SPEED),
      );
      drag = e;
    },
    options,
  );
  canvas.addEventListener(
    'lostpointercapture',
    () => {
      drag = null;
    },
    options,
  );
  return () => {
    controller.abort();
    reset();
  };
}

export function PlayerController({
  gate,
  rig,
  zone,
  onNear,
}: {
  gate: InputGate;
  rig: Rig;
  zone: Zone;
  onNear: (near: Zone | null) => void;
}) {
  const canvas = useThree((s) => s.gl.domElement);
  const camera = useThree((s) => s.camera);
  const lastNear = useRef<Zone | null>(null);
  const { keys } = gate;
  useEffect(() => {
    const stop = controls(canvas, rig, gate);
    camera.userData.controllers = (camera.userData.controllers ?? 0) + 1;
    canvas.toggleAttribute('data-player-ready', true);
    return () => {
      canvas.removeAttribute('data-player-ready');
      stop();
      camera.userData.controllers--;
    };
  }, [canvas, gate, rig, camera]);
  const body = useRef<Group>(null);
  const phase = useRef(0);
  useFrame(({ size }, dt) => {
    const zoom =
      zone === 'pingouin' || zone === 'toufiq' || zone === 'ruel' || zone === 'sourcing'
        ? Math.min(1, size.width / size.height)
        : zone === 'belvedere' && size.width < size.height
          ? size.width / size.height / GATE_FRAME_ASPECT
          : 1;
    if (camera.zoom !== zoom) {
      camera.zoom = zoom;
      camera.updateProjectionMatrix();
    }
    const next = move(rig, keys, rig.yaw, dt, zone === 'belvedere');
    const near = nearbyDestination(zone, next);
    if (near !== lastNear.current) {
      lastNear.current = near;
      onNear(near);
    }
    const dx = next.x - rig.x,
      dz = next.z - rig.z;
    const model = body.current!;
    const distance = Math.hypot(dx, dz);
    if (distance) {
      rig.facing = Math.atan2(-dx, -dz);
      phase.current += distance * STRIDE;
    }
    const swing = distance ? Math.sin(phase.current) : 0;
    model.rotation.y = rig.facing;
    model.position.set(next.x, Math.abs(swing) * 0.065, next.z);
    for (const limb of model.children)
      if (limb.userData.swing) limb.rotation.x = swing * limb.userData.swing;
    Object.assign(rig, next);
  }, -1);
  return (
    <>
      <ThirdPersonCamera rig={rig} />
      <group ref={body}>
        <mesh rotation-x={-Math.PI / 2} position-y={0.018}>
          <circleGeometry args={[0.48, 24]} />
          <meshBasicMaterial transparent opacity={0.36} color={ink.shadow} />
        </mesh>
        <RoundedBox args={[0.67, 0.68, 0.48]} radius={0.14} position-y={0.84}>
          <meshStandardMaterial color={ink.suit} />
        </RoundedBox>
        <RoundedBox args={[0.87, 0.77, 0.76]} radius={0.26} position-y={1.51}>
          <meshStandardMaterial color={ink.shell} />
        </RoundedBox>
        <RoundedBox args={[0.81, 0.46, 0.49]} radius={0.18} position={[0, 1.53, -0.2]}>
          <meshStandardMaterial color={ink.visor} />
        </RoundedBox>
        <RoundedBox args={[0.52, 0.55, 0.26]} radius={0.08} position={[0, 0.86, 0.31]}>
          <meshStandardMaterial color={ink.pack} />
        </RoundedBox>
        <mesh position={[0, 0.95, 0.45]}>
          <boxGeometry args={[0.28, 0.055, 0.02]} />
          <meshBasicMaterial color={ink.light} />
        </mesh>
        {[-1, 1].map((s) => (
          <mesh key={s} position={[s * 0.456, 1.48, 0]} rotation-z={Math.PI / 2}>
            <cylinderGeometry args={[0.15, 0.15, 0.12, 12]} />
            <meshStandardMaterial color={ink.headset} />
          </mesh>
        ))}
        {[-1, 1].map((s) => (
          <group key={s} position={[s * 0.18, 0.6, 0]} userData={{ swing: s * 0.54 }}>
            <RoundedBox args={[0.28, 0.55, 0.32]} radius={0.07} position-y={-0.26}>
              <meshStandardMaterial color={ink.navy} />
            </RoundedBox>
            <RoundedBox args={[0.31, 0.2, 0.45]} radius={0.06} position={[0, -0.49, -0.04]}>
              <meshStandardMaterial color={ink.sole} />
            </RoundedBox>
          </group>
        ))}
        {[-1, 1].map((s) => (
          <group key={s} position={[s * 0.416, 1.06, 0]} userData={{ swing: -s * 0.49 }}>
            <RoundedBox args={[0.21, 0.52, 0.3]} radius={0.1} position-y={-0.17}>
              <meshStandardMaterial color={ink.sleeve} />
            </RoundedBox>
            <mesh position-y={-0.43}>
              <icosahedronGeometry args={[0.146, 1]} />
              <meshStandardMaterial color={ink.navy} />
            </mesh>
          </group>
        ))}
      </group>
    </>
  );
}
