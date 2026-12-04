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

  // The loader follows app boot, font readiness, and the first painted frame.
  // WebGL and below-the-fold images stay outside this critical path.
  const preloader = document.getElementById('preloader');
  const count = document.getElementById('preloader-count');
  const bar = document.getElementById('preloader-bar');
  if (preloader) {
    let progress = 0;
    let target = 0.6;
    let lastFrame = performance.now();
    let frameId = 0;
    let finished = false;

    const renderProgress = () => {
      const pct = Math.round(progress * 100);
      if (count) count.textContent = String(pct).padStart(3, '0');
      if (bar) bar.style.transform = `scaleX(${progress})`;
    };

    const finish = () => {
      if (finished) return;
      finished = true;
      if (frameId) cancelAnimationFrame(frameId);
      progress = 1;
      renderProgress();
      preloader.classList.add('is-done');
      window.setTimeout(() => preloader.remove(), perf.reducedMotion ? 0 : 650);
      if (perf.reducedMotion) gsap.set('[data-intro]', { clearProps: 'all' });
      else playIntro();
      requestAnimationFrame(() => ScrollTrigger.refresh());
    };

    const animateProgress = (now) => {
      const dt = Math.min((now - lastFrame) / 1000, 0.1);
      lastFrame = now;
      progress += (target - progress) * (1 - Math.exp(-10 * dt));
      if (Math.abs(target - progress) < 0.001) progress = target;
      renderProgress();
      if (progress === target) {
        if (target === 1) finish();
        else frameId = 0;
        return;
      }
      frameId = requestAnimationFrame(animateProgress);
    };

    frameId = requestAnimationFrame(animateProgress);
    document.fonts.ready.then(() => {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        target = 1;
        if (perf.reducedMotion) {
          progress = 1;
          finish();
        } else if (!frameId) {
          lastFrame = performance.now();
          frameId = requestAnimationFrame(animateProgress);
        }
      }));
    });
    window.setTimeout(() => {
      if (!finished) {
        target = 1;
        progress = 1;
        finish();
      }
    }, 2600);
  } else if (perf.reducedMotion) {
    gsap.set('[data-intro]', { clearProps: 'all' });
  } else {
    playIntro();
  }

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
