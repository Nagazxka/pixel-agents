import { useFrame, useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import type { Camera } from 'three';

import type { Position } from './motion';

const DISTANCE = 6;
const TARGET_HEIGHT = 1.3;
export interface Rig extends Position {
  yaw: number;
  pitch: number;
  frame: number;
}

function follow(camera: Camera, { x, z, yaw, pitch }: Rig) {
  const reach = DISTANCE * Math.cos(pitch);
  camera.position.set(
    x - reach * Math.sin(yaw),
    TARGET_HEIGHT + DISTANCE * Math.sin(pitch),
    z + reach * Math.cos(yaw),
  );
  camera.lookAt(x, TARGET_HEIGHT, z);
}

export function ThirdPersonCamera({ rig }: { rig: Rig }) {
  const camera = useThree((state) => state.camera);
  useFrame(() => {
    follow(camera, rig);
    rig.frame++;
  });
  useEffect(() => {
    if (location.hostname !== '127.0.0.1' || !new URLSearchParams(location.search).has('qa'))
      return;
    const probe = window as Window & { roomProbe?: () => Rig & { distance: number } };
    probe.roomProbe = () => {
      const { x, y, z } = camera.position;
      return { ...rig, distance: Math.hypot(x - rig.x, y - TARGET_HEIGHT, z - rig.z) };
    };
    return () => {
      delete probe.roomProbe;
    };
  }, [camera, rig]);
  return null;
}
