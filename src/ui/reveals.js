import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

/**
 * Text splitting + scroll reveals.
 * - Headings: char-split once at init (tiny DOM cost), played once per
 *   section via ScrollTrigger with `once: true` so nothing lingers.
 * - Blocks: opacity + translateY only (composite-thread friendly).
 */
export function splitChars(el) {
  if (el.dataset.splitDone) return [...el.querySelectorAll('.char')];
  const text = el.textContent;
  el.textContent = '';
  el.setAttribute('aria-label', text.trim());
  const frag = document.createDocumentFragment();
  for (const ch of text) {
    if (ch === ' ') { frag.appendChild(document.createTextNode(' ')); continue; }
    const span = document.createElement('span');
    span.className = 'char';
    span.textContent = ch;
    span.setAttribute('aria-hidden', 'true');
    frag.appendChild(span);
  }
  el.appendChild(frag);
  el.dataset.splitDone = '1';
  return [...el.querySelectorAll('.char')];
}

export function initReveals(perf) {
  const reduced = perf.reducedMotion;

  // Section headings: slide chars up on first scroll into view.
  document.querySelectorAll('[data-split]').forEach((el) => {
    const chars = splitChars(el);
    if (reduced) return;
    const isHeroTitle = !!el.closest('.hero');
    if (isHeroTitle) return; // handled by the intro timeline
    gsap.from(chars, {
      yPercent: 112,
      duration: 0.7,
      ease: 'power3.out',
      stagger: 0.022,
      scrollTrigger: { trigger: el, start: 'top 88%', once: true },
    });
  });

  // Generic block reveals — played exactly once each.
  gsap.utils.toArray('[data-reveal]').forEach((el) => {
    if (reduced) return;
    gsap.fromTo(el,
      { y: 36, autoAlpha: 0 },
      {
        y: 0, autoAlpha: 1,
        duration: 0.85,
        ease: 'power3.out',
        scrollTrigger: { trigger: el, start: 'top 88%', once: true },
        onComplete() { gsap.set(el, { clearProps: 'will-change' }); },
      });
  });

  // Run the marquee's frame loop only while it is near the viewport.
  const track = document.getElementById('marquee-track');
  if (track && !reduced) {
    const marquee = track.parentElement;
    const dup = track.querySelector('span');
    if (dup) track.appendChild(dup.cloneNode(true)); // seamless loop needs 2x
    track.style.animation = 'none';
    let offset = 0;
    let last = 0;
    let segmentWidth = dup?.getBoundingClientRect().width ?? 0;
    let frameId = 0;
    let running = false;

    const step = (now) => {
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      offset -= dt * 62; // px per second — time based, refresh-rate agnostic
      if (segmentWidth > 0 && -offset >= segmentWidth) offset += segmentWidth;
      track.style.transform = `translate3d(${offset}px,0,0)`;
      if (running) frameId = requestAnimationFrame(step);
    };

    const start = () => {
      if (running) return;
      running = true;
      last = performance.now();
      frameId = requestAnimationFrame(step);
    };
    const stop = () => {
      running = false;
      if (frameId) cancelAnimationFrame(frameId);
      frameId = 0;
    };

    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) start();
      else stop();
    }, { rootMargin: '10%' });
    observer.observe(marquee);

    if (dup && 'ResizeObserver' in window) {
      new ResizeObserver(() => { segmentWidth = dup.getBoundingClientRect().width; }).observe(dup);
    }
  }
}

/** Intro: runs once after the preloader lifts. */
export function playIntro() {
  const tl = gsap.timeline({ defaults: { ease: 'power3.out' } });
  const heroChars = [];
  document.querySelectorAll('.hero__title [data-split]').forEach((el) => {
    heroChars.push(...splitChars(el));
  });
  gsap.set('[data-intro]', { autoAlpha: 0, y: 24 });
  gsap.set(heroChars, { yPercent: 112 });

  tl.to(heroChars, { yPercent: 0, duration: 0.9, stagger: 0.028 }, 0.05)
    .to('[data-intro]', { autoAlpha: 1, y: 0, duration: 0.8, stagger: 0.09 }, 0.35)
    .add(() => gsap.set('[data-intro], .hero__title .char', { clearProps: 'will-change' }));
  return tl;
}
