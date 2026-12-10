'use client';

import { useEffect, useState, type CSSProperties, type RefObject } from 'react';

export type ViewportOrientation = 'portrait' | 'landscape' | 'any' | (string & {});

export type FittedViewport = {
  scale: number;
  width: number;
  height: number;
  style: CSSProperties;
};

function minDimensions(orientation: ViewportOrientation | undefined, width: number, height: number) {
  if (orientation === 'landscape') return { minW: 844, minH: 475 };
  if (orientation === 'any') return width >= height ? { minW: 844, minH: 475 } : { minW: 390, minH: 844 };
  return { minW: 390, minH: 844 };
}

/**
 * Keeps a sandboxed guest iframe at or above its minimum logical viewport by
 * scaling down from top-left inside a CSS-sized stage wrapper.
 */
export function useFittedViewport(
  containerRef: RefObject<HTMLElement | null>,
  orientation: ViewportOrientation | undefined,
  enabled = true,
): FittedViewport {
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  useEffect(() => {
    if (!enabled) return;
    const el = containerRef.current;
    if (!el) return;

    const update = (nextW: number, nextH: number) => {
      if (nextW <= 0 || nextH <= 0) return;
      setSize((prev) =>
        Math.abs(prev.w - nextW) < 0.5 && Math.abs(prev.h - nextH) < 0.5
          ? prev
          : { w: nextW, h: nextH },
      );
    };

    const rect = el.getBoundingClientRect();
    update(el.clientWidth || rect.width, el.clientHeight || rect.height);

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      update(entry.contentRect.width, entry.contentRect.height);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [containerRef, enabled]);

  if (size.w <= 0 || size.h <= 0) {
    return {
      scale: 1,
      width: 0,
      height: 0,
      style: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' },
    };
  }

  const { minW, minH } = minDimensions(orientation, size.w, size.h);
  const scale = Math.min(1, size.w / minW, size.h / minH);
  const width = size.w / scale;
  const height = size.h / scale;

  if (scale >= 1) {
    return {
      scale: 1,
      width,
      height,
      style: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' },
    };
  }

  return {
    scale,
    width,
    height,
    style: {
      position: 'absolute',
      top: 0,
      left: 0,
      width,
      height,
      transform: `scale(${scale})`,
      transformOrigin: 'top left',
    },
  };
}
