'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { QUALITY, readQuality, type RenderTier } from './quality';
import './experience.css';

export type GuidanceTarget = 'nav-home' | 'nav-leaderboard' | 'nav-profile' | 'nav-tournaments' | 'nav-updates' | 'nav-lobby' |
  'google' | 'name' | 'uid' | 'free-match' | 'join' | 'slot' | 'seat' | 'confirm-slot' | 'balance' | 'announcement' |
  'graphics' | 'zero-cost' | 'save-profile' | 'assistant-registration' | 'wallet' | 'identity' | 'achievements' | 'reactors' | 'hall' | 'squad' | 'calendar' | 'notifications' | 'confirmed-seat';

type Point = { x: number; y: number };
type Route = [Point, Point, Point, Point];

function point([a, b, c, d]: Route, t: number): Point {
  const u = 1 - t;
  return {
    x: u ** 3 * a.x + 3 * u ** 2 * t * b.x + 3 * u * t ** 2 * c.x + t ** 3 * d.x,
    y: u ** 3 * a.y + 3 * u ** 2 * t * b.y + 3 * u * t ** 2 * c.y + t ** 3 * d.y,
  };
}

function drawRoute(ctx: CanvasRenderingContext2D, route: Route, time: number, tier: RenderTier) {
  const [start, bend, approach, end] = route;
  const { packets, guideForks, waves } = QUALITY[tier];
  ctx.beginPath();
  ctx.moveTo(start.x, start.y);
  ctx.bezierCurveTo(bend.x, bend.y, approach.x, approach.y, end.x, end.y);
  ctx.strokeStyle = 'rgba(32, 119, 250, .21)';
  ctx.lineWidth = 9;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(84, 190, 255, .5)';
  ctx.lineWidth = 2.6;
  ctx.stroke();

  // The current jitters within the same curved conduit.
  ctx.beginPath();
  ctx.moveTo(start.x, start.y);
  for (let i = 1; i <= 34; i++) {
    const t = i / 34;
    const p = point(route, t);
    const jitter = Math.sin(Math.PI * t) * 2.7;
    ctx.lineTo(p.x + Math.cos(i * 7.4 - time * 7) * jitter, p.y + Math.sin(i * 5.9 + time * 8) * jitter);
  }
  ctx.strokeStyle = '#76d7ffb3';
  ctx.lineWidth = 1;
  ctx.stroke();

  for (let i = 0; i < packets; i++) {
    const t = (time * .37 + i / packets) % 1;
    const tip = point(route, t);
    const tail = point(route, Math.max(0, t - .067));
    const glow = ctx.createLinearGradient(tail.x, tail.y, tip.x, tip.y);
    glow.addColorStop(0, '#147cfe00');
    glow.addColorStop(.75, '#60caffb8');
    glow.addColorStop(1, '#e6faff');
    ctx.beginPath();
    ctx.moveTo(tail.x, tail.y);
    for (let step = 1; step <= 7; step++) {
      const p = point(route, Math.max(0, t - .067 + step * .067 / 7));
      ctx.lineTo(p.x, p.y);
    }
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = glow;
    ctx.stroke();
    ctx.fillStyle = '#e6faff';
    ctx.beginPath();
    ctx.arc(tip.x, tip.y, 1.45, 0, Math.PI * 2);
    ctx.fill();
  }

  for (let i = 0; i < waves; i++) {
    const t = .18 + ((time * .21 + i / waves) % 1) * .75;
    const tip = point(route, t);
    const rear = point(route, t - .02);
    const angle = Math.atan2(tip.y - rear.y, tip.x - rear.x);
    ctx.beginPath();
    ctx.moveTo(tip.x - Math.cos(angle - .55) * 8, tip.y - Math.sin(angle - .55) * 8);
    ctx.lineTo(tip.x, tip.y);
    ctx.lineTo(tip.x - Math.cos(angle + .55) * 8, tip.y - Math.sin(angle + .55) * 8);
    ctx.strokeStyle = '#9ce5ffbc';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  for (let i = 0; i < guideForks; i++) {
    const t = .13 + i / guideForks * .74 + Math.sin(time + i) * .035;
    const fork = point(route, t);
    const side = i % 2 ? 1 : -1;
    ctx.beginPath();
    ctx.moveTo(fork.x, fork.y);
    ctx.lineTo(fork.x + side * 8, fork.y + 4);
    ctx.lineTo(fork.x + side * 5, fork.y + 10);
    ctx.lineTo(fork.x + side * (14 + Math.sin(time * 3 + i) * 5), fork.y + 15);
    ctx.strokeStyle = 'rgba(91,190,255,' + (.24 + .13 * Math.sin(time * 3 + i)) + ')';
    ctx.stroke();
  }

  for (let i = 0; i < 5; i++) {
    const lifetime = (time * .72 + i / 5) % 1;
    const angle = i * 2.4;
    const reach = 4 + lifetime * 16;
    ctx.strokeStyle = 'rgba(168,228,255,' + (.62 * (1 - lifetime)) + ')';
    ctx.beginPath();
    ctx.moveTo(end.x + Math.cos(angle) * reach, end.y + Math.sin(angle) * reach);
    ctx.lineTo(end.x + Math.cos(angle) * (reach + 4), end.y + Math.sin(angle) * (reach + 4));
    ctx.stroke();
  }
}

function routeTo(from: DOMRect, to: DOMRect, width: number, height: number): Route {
  const start = {
    x: Math.max(8, Math.min(width - 8, from.left + from.width * .5)),
    y: Math.max(8, Math.min(height - 8, from.top + from.height * .51)),
  };
  const middle = { x: to.left + to.width / 2, y: to.top + to.height / 2 };
  const above = start.y > to.bottom + 27;
  if (above) {
    const compact = width <= 680;
    const clearance = compact ? start.x + (width - 14 - start.x) * 1.24
      : Math.abs(start.x - middle.x) < 75 ? Math.min(width - 14, start.x + 82) : start.x;
    return [start, { x: clearance, y: middle.y + (start.y - middle.y) * (compact ? .86 : .28) },
      { x: compact ? clearance : middle.x, y: to.bottom + 54 }, { x: middle.x, y: to.bottom + 3 }];
  }
  const left = start.x < middle.x;
  const end = {
    x: Math.min(width - 5, Math.max(5, left ? to.left - 3 : to.right + 3)),
    y: Math.min(height - 7, Math.max(7, middle.y)),
  };
  return [start, { x: start.x + (end.x - start.x) * .18, y: end.y - 65 },
    { x: Math.min(width - 5, Math.max(5, end.x + (left ? -58 : 58))), y: end.y }, end];
}

export function EnergyGuide({ origin, target, tier }: {
  origin: RefObject<HTMLDivElement | null>;
  target: GuidanceTarget | null;
  tier: RenderTier;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const destinationKey = useRef(target);
  const schedule = useRef<() => void>(() => {});

  useEffect(() => {
    const surface = canvas.current;
    const reactor = origin.current;
    const ctx = surface?.getContext('2d');
    const root = document.querySelector<HTMLElement>('[data-verse-home]');
    if (!surface || !reactor || !ctx || !root) return;
    const host = surface;
    const source = reactor;
    const context = ctx;
    const portal = root;
    let destination: HTMLElement | null = null;
    let route: Route | null = null;
    let desired: Route | null = null;
    let width = 0, height = 0, pixel = 0, frame = 0, last = 0, due = 0, alpha = 0;
    let dirty = true;
    let lastCheck = 0;
    const resize = new ResizeObserver(queue);

    function measure() {
      const key = destinationKey.current;
      const next = key ? portal.querySelector<HTMLElement>('[data-verse-target="' + key + '"]:not(:disabled)') : null;
      if (destination !== next) {
        if (destination) {
          destination.classList.remove('verse-energized');
          resize.unobserve(destination);
        }
        destination = next;
        if (next) {
          next.classList.add('verse-energized');
          resize.observe(next);
        }
      }
      const ratio = Math.min(window.devicePixelRatio || 1, QUALITY[tier].guideRatio);
      if (width !== window.innerWidth || height !== window.innerHeight || pixel !== ratio) {
        width = window.innerWidth;
        height = window.innerHeight;
        pixel = ratio;
        host.width = Math.max(1, Math.round(width * pixel));
        host.height = Math.max(1, Math.round(height * pixel));
        context.setTransform(pixel, 0, 0, pixel, 0, 0);
      }
      const bounds = destination?.getBoundingClientRect();
      const from = source.getBoundingClientRect();
      const header = portal.querySelector('header[data-portal-header]');
      const upperEdge = destination && header?.contains(destination) ? 0 : header?.getBoundingClientRect().bottom ?? 0;
      desired = bounds && bounds.width > 0 && bounds.height > 0 && bounds.bottom > upperEdge &&
        bounds.top < height && from.width > 0 ? routeTo(from, bounds, width, height) : null;
    }

    function queue() {
      dirty = true;
      if (!frame && !document.hidden) frame = requestAnimationFrame(loop);
    }

    function loop(now: number) {
      frame = 0;
      if (document.hidden) { last = due = 0; return; }
      if (dirty || now - lastCheck > 200) {
        dirty = false;
        lastCheck = now;
        measure();
      }
      if (now >= due - .7) {
        const elapsed = last ? Math.min(70, now - last) : 17;
        const mix = 1 - Math.exp(-elapsed / 85);
        const interval = 1000 / QUALITY[tier].fps;
        due = due && now - due < interval ? due + interval : now + interval;
        last = now;
        alpha += ((desired ? 1 : 0) - alpha) * mix;
        context.clearRect(0, 0, width, height);
        if (desired) {
          route ??= desired.map(p => ({ ...p })) as Route;
          route.forEach((p, i) => {
            p.x += (desired![i].x - p.x) * mix;
            p.y += (desired![i].y - p.y) * mix;
          });
        }
        if (route && alpha > .025) {
          context.globalAlpha = alpha;
          drawRoute(context, route, now / 1000, tier);
          context.globalAlpha = 1;
        } else if (!desired) route = null;
      }
      if (desired || route) frame = requestAnimationFrame(loop);
    }

    schedule.current = queue;
    resize.observe(source);
    resize.observe(portal);
    const changes = new MutationObserver(queue);
    changes.observe(portal, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-verse-target', 'disabled'] });
    queue();
    window.addEventListener('resize', queue, { passive: true });
    window.addEventListener('scroll', queue, { passive: true, capture: true });
    window.visualViewport?.addEventListener('resize', queue);
    document.addEventListener('visibilitychange', queue);
    return () => {
      schedule.current = () => {};
      destination?.classList.remove('verse-energized');
      resize.disconnect();
      changes.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', queue);
      window.removeEventListener('scroll', queue, true);
      window.visualViewport?.removeEventListener('resize', queue);
      document.removeEventListener('visibilitychange', queue);
      context.clearRect(0, 0, width, height);
    };
  }, [origin, tier]);

  useEffect(() => {
    destinationKey.current = target;
    schedule.current();
  }, [target]);

  return createPortal(<canvas className="verse-guide" ref={canvas} aria-hidden="true" data-guidance={target ?? undefined} />,
    document.querySelector('[data-verse-home]') ?? document.body);
}


export function StaticGuide({ target }: { target: GuidanceTarget }) {
  useEffect(() => {
    const root = document.querySelector('[data-verse-home]');
    if (!root) return;
    let current: Element | null = null;
    function highlight() {
      const next = root?.querySelector('[data-verse-target="' + target + '"]:not(:disabled)') ?? null;
      if (current === next) return;
      current?.classList.remove('verse-guided-static');
      next?.classList.add('verse-guided-static');
      current = next;
    }
    highlight();
    const changes = new MutationObserver(highlight);
    changes.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-verse-target', 'disabled'] });
    return () => {
      changes.disconnect();
      current?.classList.remove('verse-guided-static');
    };
  }, [target]);
  return null;
}

export function SlotShockwave({ pulse }: { pulse: string }) {
  const [active, setActive] = useState(false);

  useEffect(() => {
    let enabled = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    try { enabled = enabled && readQuality() !== 'off'; } catch {}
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
