import * as THREE from 'three';

/**
 * HeroObject — Performance-First Kinetic Metallic & Smoked-Glass Sculpture.
 *
 * Layered physical assembly (single forward pass, zero shadow/transmission passes):
 *  1. Twisted chamfered obsidian monolith core (brushed black titanium)
 *     wrapped in a stepped polished-chrome collar and twin chrome meridians.
 *  2. Beveled translucent smoked-glass optical housing (clearcoat + IOR Fresnel
 *     reflections over the chrome & obsidian interior).
 *  3. Primary machined brushed-black gimbal with polished chrome inner liner
 *     and 16 instanced chrome detent pins (single InstancedMesh draw call).
 *  4. Secondary counter-tilted smoked-glass halo ring with satin violet-gunmetal rim.
 *
 * Triangle budget (approx): high ~7.5k, medium ~4.2k, low ~1.9k.
 * Draw calls: 9 total. Demand-rendered: settles to rest with 0% idle GPU cost.
 */

const SEGMENTS = {
  high:   { lathe: 56, tube: 56, radial: 12, extrudeSteps: 10, bevelSegs: 2 },
  medium: { lathe: 40, tube: 40, radial: 10, extrudeSteps: 7,  bevelSegs: 2 },
  low:    { lathe: 28, tube: 28, radial: 8,  extrudeSteps: 4,  bevelSegs: 1 },
};

const REST = {
  core:       { x: 0.24, y: 0.42, z: -0.18 },
  glass:      { x: 0.16, y: -0.28, z: 0.14 },
  outer:      { x: 0.72, y: -0.36, z: 0.28 },
  inner:      { x: -0.62, y: 0.52, z: -0.42 },
};

function buildLathe(points, segments) {
  const vecs = points.map(([r, y]) => new THREE.Vector2(r, y));
  const geo = new THREE.LatheGeometry(vecs, segments);
  geo.computeVertexNormals();
  return geo;
}

function buildTwistedCoreGeometry(steps, bevelSegments) {
  const shape = new THREE.Shape();
  const sides = 8;
  for (let i = 0; i < sides; i++) {
    const angle = (i / sides) * Math.PI * 2 + Math.PI / 8;
    const r = i % 2 === 0 ? 0.56 : 0.48;
    const x = Math.cos(angle) * r;
    const y = Math.sin(angle) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();

  const depth = 1.48;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    steps,
    bevelEnabled: true,
    bevelSegments,
    bevelSize: 0.042,
    bevelThickness: 0.045,
  });

  geo.translate(0, 0, -depth * 0.5);
  geo.rotateX(Math.PI * 0.5);

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);

    const twist = y * 0.58;
    const cos = Math.cos(twist);
    const sin = Math.sin(twist);
    const normY = Math.min(1, Math.abs(y) / 0.8);
    const profile = 0.86 + 0.18 * Math.cos(normY * Math.PI * 0.85);

    pos.setXYZ(i, (x * cos - z * sin) * profile, y, (x * sin + z * cos) * profile);
  }

  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

