import * as THREE from 'three';

/**
 * Procedural Studio Environment & Brushed-Metal Micro-Surface Maps.
 *
 * Draws an art-directed studio light-room onto an equirectangular 2D canvas
 * (overhead/key softbox strips, dark studio enclosure, subtle violet rim strip,
 * cool slate lower bounce) and pre-filters it via PMREMGenerator.
 * Avoids building/rendering a temporary 3D scene so init stays lightweight.
 */

/**
 * @param {THREE.WebGLRenderer} renderer
 * @param {string} accentCss
 * @returns {{ envMap: THREE.Texture, dispose: () => void }}
 */
export function createStudioEnvironment(renderer, accentCss = '#8b5cf6') {
  const w = 256;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  // Deep matte studio vertical gradient (dark ceiling -> subtle horizon -> slate bounce)
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0.0, '#10121a');
  bg.addColorStop(0.45, '#0b0c12');
  bg.addColorStop(0.75, '#191b28');
  bg.addColorStop(1.0, '#2c3044');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Soft overhead primary studio softbox band (drives linear chrome highlights)
  const topBox = ctx.createLinearGradient(0, 4, 0, 38);
  topBox.addColorStop(0, 'rgba(248, 250, 255, 0)');
  topBox.addColorStop(0.45, 'rgba(255, 255, 255, 1)');
  topBox.addColorStop(1, 'rgba(248, 250, 255, 0)');
  ctx.fillStyle = topBox;
  ctx.fillRect(24, 4, 208, 34);

  // Crisp studio specular strip (upper-left) for sharp metallic edge glints
  const glint = ctx.createLinearGradient(28, 18, 44, 72);
  glint.addColorStop(0, '#ffffff');
  glint.addColorStop(1, 'rgba(255, 255, 255, 0.08)');
  ctx.fillStyle = glint;
  ctx.fillRect(28, 18, 14, 56);

  // Right-side cool-white key softbox
  const key = ctx.createRadialGradient(196, 52, 2, 196, 52, 42);
  key.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
  key.addColorStop(0.55, 'rgba(226, 232, 248, 0.35)');
  key.addColorStop(1, 'rgba(226, 232, 248, 0)');
  ctx.fillStyle = key;
  ctx.fillRect(150, 10, 92, 84);

  // Back-left controlled violet rim strip (matches ABHI543 accent)
  const rim = ctx.createRadialGradient(78, 56, 2, 78, 56, 38);
  rim.addColorStop(0, accentCss);
  rim.addColorStop(0.45, 'rgba(139, 92, 246, 0.42)');
  rim.addColorStop(1, 'rgba(139, 92, 246, 0)');
  ctx.fillStyle = rim;
  ctx.fillRect(38, 16, 80, 80);

  // Subtle cool-lavender top-back kicker
  const kicker = ctx.createRadialGradient(132, 26, 2, 132, 26, 30);
  kicker.addColorStop(0, 'rgba(167, 139, 250, 0.72)');
  kicker.addColorStop(1, 'rgba(167, 139, 250, 0)');
  ctx.fillStyle = kicker;
  ctx.fillRect(100, 0, 64, 56);

  const equirect = new THREE.CanvasTexture(canvas);
  equirect.mapping = THREE.EquirectangularReflectionMapping;
  equirect.colorSpace = THREE.SRGBColorSpace;
  equirect.needsUpdate = true;

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const rt = pmrem.fromEquirectangular(equirect);

  equirect.dispose();
  pmrem.dispose();

  return {
    envMap: rt.texture,
    dispose: () => rt.dispose(),
  };
}

/**
 * Generates lightweight deterministic brushed-metal roughness & bump maps (128x128).
 *
 * @param {number} maxAnisotropy
 * @returns {{ roughnessMap: THREE.CanvasTexture, bumpMap: THREE.CanvasTexture, dispose: () => void }}
 */
export function createBrushedMetalMaps(maxAnisotropy = 4) {
  const size = 128;
  const roughCanvas = document.createElement('canvas');
  const bumpCanvas = document.createElement('canvas');
  roughCanvas.width = roughCanvas.height = size;
  bumpCanvas.width = bumpCanvas.height = size;

  const rCtx = roughCanvas.getContext('2d');
  const bCtx = bumpCanvas.getContext('2d');

  rCtx.fillStyle = 'rgb(168,168,168)';
  rCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = 'rgb(128,128,128)';
  bCtx.fillRect(0, 0, size, size);

  let seed = 54321;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let y = 0; y < size; y++) {
    const band = Math.sin(y * 0.65) * 9 + (rand() - 0.5) * 28;
    const rv = Math.max(96, Math.min(232, Math.round(166 + band)));
    const bv = Math.max(72, Math.min(184, Math.round(128 + band * 0.9)));
    rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
    rCtx.fillRect(0, y, size, 1);
    bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    bCtx.fillRect(0, y, size, 1);
  }

  for (let i = 0; i < 240; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 12 + rand() * 52;
    const delta = (rand() - 0.5) * 42;
    const rv = Math.max(88, Math.min(242, Math.round(168 + delta)));
    const bv = Math.max(64, Math.min(192, Math.round(128 + delta)));
    rCtx.fillStyle = `rgba(${rv},${rv},${rv},0.42)`;
    rCtx.fillRect(x, y, w, 1);
    bCtx.fillStyle = `rgba(${bv},${bv},${bv},0.45)`;
    bCtx.fillRect(x, y, w, 1);
  }

  const aniso = Math.min(4, Math.max(1, maxAnisotropy));
  const toTex = (canvas) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 2);
    tex.anisotropy = aniso;
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  const roughnessMap = toTex(roughCanvas);
  const bumpMap = toTex(bumpCanvas);

  return {
    roughnessMap,
    bumpMap,
    dispose: () => {
      roughnessMap.dispose();
      bumpMap.dispose();
    },
  };
}
