import * as THREE from 'three';
import { HeroObject } from './heroObject.js';
import { Particles } from './particles.js';
import { createStudioEnvironment, createBrushedMetalMaps } from './studioEnv.js';

THREE.ColorManagement.enabled = true;

/**
 * Stage — Demand-Rendered WebGL Stage for the Hero Sculpture.
 *
 * Performance discipline:
 *  - Single forward pass (no shadow maps, no multi-pass transmission, no post-processing)
 *  - Demand-driven rAF: wakes immediately on pointer, touch, scroll, or resize,
 *    and sleeps cleanly at 0% GPU/CPU once settled at its resting pose
 *  - Hard pause when tab is hidden or hero is scrolled off-screen
 *  - Adaptive DPR and tier-scaled geometry via PerformanceManager
 */
export class Stage {
  #onResize;
  #onPointerMove;
  #onPointerDown;
  #onPointerUp;
  #onPointerLeave;
  #onTouchMove;
  #onTouchEnd;
  #onVisibility;
  #onBlur;
  #onFocus;
  #onContextLost;
  #onContextRestored;
  #onReducedMotion;
  #motionQuery;

  /**
   * @param {HTMLCanvasElement} canvas
   * @param {import('../core/perf.js').PerformanceManager} perf
   */
  constructor(canvas, perf) {
    if (!canvas) {
      throw new Error('Missing #gl canvas element.');
    }

    this.perf = perf;
    this.canvas = canvas;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: perf.tier !== 'low',
      alpha: true,
      stencil: false,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(perf.dpr);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(37, 1, 0.1, 40);
    this.camera.position.set(0, 0.1, 6.9);

    this.studioEnv = createStudioEnvironment(this.renderer, '#8b5cf6');
    this.scene.environment = this.studioEnv.envMap;
    this.brushedMaps = perf.tier === 'low'
      ? null
      : createBrushedMetalMaps(this.renderer.capabilities.getMaxAnisotropy());

    this.#setupLights();

    this.hero = new HeroObject(perf, 0x8b5cf6, this.brushedMaps);
    this.dust = new Particles(perf, 0x8b5cf6);
    this.scene.add(this.hero, this.dust);

    this.pointer = { x: 0, y: 0, tx: 0, ty: 0 };
    this._pointerActive = false;
    this.scroll = { p: 0, target: 0 };

    this.clock = new THREE.Clock();
    this.elapsed = 0;
    this._running = false;
    this._visible = true;
    this._pageVisible = !document.hidden;
    this._contextLost = false;
    this._rafId = 0;
    this._resizeQueued = false;
    this._baseCameraZ = 6.9;
    this._baseLookY = 0;

    this.onFirstFrame = null;
    this._firstFramePainted = false;

    this.#bindEvents();
    this.#resize();
  }

  /** Pre-compiles shaders asynchronously before the first render when supported. */
  async prepare() {
    if (typeof this.renderer.compileAsync === 'function') {
      try {
        await this.renderer.compileAsync(this.scene, this.camera);
      } catch {
        // Fallback to synchronous compile on first render
      }
    }
    this.requestRender();
  }

  /** Called by scroll handler with 0..1 progress of hero leaving viewport. */
  setScrollProgress(p) {
    if (Math.abs(this.scroll.target - p) > 1e-4) {
      this.scroll.target = p;
      this.requestRender();
    }
  }

