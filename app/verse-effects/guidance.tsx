'use client';

import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import './experience.css';

export const QUALITY_KEY = 'bv-effects-quality';
export type GuidanceTarget = 'google' | 'details' | 'free-match' | 'join' | 'slot';
type Point = { x: number; y: number };
type Route = [Point, Point, Point, Point];

function point([a, b, c, d]: Route, t: number) {
  const u = 1 - t;
  return {
    x: u ** 3 * a.x + 3 * u ** 2 * t * b.x + 3 * u * t ** 2 * c.x + t ** 3 * d.x,
    y: u ** 3 * a.y + 3 * u ** 2 * t * b.y + 3 * u * t ** 2 * c.y + t ** 3 * d.y,
  };
}

function drawRoute(ctx: CanvasRenderingContext2D, route: Route, time: number, lite: boolean, extreme: boolean) {
  const [start, bend, approach, end] = route;
  ctx.beginPath();
  ctx.moveTo(start.x, start.y);
  ctx.bezierCurveTo(bend.x, bend.y, approach.x, approach.y, end.x, end.y);
  ctx.strokeStyle = 'rgba(47, 130, 237, .25)';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(112, 205, 255, .53)';
  ctx.lineWidth = .75;
  ctx.stroke();

  const packets = extreme ? 9 : lite ? 3 : 5;
  for (let i = 0; i < packets; i++) {
    const t = (time * .47 + i / packets) % 1;
    const tip = point(route, t);
    ctx.beginPath();
    for (let step = 0; step <= 12; step++) {
      const p = point(route, Math.max(0, t - .075 + step * .00625));
      if (!step) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = 'rgba(115, 221, 255, .77)';
    ctx.shadowColor = '#35aeff';
    ctx.shadowBlur = lite ? 4 : 10;
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#d1f4ff';
    ctx.beginPath();
    ctx.arc(tip.x, tip.y, 1.55, 0, Math.PI * 2);
    ctx.fill();
  }

  const tip = point(route, .87);
  const preTip = point(route, .85);
  const arrow = Math.atan2(tip.y - preTip.y, tip.x - preTip.x);
  ctx.beginPath();
  ctx.moveTo(tip.x - Math.cos(arrow - .55) * 8, tip.y - Math.sin(arrow - .55) * 8);
  ctx.lineTo(tip.x, tip.y);
  ctx.lineTo(tip.x - Math.cos(arrow + .55) * 8, tip.y - Math.sin(arrow + .55) * 8);
  ctx.strokeStyle = 'rgba(119, 217, 255, .66)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  for (let i = 0; i < (lite ? 2 : 4); i++) {
    const t = (.23 + i * .167 + Math.sin(time * .6 + i) * .05) % 1;
    const fork = point(route, t);
    const side = i % 2 ? 1 : -1;
    ctx.beginPath();
    ctx.moveTo(fork.x, fork.y);
    ctx.lineTo(fork.x + side * 8, fork.y + 4);
    ctx.lineTo(fork.x + side * 5, fork.y + 10);
    ctx.lineTo(fork.x + side * (14 + Math.sin(time * 3 + i) * 5), fork.y + 15);
    ctx.strokeStyle = `rgba(91, 190, 255, ${.15 + .12 * Math.sin(time * 3 + i)})`;
    ctx.stroke();
  }
}

