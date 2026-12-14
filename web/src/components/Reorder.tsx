import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { GripVertical } from 'lucide-react';

/**
 * Drag to reorder, for lists of any length, with a mouse, a finger or a pen.
 *
 * Rows carry `data-reorder-row` (and are direct items of the list); the grip starts the drag.
 * While dragging, the picked-up row follows the pointer and the rows it passes slide out of
 * the way; letting go reports one move (from, to). The page (or the nearest scrolling box)
 * scrolls when the pointer nears its top or bottom edge, so long playlists work too.
 * With the keyboard, focus a grip and use the arrow keys.
 *
 * There are deliberately no "move up" / "move down" buttons anywhere in Tidepool.
 */
export interface ReorderState {
  /** Index being dragged, or null. */
  dragging: number | null;
  /** Style for row `i` (transform while a drag is in progress). */
  rowStyle: (i: number) => CSSProperties | undefined;
  /** Props for the grip in row `i`. */
  handleProps: (i: number, label: string) => {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void;
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
    role: 'button';
    tabIndex: 0;
    'aria-label': string;
    title: string;
    style: CSSProperties;
  };
}

interface Drag {
  from: number;
  to: number;
  pointerId: number;
  startY: number;
  startScroll: number;
  y: number;
  /** Row tops and heights at the start, in page coordinates. */
  tops: number[];
  heights: number[];
  scroller: HTMLElement | Window;
}

function scrollParent(el: HTMLElement | null): HTMLElement | Window {
  let n = el?.parentElement ?? null;
  while (n && n !== document.body) {
    const s = getComputedStyle(n);
    if (/(auto|scroll)/.test(s.overflowY) && n.scrollHeight > n.clientHeight) return n;
    n = n.parentElement;
  }
  return window;
}

const scrollTopOf = (s: HTMLElement | Window) => (s instanceof Window ? s.scrollY : s.scrollTop);

