// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
import { useCallback, useState, useRef, useLayoutEffect, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

interface TooltipState<T> {
  tooltipOpen: boolean;
  tooltipData: T | undefined;
  tooltipLeft: number;
  tooltipTop: number;
}

interface ChartTooltipProps {
  top: number;
  left: number;
  children: React.ReactNode;
  /** The container element whose getBoundingClientRect maps the local coordinates to the viewport. */
  containerRef?: React.RefObject<HTMLElement | null>;
}

const subscribeNoop = () => () => {};

/**
 * Portal-based tooltip that renders at body level to avoid overflow clipping.
 * Coordinates are local to the container; if containerRef is provided they are
 * converted to viewport-fixed positioning via getBoundingClientRect.
 */
export function ChartTooltip({ top, left, children, containerRef }: ChartTooltipProps) {
  // Client-only: document.body does not exist during the static prerender.
  const mounted = useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false,
  );
  const tooltipRef = useRef<HTMLDivElement>(null);

  // Convert container-local coords to viewport-fixed coords before paint, so
  // the tooltip moves in the same frame as the mouse event that re-rendered it.
  useLayoutEffect(() => {
    const el = tooltipRef.current;
    if (!el) return;
    const rect = containerRef?.current?.getBoundingClientRect();
    el.style.top = `${rect ? rect.top + top : top}px`;
    el.style.left = `${rect ? rect.left + left : left}px`;
  });

  if (!mounted) return null;

  return createPortal(
    <div ref={tooltipRef} className="cgx-tooltip" role="tooltip">
      {children}
    </div>,
    document.body,
  );
}

/** Lightweight tooltip state hook (replaces @visx/tooltip useTooltip). */
export function useChartTooltip<T>() {
  const [state, setState] = useState<TooltipState<T>>({
    tooltipOpen: false,
    tooltipData: undefined,
    tooltipLeft: 0,
    tooltipTop: 0,
  });

  const showTooltip = useCallback(
    ({
      tooltipData,
      tooltipLeft,
      tooltipTop,
    }: {
      tooltipData: T;
      tooltipLeft: number;
      tooltipTop: number;
    }) => {
      setState({ tooltipOpen: true, tooltipData, tooltipLeft, tooltipTop });
    },
    [],
  );

  const hideTooltip = useCallback(() => {
    setState((prev) => ({ ...prev, tooltipOpen: false }));
  }, []);

  const handleTouch = useCallback(
    (e: React.TouchEvent) => {
      if (state.tooltipOpen) {
        e.preventDefault();
        setState((prev) => ({ ...prev, tooltipOpen: false }));
      }
    },
    [state.tooltipOpen],
  );

  return { ...state, showTooltip, hideTooltip, handleTouch };
}