  /** Wakes the demand-driven render loop if visible and active. */
  requestRender() {
    if (this._running || this._contextLost || !this._visible || !this._pageVisible) return;
    this._running = true;
    this.clock.start();
    this.clock.getDelta(); // discard idle sleep interval so dt starts fresh
    this._rafId = requestAnimationFrame(this.#tick);
  }

  start() {
    this.requestRender();
  }

  stop() {
    if (!this._running) return;
    this._running = false;
    cancelAnimationFrame(this._rafId);
  }

  setHeroVisible(visible) {
    this._visible = visible;
    this.canvas.classList.toggle('is-dimmed', !visible);
    if (visible) this.requestRender();
    else this.stop();
  }

  dispose() {
    this.stop();
    window.removeEventListener('resize', this.#onResize);
    window.removeEventListener('orientationchange', this.#onResize);
    window.removeEventListener('pointermove', this.#onPointerMove);
    window.removeEventListener('pointerdown', this.#onPointerDown);
    window.removeEventListener('pointerup', this.#onPointerUp);
    window.removeEventListener('pointercancel', this.#onPointerUp);
    document.removeEventListener('mouseleave', this.#onPointerLeave);
    window.removeEventListener('touchstart', this.#onTouchMove);
    window.removeEventListener('touchmove', this.#onTouchMove);
    window.removeEventListener('touchend', this.#onTouchEnd);
    window.removeEventListener('touchcancel', this.#onTouchEnd);
    document.removeEventListener('visibilitychange', this.#onVisibility);
    window.removeEventListener('blur', this.#onBlur);
    window.removeEventListener('focus', this.#onFocus);
    this.canvas.removeEventListener('webglcontextlost', this.#onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.#onContextRestored);
    this.#motionQuery?.removeEventListener?.('change', this.#onReducedMotion);
    this.io?.disconnect();

    this.hero.dispose();
    this.dust.dispose();
    this.studioEnv.dispose();
    this.brushedMaps?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss?.();
  }

  /* ------------------------------------------------------------ */

  #setupLights() {
    const keyLight = new THREE.DirectionalLight(0xf6f7ff, 2.45);
    keyLight.position.set(4.6, 6.4, 5.2);

    const rimLight = new THREE.DirectionalLight(0x8b5cf6, 1.9);
    rimLight.position.set(-5.2, 2.4, -4.6);

    const fillLight = new THREE.HemisphereLight(0xdce0f5, 0x161422, 0.45);

    this.pointerLight = new THREE.PointLight(0xc4b5fd, 1.7, 11, 1.8);
    this.pointerLight.position.set(1.2, 0.8, 3.6);

    this.scene.add(keyLight, rimLight, fillLight, this.pointerLight);
  }

  #setPointerNormalized(clientX, clientY) {
    const w = window.innerWidth || 1;
    const h = window.innerHeight || 1;
    this.pointer.tx = Math.max(-1, Math.min(1, (clientX / w) * 2 - 1));
    this.pointer.ty = Math.max(-1, Math.min(1, -((clientY / h) * 2 - 1)));
    this._pointerActive = true;
    this.requestRender();
  }

  #releasePointer() {
    if (!this._pointerActive) return;
    this._pointerActive = false;
    this.requestRender();
  }

  #bindEvents() {
    this.#onResize = () => {
      if (this._resizeQueued) return;
      this._resizeQueued = true;
      requestAnimationFrame(() => {
        this.#resize();
        this._resizeQueued = false;
        this.requestRender();
      });
    };

    this.#onPointerMove = (e) => {
      if (e.pointerType === 'touch') {
        if (this._pointerActive) this.#setPointerNormalized(e.clientX, e.clientY);
        return;
      }
      this.#setPointerNormalized(e.clientX, e.clientY);
    };

    this.#onPointerDown = (e) => {
      this.#setPointerNormalized(e.clientX, e.clientY);
    };

    this.#onPointerUp = (e) => {
      if (e.pointerType === 'touch') this.#releasePointer();
    };

    this.#onPointerLeave = () => {
      this.#releasePointer();
    };

    this.#onTouchMove = (e) => {
      const t = e.touches[0];
      if (!t) return;
      this.#setPointerNormalized(t.clientX, t.clientY);
    };

    this.#onTouchEnd = (e) => {
      if (!e.touches || e.touches.length === 0) {
        this.#releasePointer();
      }
    };

    this.#onVisibility = () => {
      this._pageVisible = !document.hidden;
      if (document.hidden) {
        this.#releasePointer();
        this.stop();
      } else {
        this.requestRender();
      }
    };

    this.#onBlur = () => {
      this.#releasePointer();
    };

    this.#onFocus = () => {
      if (document.hidden) return;
      this._pageVisible = true;
      this.requestRender();
    };

    this.#onContextLost = (e) => {
      e.preventDefault();
      this._contextLost = true;
      this.stop();
      document.documentElement.classList.add('no-webgl');
    };

    this.#onContextRestored = () => {
      this._contextLost = false;
      document.documentElement.classList.remove('no-webgl');
      this.requestRender();
    };

    this.#motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    this.#onReducedMotion = (e) => {
      this.perf.reducedMotion = e.matches;
      this.hero.reducedMotion = e.matches;
      this.dust.reducedMotion = e.matches;
      this.requestRender();
    };