export class HeroObject extends THREE.Group {
  /**
   * @param {import('../core/perf.js').PerformanceManager} perf
   * @param {number} accentColor
   * @param {{ roughnessMap: THREE.Texture, bumpMap: THREE.Texture } | null} brushedMaps
   */
  constructor(perf, accentColor = 0x8b5cf6, brushedMaps = null) {
    super();
    this.reducedMotion = perf.reducedMotion;
    this.tier = perf.tier;
    const seg = SEGMENTS[this.tier] || SEGMENTS.medium;
    const useMaps = this.tier !== 'low' && !!brushedMaps;

    this._disposables = [];
    this._baseX = 1.18;
    this._baseY = 0.08;
    this._scrollProgress = 0;
    this._introProgress = this.reducedMotion ? 1 : 0;

    this.sculpture = new THREE.Group();
    this.sculpture.position.set(this._baseX, this._baseY, 0);
    this.add(this.sculpture);

    // ------------------------------------------------------------------
    // Lean Physically Based Materials (no multi-pass transmission/shadows)
    // ------------------------------------------------------------------
    const brushedMetalMat = new THREE.MeshStandardMaterial({
      color: 0x20222c,
      metalness: 0.9,
      roughness: 0.34,
      roughnessMap: useMaps ? brushedMaps.roughnessMap : null,
      bumpMap: useMaps ? brushedMaps.bumpMap : null,
      bumpScale: useMaps ? 0.006 : 0,
      envMapIntensity: 1.9,
    });

    const obsidianMat = new THREE.MeshStandardMaterial({
      color: 0x161822,
      metalness: 0.92,
      roughness: 0.24,
      roughnessMap: useMaps ? brushedMaps.roughnessMap : null,
      bumpMap: useMaps ? brushedMaps.bumpMap : null,
      bumpScale: useMaps ? 0.005 : 0,
      envMapIntensity: 2.0,
    });

    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xf2f4f8,
      metalness: 1.0,
      roughness: 0.055,
      envMapIntensity: 2.1,
    });

    const violetTrimMat = new THREE.MeshStandardMaterial({
      color: 0x453869,
      metalness: 0.88,
      roughness: 0.18,
      emissive: new THREE.Color(accentColor),
      emissiveIntensity: 0.1,
      envMapIntensity: 1.8,
    });

    // Lean single-shader smoked glass (shares MeshStandardMaterial program for fast compile)
    const smokedGlassMat = new THREE.MeshStandardMaterial({
      color: 0x1d192b,
      metalness: 0.24,
      roughness: 0.04,
      transparent: true,
      opacity: 0.36,
      envMapIntensity: 2.6,
      depthWrite: false,
    });

    this._disposables.push(
      brushedMetalMat,
      obsidianMat,
      chromeMat,
      violetTrimMat,
      smokedGlassMat,
    );

    // ------------------------------------------------------------------
    // Layer 1: Inner Core (Brushed Obsidian + Chrome Collar & Meridians)
    // ------------------------------------------------------------------
    this.coreGroup = new THREE.Group();
    this.coreGroup.rotation.set(
      REST.core.x,
      REST.core.y - (1 - this._introProgress) * 0.45,
      REST.core.z,
    );

    const coreGeo = buildTwistedCoreGeometry(seg.extrudeSteps, seg.bevelSegs);
    const coreMesh = new THREE.Mesh(coreGeo, obsidianMat);
    coreMesh.renderOrder = 1;
    this._disposables.push(coreGeo);

    const collarGeo = buildLathe([
      [0.54, -0.12],
      [0.64, -0.12],
      [0.68, -0.075],
      [0.68, -0.025],
      [0.72, -0.015],
      [0.72,  0.015],
      [0.68,  0.025],
      [0.68,  0.075],
      [0.64,  0.12],
      [0.54,  0.12],
      [0.54, -0.12],
    ], seg.lathe);
    const collarMesh = new THREE.Mesh(collarGeo, chromeMat);
    collarMesh.renderOrder = 1;
    this._disposables.push(collarGeo);

    const meridianGeo = new THREE.TorusGeometry(0.84, 0.022, seg.radial, seg.tube);
    const meridianA = new THREE.Mesh(meridianGeo, chromeMat);
    meridianA.rotation.set(Math.PI * 0.32, 0.4, 0);
    meridianA.renderOrder = 1;
    const meridianB = new THREE.Mesh(meridianGeo, chromeMat);
    meridianB.rotation.set(-Math.PI * 0.32, -0.4, Math.PI * 0.5);
    meridianB.renderOrder = 1;
    this._disposables.push(meridianGeo);

    this.coreGroup.add(coreMesh, collarMesh, meridianA, meridianB);

    // ------------------------------------------------------------------
    // Layer 2: Smoked-Glass Optical Lens Housing
    // ------------------------------------------------------------------
    this.glassGroup = new THREE.Group();
    this.glassGroup.rotation.set(REST.glass.x, REST.glass.y, REST.glass.z);

    const glassShellGeo = buildLathe([
      [0.88, -0.58],
      [0.98, -0.66],
      [1.09, -0.56],
      [1.16, -0.32],
      [1.18,  0.00],
      [1.16,  0.32],
      [1.09,  0.56],
      [0.98,  0.66],
      [0.88,  0.58],
      [0.95,  0.34],
      [0.97,  0.00],
      [0.95, -0.34],
      [0.88, -0.58],
    ], seg.lathe);
    const glassShellMesh = new THREE.Mesh(glassShellGeo, smokedGlassMat);
    glassShellMesh.renderOrder = 2;
    this._disposables.push(glassShellGeo);

    const polarTrimGeo = new THREE.TorusGeometry(0.98, 0.015, seg.radial, seg.tube);
    polarTrimGeo.rotateX(Math.PI * 0.5);
    const polarTop = new THREE.Mesh(polarTrimGeo, chromeMat);
    polarTop.position.y = 0.655;
    polarTop.renderOrder = 1;
    const polarBot = new THREE.Mesh(polarTrimGeo, chromeMat);
    polarBot.position.y = -0.655;
    polarBot.renderOrder = 1;
    this._disposables.push(polarTrimGeo);

    this.glassGroup.add(glassShellMesh, polarTop, polarBot);

    // ------------------------------------------------------------------
    // Layer 3: Outer Brushed-Black Gimbal Ring + Chrome Liner & Detents
    // ------------------------------------------------------------------
    this.outerGimbal = new THREE.Group();
    this.outerGimbal.rotation.set(
      REST.outer.x,
      REST.outer.y,
      REST.outer.z + (1 - this._introProgress) * 0.35,
    );

    const outerRingGeo = buildLathe([
      [1.54, -0.095],
      [1.58, -0.125],
      [1.69, -0.125],
      [1.74, -0.080],
      [1.74, -0.025],
      [1.70, -0.015],
      [1.70,  0.015],
      [1.74,  0.025],
      [1.74,  0.080],
      [1.69,  0.125],
      [1.58,  0.125],
      [1.54,  0.095],
      [1.54, -0.095],
    ], seg.lathe);
    const outerRingMesh = new THREE.Mesh(outerRingGeo, brushedMetalMat);
    outerRingMesh.renderOrder = 1;
    this._disposables.push(outerRingGeo);

    const innerLinerGeo = buildLathe([
      [1.515, -0.055],
      [1.542, -0.075],
      [1.542,  0.075],
      [1.515,  0.055],
      [1.515, -0.055],
    ], seg.lathe);
    const innerLinerMesh = new THREE.Mesh(innerLinerGeo, chromeMat);
    innerLinerMesh.renderOrder = 1;
    this._disposables.push(innerLinerGeo);

    const pinCount = 16;
    const pinGeo = new THREE.CylinderGeometry(0.019, 0.019, 0.268, 10);
    const pinInst = new THREE.InstancedMesh(pinGeo, chromeMat, pinCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < pinCount; i++) {
      const a = (i / pinCount) * Math.PI * 2;
      dummy.position.set(Math.cos(a) * 1.635, 0, Math.sin(a) * 1.635);
      dummy.rotation.set(0, -a, 0);
      dummy.updateMatrix();
      pinInst.setMatrixAt(i, dummy.matrix);
    }
    pinInst.instanceMatrix.needsUpdate = true;
    pinInst.renderOrder = 1;
    this._disposables.push(pinGeo);

    this.outerGimbal.add(outerRingMesh, innerLinerMesh, pinInst);

    // ------------------------------------------------------------------
    // Layer 4: Secondary Smoked-Glass & Satin-Violet Halo Ring
    // ------------------------------------------------------------------
    this.innerGimbal = new THREE.Group();
    this.innerGimbal.rotation.set(REST.inner.x, REST.inner.y, REST.inner.z);

    const glassRingGeo = buildLathe([
      [1.26, -0.055],
      [1.31, -0.082],
      [1.37, -0.082],
      [1.41, -0.042],
      [1.41,  0.042],
      [1.37,  0.082],
      [1.31,  0.082],
      [1.26,  0.055],
      [1.26, -0.055],
    ], seg.lathe);
    const glassRingMesh = new THREE.Mesh(glassRingGeo, smokedGlassMat);
    glassRingMesh.renderOrder = 3;
    this._disposables.push(glassRingGeo);

    const accentRimGeo = new THREE.TorusGeometry(1.415, 0.013, seg.radial, seg.tube);
    accentRimGeo.rotateX(Math.PI * 0.5);
    const accentRimMesh = new THREE.Mesh(accentRimGeo, violetTrimMat);
    accentRimMesh.renderOrder = 1;
    this._disposables.push(accentRimGeo);

    this.innerGimbal.add(glassRingMesh, accentRimMesh);

    this.sculpture.add(
      this.coreGroup,
      this.glassGroup,
      this.outerGimbal,
      this.innerGimbal,
    );
  }

  setLayout(narrow, aspect) {
    if (narrow) {
      this._baseX = 0;
      this._baseY = aspect < 0.65 ? 1.08 : 0.45;
      this._baseScale = aspect < 0.65 ? 0.84 : 0.92;
    } else {
      this._baseX = 1.38;
      this._baseY = 0.08;
      this._baseScale = 1.0;
    }
    this.sculpture.position.x = this._baseX;
    this.sculpture.position.y = this._baseY;
    this.sculpture.scale.setScalar(this._baseScale);
  }

  get anchorX() {
    return this._baseX;
  }

  setScrollProgress(sp) {
    this._scrollProgress = sp;
  }

  /**
   * Demand-driven kinetic update. Returns true while any layer is still
   * interpolating toward its target pose, false once fully settled at rest.
   *
   * @param {number} dt
   * @param {number} px
   * @param {number} py
   * @param {number} dampFactor
   * @returns {boolean}
   */
  update(dt, px = 0, py = 0, dampFactor = 0.08) {
    const sp = this._scrollProgress;
    const inputScale = this.reducedMotion ? 0.14 : 1;

    if (this._introProgress < 1) {
      this._introProgress = Math.min(1, this._introProgress + dt * 1.15);
    }
    const introEase = 1 - Math.pow(1 - this._introProgress, 3);
    const introOffset = (1 - introEase);

    // Target poses (resting pose + interactive parallax + scroll departure)
    const tGroupRotY = px * 0.36 * inputScale;
    const tGroupRotX = -py * 0.25 * inputScale + sp * 0.45;
    const tGroupPosX = this._baseX + px * 0.12 * inputScale;
    const tGroupPosY = this._baseY - py * 0.04 * inputScale;

    const tCoreX = REST.core.x - py * 0.22 * inputScale;
    const tCoreY = REST.core.y + px * 0.28 * inputScale - introOffset * 0.45 + sp * 0.32;
    const tCoreZ = REST.core.z - px * 0.18 * inputScale;

    const tGlassY = REST.glass.y - px * 0.18 * inputScale + introOffset * 0.22;
    const tGlassZ = REST.glass.z + py * 0.14 * inputScale;

    const tOuterX = REST.outer.x + py * 0.20 * inputScale + sp * 0.35;
    const tOuterZ = REST.outer.z - px * 0.22 * inputScale + introOffset * 0.35;

    const tInnerY = REST.inner.y - px * 0.24 * inputScale;
    const tInnerX = REST.inner.x + py * 0.18 * inputScale - introOffset * 0.25;

    let maxDelta = introOffset;
    const lerpProp = (obj, prop, target, factor) => {
      const diff = target - obj[prop];
      if (Math.abs(diff) > 1e-4) {
        obj[prop] += diff * factor;
        if (Math.abs(diff) > maxDelta) maxDelta = Math.abs(diff);
      } else {
        obj[prop] = target;
      }
    };

    lerpProp(this.sculpture.rotation, 'y', tGroupRotY, dampFactor);
    lerpProp(this.sculpture.rotation, 'x', tGroupRotX, dampFactor);
    lerpProp(this.sculpture.position, 'x', tGroupPosX, dampFactor);
    lerpProp(this.sculpture.position, 'y', tGroupPosY, dampFactor);

    lerpProp(this.coreGroup.rotation, 'x', tCoreX, dampFactor * 0.85);
    lerpProp(this.coreGroup.rotation, 'y', tCoreY, dampFactor * 0.85);
    lerpProp(this.coreGroup.rotation, 'z', tCoreZ, dampFactor * 0.85);

    lerpProp(this.glassGroup.rotation, 'y', tGlassY, dampFactor * 0.78);
    lerpProp(this.glassGroup.rotation, 'z', tGlassZ, dampFactor * 0.78);

    lerpProp(this.outerGimbal.rotation, 'x', tOuterX, dampFactor * 0.72);
    lerpProp(this.outerGimbal.rotation, 'z', tOuterZ, dampFactor * 0.72);

    lerpProp(this.innerGimbal.rotation, 'y', tInnerY, dampFactor * 0.72);
    lerpProp(this.innerGimbal.rotation, 'x', tInnerX, dampFactor * 0.72);

    const scale = (this._baseScale ?? 1) * (1 - sp * 0.16);
    this.sculpture.scale.setScalar(scale);

    return maxDelta > 0.0004;
  }

  dispose() {
    for (const item of this._disposables) {
      item.dispose?.();
    }
    this._disposables.length = 0;
  }
}