export function EnergyGuide({ origin, target, lite, extreme = false }: {
  origin: RefObject<HTMLDivElement | null>;
  target: GuidanceTarget;
  lite: boolean;
  extreme?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const surface = canvas.current;
    const reactor = origin.current;
    if (!surface || !reactor) return;
    const ctx = surface.getContext('2d');
    if (!ctx) return;
    const root = document.querySelector('[data-verse-home]');
    const selector = `[data-verse-target="${target}"]`;
    let destination: HTMLElement | null = null;
    let route: Route | null = null;
    let width = 0, height = 0, frame = 0, previous = 0;

    const resize = new ResizeObserver(measure);
    function measure() {
      if (!surface || !reactor || !ctx) return;
      const next = root?.querySelector<HTMLElement>(selector) ?? null;
      if (destination !== next) {
        if (destination) { destination.classList.remove('verse-energized'); resize.unobserve(destination); }
        destination = next;
        if (next) { next.classList.add('verse-energized'); resize.observe(next); }
      }
      if (width !== window.innerWidth || height !== window.innerHeight) {
        width = window.innerWidth;
        height = window.innerHeight;
        const ratio = Math.min(window.devicePixelRatio || 1, lite ? 1 : 1.4);
        surface.width = Math.max(1, Math.round(width * ratio));
        surface.height = Math.max(1, Math.round(height * ratio));
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      }
      const from = reactor.getBoundingClientRect();
      const to = destination?.getBoundingClientRect();
      route = null;
      if (to && to.width > 0 && to.height > 0 && to.bottom > 52 && to.top < height && from.width > 0) {
        const x = Math.min(width - 17, Math.max(17, from.left + from.width * .51));
        const y = Math.min(height - 10, Math.max(10, from.top + from.height * .46));
        const dy = Math.min(height - 12, Math.max(56, to.top + to.height * .5));
        const left = to.left > 26 && (x < to.left + to.width * .52 || to.right > width - 28);
        const dx = left ? Math.max(5, to.left - 4) : Math.min(width - 5, to.right + 4);
        const approach = left ? Math.max(8, dx - 77) : Math.min(width - 8, dx + 77);
        route = [{ x, y }, { x: dx + (x - dx) * .63, y: y + (dy - y) * .6 }, { x: approach, y: dy }, { x: dx, y: dy }];
      }
      if (route) wake();
      else ctx.clearRect(0, 0, width, height);
    }

    function wake() {
      if (!frame && route && !document.hidden) frame = requestAnimationFrame(loop);
    }

    function loop(now: number) {
      frame = 0;
      if (!route || !ctx || document.hidden) return;
      if (now - previous >= (extreme ? 16 : lite ? 32 : 21)) {
        previous = now;
        ctx.clearRect(0, 0, width, height);
        drawRoute(ctx, route, now / 1000, lite, extreme);
      }
      wake();
    }

    resize.observe(reactor);
    if (root) resize.observe(root);
    const changes = new MutationObserver(measure);
    if (root) changes.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-verse-target'] });
    measure();
    window.addEventListener('resize', measure, { passive: true });
    window.addEventListener('scroll', measure, { passive: true });
    document.addEventListener('visibilitychange', wake);
    return () => {
      destination?.classList.remove('verse-energized');
      resize.disconnect();
      changes.disconnect();
      cancelAnimationFrame(frame);
      ctx.clearRect(0, 0, width, height);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [origin, target, lite, extreme]);

  return <canvas className="verse-guide" ref={canvas} aria-hidden="true" data-guidance={target} />;
}

export function SlotShockwave({ pulse }: { pulse: string }) {
  const [active, setActive] = useState(false);

  useEffect(() => {
    let enabled = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    try { enabled = enabled && localStorage.getItem(QUALITY_KEY) !== 'off'; } catch {}
    setActive(!!pulse && enabled);
    if (!pulse || !enabled) return;
    const stop = window.setTimeout(() => setActive(false), 1500);
    return () => window.clearTimeout(stop);
  }, [pulse]);

  if (!active) return null;
  return (
    <span key={pulse} className="verse-slot-wave" aria-hidden="true">
      <svg viewBox="0 0 510 172" preserveAspectRatio="none">
        <path d="M3 87 77 86l23-15 28 13 30-25 24 30 31-11 33 12 26-24 29 22 41-15 16 16 39-13 19 10h90" />
        <path d="M55 108l48-9 26 4 15-15m60 4 25 18 22-7 28 18m57-33 25-20 22 9 30-15" />
        <ellipse cx="255" cy="86" rx="173" ry="43" />
        <ellipse cx="255" cy="86" rx="205" ry="53" />
      </svg>
    </span>
  );
}