    window.addEventListener('resize', this.#onResize, { passive: true });
    window.addEventListener('orientationchange', this.#onResize, { passive: true });
    window.addEventListener('pointermove', this.#onPointerMove, { passive: true });
    window.addEventListener('pointerdown', this.#onPointerDown, { passive: true });
    window.addEventListener('pointerup', this.#onPointerUp, { passive: true });
    window.addEventListener('pointercancel', this.#onPointerUp, { passive: true });
    document.addEventListener('mouseleave', this.#onPointerLeave, { passive: true });
    window.addEventListener('touchstart', this.#onTouchMove, { passive: true });
    window.addEventListener('touchmove', this.#onTouchMove, { passive: true });
    window.addEventListener('touchend', this.#onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', this.#onTouchEnd, { passive: true });
    document.addEventListener('visibilitychange', this.#onVisibility);
    window.addEventListener('blur', this.#onBlur);
    window.addEventListener('focus', this.#onFocus);
    this.canvas.addEventListener('webglcontextlost', this.#onContextLost);
    this.canvas.addEventListener('webglcontextrestored', this.#onContextRestored);
    this.#motionQuery?.addEventListener?.('change', this.#onReducedMotion);

    this.perf.onDprChange((dpr) => {
      this.renderer.setPixelRatio(dpr);
      this.dust.setPixelRatio(dpr);
      this.#resize();
      this.requestRender();
    });

    this.io = new IntersectionObserver(
      ([entry]) => this.setHeroVisible(entry.isIntersecting),
      { rootMargin: '35% 0px 35% 0px' },
    );
    const heroEl = document.querySelector('.hero');
    if (heroEl) this.io.observe(heroEl);
  }

  #resize() {
    const w = window.innerWidth || 1;
    const h = window.innerHeight || 1;
    const aspect = w / h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = aspect;

    const narrow = aspect < 0.9;
    this.hero.setLayout(narrow, aspect);

    if (narrow) {
      this._baseCameraZ = aspect < 0.62 ? 10.6 : 8.8;
      this._baseLookY = aspect < 0.65 ? 0.32 : 0.18;
    } else {
      this._baseCameraZ = 7.0;
      this._baseLookY = 0.04;
    }

    this.camera.position.z = this._baseCameraZ;
    this.camera.updateProjectionMatrix();
  }

  #tick = () => {
    if (!this._running) return;

    const dt = Math.min(this.clock.getDelta(), 0.08);
    this.perf.update(dt);
    this.elapsed += dt;

    const damp = (lambda) => 1 - Math.exp(-lambda * dt);
    const p = this.pointer;
    const targetX = this._pointerActive ? p.tx : 0;
    const targetY = this._pointerActive ? p.ty : 0;
    const pointerLambda = this._pointerActive ? 5.6 : 4.2;
    const pointerDamp = damp(pointerLambda);

    const dx = targetX - p.x;
    const dy = targetY - p.y;
    p.x += dx * pointerDamp;
    p.y += dy * pointerDamp;

    const ds = this.scroll.target - this.scroll.p;
    this.scroll.p += ds * damp(3.6);

    const t = this.elapsed;
    const sp = this.scroll.p;
    const inputScale = this.perf.reducedMotion ? 0.14 : 1;

    this.hero.setScrollProgress(sp);
    const heroMoving = this.hero.update(t ? dt : 0.016, p.x, p.y, damp(4.2));
    this.dust.update(t, dt, p.x, p.y);

    const anchorX = this.hero.anchorX;
    this.pointerLight.position.x = anchorX + p.x * 2.4 * inputScale;
    this.pointerLight.position.y = 0.6 + p.y * 1.8 * inputScale;

    this.dust.material.uniforms.uOpacity.value = 1 - sp * 0.55;

    this.camera.position.x = p.x * 0.28 * inputScale;
    this.camera.position.y = 0.1 + p.y * 0.18 * inputScale - sp * 1.85;
    this.camera.position.z = this._baseCameraZ - sp * 1.05;
    this.camera.lookAt(anchorX * 0.62, this._baseLookY - sp * 0.55, 0);

    this.renderer.render(this.scene, this.camera);

    if (!this._firstFramePainted) {
      this._firstFramePainted = true;
      this.canvas.classList.add('is-ready');
      document.documentElement.classList.add('webgl-ready');
      this.onFirstFrame?.();
      this.onFirstFrame = null;
    }

    // Demand-driven sleep: stop rAF once pointer, scroll, and sculpture settle.
    const stillAnimating =
      this._pointerActive ||
      heroMoving ||
      Math.abs(dx) > 0.0005 ||
      Math.abs(dy) > 0.0005 ||
      Math.abs(ds) > 0.0005;

    if (stillAnimating) {
      this._rafId = requestAnimationFrame(this.#tick);
    } else {
      p.x = targetX;
      p.y = targetY;
      this.scroll.p = this.scroll.target;
      this._running = false;
    }
  };
}