export function useReorder(listRef: React.RefObject<HTMLElement | null>, count: number, onMove: (from: number, to: number) => void): ReorderState {
  const [, force] = useState(0);
  const drag = useRef<Drag | null>(null);
  const raf = useRef<number | null>(null);
  const moveRef = useRef(onMove);
  moveRef.current = onMove;

  const rows = useCallback((): HTMLElement[] => {
    const list = listRef.current;
    if (!list) return [];
    return Array.from(list.querySelectorAll<HTMLElement>('[data-reorder-row]'));
  }, [listRef]);

  const targetFor = (d: Drag): number => {
    const scrolled = scrollTopOf(d.scroller) - d.startScroll;
    const centre = d.tops[d.from]! + d.heights[d.from]! / 2 + (d.y - d.startY) + scrolled;
    let to = d.from;
    for (let i = 0; i < d.tops.length; i++) {
      if (i === d.from) continue;
      const mid = d.tops[i]! + d.heights[i]! / 2;
      if (i < d.from && centre < mid) {
        to = Math.min(to, i);
      } else if (i > d.from && centre > mid) {
        to = Math.max(to, i);
      }
    }
    return to;
  };

  const tick = useCallback(() => {
    const d = drag.current;
    if (!d) return;
    // Scroll when the finger nears an edge of the scrolling box.
    const box = d.scroller instanceof Window ? { top: 0, bottom: window.innerHeight } : d.scroller.getBoundingClientRect();
    const edge = 72;
    let speed = 0;
    if (d.y < box.top + edge) speed = -Math.ceil(((box.top + edge - d.y) / edge) * 18);
    else if (d.y > box.bottom - edge) speed = Math.ceil(((d.y - (box.bottom - edge)) / edge) * 18);
    if (speed) {
      if (d.scroller instanceof Window) window.scrollBy(0, speed);
      else d.scroller.scrollTop += speed;
    }
    const to = targetFor(d);
    if (to !== d.to || speed) {
      d.to = to;
      force((n) => n + 1);
    }
    raf.current = requestAnimationFrame(tick);
  }, []);

  // The window listeners and `end` are created once (first render), so `end` always removes
  // exactly the functions `start` added; they only touch refs and the stable `force`.
  const end = useCallback(
    (commit: boolean) => {
      const d = drag.current;
      if (!d) return;
      drag.current = null;
      if (raf.current) cancelAnimationFrame(raf.current);
      raf.current = null;
      document.body.style.userSelect = '';
      document.body.style.webkitUserSelect = '';
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      force((n) => n + 1);
      if (commit && d.to !== d.from) moveRef.current(d.from, d.to);
    },
    [],
  );

  function onPointerMove(e: PointerEvent) {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    e.preventDefault();
    d.y = e.clientY;
    force((n) => n + 1);
  }
  function onPointerUp(e: PointerEvent) {
    if (drag.current && e.pointerId === drag.current.pointerId) end(true);
  }
  function onPointerCancel() {
    end(false);
  }
  const listeners = useRef({ onPointerMove, onPointerUp, onPointerCancel });

  useEffect(() => () => end(false), [end]);

  const start = (i: number, e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    e.stopPropagation();
    const els = rows();
    if (!els[i]) return;
    const scroller = scrollParent(listRef.current);
    const sTop = scrollTopOf(scroller);
    drag.current = {
      from: i,
      to: i,
      pointerId: e.pointerId,
      startY: e.clientY,
      y: e.clientY,
      startScroll: sTop,
      tops: els.map((r) => r.getBoundingClientRect().top + sTop),
      heights: els.map((r) => r.getBoundingClientRect().height),
      scroller,
    };
    document.body.style.userSelect = 'none';
    document.body.style.webkitUserSelect = 'none';
    const l = listeners.current;
    window.addEventListener('pointermove', l.onPointerMove, { passive: false });
    window.addEventListener('pointerup', l.onPointerUp);
    window.addEventListener('pointercancel', l.onPointerCancel);
    try {
      navigator.vibrate?.(8);
    } catch {
      /* not supported */
    }
    force((n) => n + 1);
    raf.current = requestAnimationFrame(tick);
  };
  const d = drag.current;
  return {
    dragging: d ? d.from : null,
    rowStyle: (i) => {
      if (!d) return undefined;
      if (i === d.from) {
        const scrolled = scrollTopOf(d.scroller) - d.startScroll;
        return { transform: `translateY(${d.y - d.startY + scrolled}px)`, zIndex: 20, position: 'relative', transition: 'none' };
      }
      const h = d.heights[d.from] ?? 0;
      let shift = 0;
      if (d.from < d.to && i > d.from && i <= d.to) shift = -h;
      if (d.from > d.to && i < d.from && i >= d.to) shift = h;
      return { transform: shift ? `translateY(${shift}px)` : undefined, transition: 'transform 160ms ease' };
    },
    handleProps: (i, label) => ({
      role: 'button',
      tabIndex: 0,
      'aria-label': label,
      title: 'Drag to reorder',
      style: { touchAction: 'none', cursor: d ? 'grabbing' : 'grab' },
      onPointerDown: (e) => start(i, e),
      onKeyDown: (e) => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        const to = e.key === 'ArrowUp' ? i - 1 : i + 1;
        if (to < 0 || to >= count) return;
        moveRef.current(i, to);
        // Keep focus on the grip of the row that moved.
        requestAnimationFrame(() => rows()[to]?.querySelector<HTMLElement>('[data-reorder-grip]')?.focus());
      },
    }),
  };
}

/** The grip a row is dragged by. */
export function Grip({ props, className = '' }: { props: ReturnType<ReorderState['handleProps']>; className?: string }) {
  return (
    <span
      {...props}
      data-reorder-grip=""
      className={`inline-flex h-10 w-8 shrink-0 select-none items-center justify-center rounded-lg text-ink-3 outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-glass ${className}`}
    >
      <GripVertical className="h-[1.15rem] w-[1.15rem]" aria-hidden="true" />
    </span>
  );
}

/** Apply one move to a list. */
export function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  const [x] = next.splice(from, 1);
  if (x !== undefined) next.splice(to, 0, x);
  return next;
}
