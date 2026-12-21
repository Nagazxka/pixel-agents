import { useFrame, useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import type { Camera } from 'three';

import type { Pose } from '../state/navigation';

const TARGET_HEIGHT = 1.3;
export interface Rig extends Pose {
  frame: number;
}

function follow(camera: Camera, { x, z, yaw, pitch, distance }: Rig) {
  const reach = distance * Math.cos(pitch);
  camera.position.set(
    x - reach * Math.sin(yaw),
    TARGET_HEIGHT + distance * Math.sin(pitch),
    z + reach * Math.cos(yaw),
  );
  camera.lookAt(x, TARGET_HEIGHT, z);
}

export function ThirdPersonCamera({ rig }: { rig: Rig }) {
  const camera = useThree((state) => state.camera);
  const gl = useThree((state) => state.gl);
  useFrame(() => {
    follow(camera, rig);
    rig.frame++;
  });
  useEffect(() => {
    if (location.hostname !== '127.0.0.1' || !new URLSearchParams(location.search).has('qa'))
      return;
    const probe = window as Window & { roomProbe?: () => Rig & { controllers: number } };

    probe.roomProbe = () => {
      const { x, y, z } = camera.position;
      return {
        ...rig,
        controllers: camera.userData.controllers,
        zoom: camera.zoom,
        geometries: gl.info.memory.geometries,
        textures: gl.info.memory.textures,
        distance: Math.hypot(x - rig.x, y - TARGET_HEIGHT, z - rig.z),
      };
    };
    return () => {
      delete probe.roomProbe;
    };
  }, [camera, gl, rig]);
  return null;
}
