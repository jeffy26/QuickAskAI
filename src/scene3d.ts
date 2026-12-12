import {
  CanvasTexture,
  Color,
  InstancedMesh,
  MeshBasicMaterial,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  SRGBColorSpace,
  DoubleSide,
  WebGLRenderer,
} from "three";
import type { particleMotion } from "./sceneParticles";

export function createParticleRenderer(
  host: HTMLElement,
  art: HTMLCanvasElement,
  particles: ReturnType<typeof particleMotion>["particles"],
) {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("webgl2", {
    alpha: true,
    powerPreference: "low-power",
  });
  if (!context) return;
  const renderer = new WebGLRenderer({ canvas, context, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const world = new Scene();
  const camera = new PerspectiveCamera(50, 1, 1, 10000);
  const texture = new CanvasTexture(art);
  texture.colorSpace = SRGBColorSpace;
  const material = new MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    opacity: 0.92,
  });
  const mesh = new InstancedMesh(
    new PlaneGeometry(),
    material,
    particles.length,
  );
  mesh.frustumCulled = false;
  particles.forEach((p, i) => mesh.setColorAt(i, new Color(p.color)));
  world.add(mesh);
  const transform = new Object3D();
  const distance = 0.5 / Math.tan((camera.fov * Math.PI) / 360);
  let lastWidth = 0,
    lastHeight = 0;
  host.append(canvas);
  return {
    draw(width: number, height: number) {
      if (context.isContextLost()) return false;
      if (width !== lastWidth || height !== lastHeight) {
        lastWidth = width;
        lastHeight = height;
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        renderer.setSize(width, height);
      }
      particles.forEach((p, i) => {
        transform.position.set(
          (p.x - width / 2) * p.z,
          (height / 2 - p.y) * p.z,
          -height * distance * p.z,
        );
        transform.rotation.set(p.tilt, p.tilt * 0.55, p.angle);
        transform.scale.setScalar(p.size);
        transform.updateMatrix();
        mesh.setMatrixAt(i, transform.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      renderer.render(world, camera);
      return true;
    },
    dispose() {
      mesh.geometry.dispose();
      mesh.dispose();
      material.dispose();
      texture.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
