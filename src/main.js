import '@fontsource-variable/space-grotesk';
import './styles/main.css';

import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

import { PerformanceManager } from './core/perf.js';
import { initScroll } from './core/scroll.js';
import { initCursor } from './core/cursor.js';
import { initNav } from './core/nav.js';
import { initReveals, playIntro } from './ui/reveals.js';
import { initWorkPreview } from './ui/workPreview.js';

gsap.registerPlugin(ScrollTrigger);

const boot = () => {
  const perf = new PerformanceManager();
  document.documentElement.dataset.tier = perf.tier;

  // --- Critical UI & Content First (3D stage is deferred) -----------------
  const canvas = document.getElementById('gl');
  let stage = null;
  let pendingScrollProgress = 0;
  let disposed = false;

  const progressTarget = {
    setScrollProgress: (p) => {
      pendingScrollProgress = p;
      stage?.setScrollProgress(p);
    },
  };

  const scroll = initScroll(perf, progressTarget);
  initNav({ ...scroll, perf });
  initCursor(perf);
  initReveals(perf);
  initWorkPreview(perf);

  window.__BOOTED__ = true;
  window.__APP__ = {
    perf,
    get stage() { return stage; },
    get info() {
      if (!stage) return { webgl: false, pending: true };
      const r = stage.renderer.info.render;
      return {
        webgl: true,
        calls: r.calls,
        triangles: r.triangles,
        tier: perf.tier,
        dpr: perf.dpr,
        fps: perf.fps,
      };
    },
  };

  // Lift the preloader immediately once critical UI & hero content are ready
  // so the user never waits on WebGL/Three.js initialization.
  const preloader = document.getElementById('preloader');
  if (preloader) preloader.remove();

  if (perf.reducedMotion) {
    gsap.set('[data-intro]', { clearProps: 'all' });
  } else {
    playIntro();
  }

  requestAnimationFrame(() => ScrollTrigger.refresh());
  document.fonts.ready.then(() => ScrollTrigger.refresh());

  // --- Deferred 3D Stage Initialization ----------------------------------
  const loadStage = async () => {
    if (disposed || !canvas) return;
    try {
      const [{ Stage }, { initDebugHud }] = await Promise.all([
        import('./three/stage.js'),
        import('./three/debugHud.js'),
      ]);
      if (disposed) return;

      stage = new Stage(canvas, perf);
      if (pendingScrollProgress > 0) {
        stage.setScrollProgress(pendingScrollProgress);
      }
      await stage.prepare();
      if (disposed) {
        stage.dispose();
        return;
      }
      initDebugHud(perf, stage.renderer);
      console.info(`[portfolio] 3D ready — tier=${perf.tier}, dpr=${perf.dpr}`);
    } catch (err) {
      console.warn('[portfolio] WebGL unavailable — using CSS hero fallback.', err);
      document.documentElement.classList.add('no-webgl');
      if (canvas) canvas.style.display = 'none';
    }
  };

  // Yield past first painted frame before downloading/initializing Three.js
  requestAnimationFrame(() => {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(() => loadStage(), { timeout: 120 });
    } else {
      setTimeout(loadStage, 16);
    }
  });

  window.addEventListener('pagehide', () => {
    disposed = true;
    stage?.dispose();
  }, { once: true });
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
