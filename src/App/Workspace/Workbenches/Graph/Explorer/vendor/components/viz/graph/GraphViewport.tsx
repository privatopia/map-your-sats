// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
// @visx/responsive's ParentSize is replaced by a small ResizeObserver hook, and the viewport always
// renders in pan/zoom ("fullscreen") mode: it fills whatever container the host gives it.
import { useEffect, useState } from 'react';
import { GraphCanvas } from './GraphCanvas';
import { SIDEBAR_WIDTH } from './GraphSidebar';
import type { GraphCanvasProps, ViewTransform } from './types';
import type { ReactNode } from 'react';

interface GraphViewportProps {
  /** All props to pass through to GraphCanvas. */
  canvasProps: Omit<GraphCanvasProps, 'containerWidth' | 'containerHeight' | 'isFullscreen'>;
  /** View transform for pan/zoom. */
  viewTransform?: ViewTransform;
  /** Callback when the view transform changes. */
  onViewTransformChange?: (vt: ViewTransform | undefined) => void;
  /** Whether the sidebar is visible (adjusts canvas width). */
  showSidebar: boolean;
  /** Ref for the scroll container. */
  scrollRef: React.RefObject<HTMLDivElement | null>;
  /** Legend and panels to overlay on the graph. */
  legend: ReactNode;
  /** Tooltip element to overlay on the graph. */
  tooltipContent: ReactNode;
  /** Sidebar element. */
  sidebar: ReactNode;
}

/** Size of an element's content box, updated on resize (100 ms debounce like ParentSize). */
function useElementSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      setSize((prev) =>
        prev.width === rect.width && prev.height === rect.height
          ? prev
          : { width: rect.width, height: rect.height },
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(measure, 100);
    });
    ro.observe(el);
    return () => {
      clearTimeout(timer);
      ro.disconnect();
    };
  }, [ref]);
  return size;
}

export function GraphViewport({
  canvasProps,
  viewTransform,
  onViewTransformChange,
  showSidebar,
  scrollRef,
  legend,
  tooltipContent,
  sidebar,
}: GraphViewportProps) {
  const { width, height } = useElementSize(scrollRef);
  const fullCanvasProps = {
    ...canvasProps,
    ...(viewTransform !== undefined ? { viewTransform, onViewTransformChange } : {}),
  };
  const adjustedWidth = showSidebar ? Math.max(width - SIDEBAR_WIDTH, 200) : width;

  return (
    <div className="cgx-viewport">
      <div className="cgx-viewport__stage">
        {legend}
        <div ref={scrollRef} className="cgx-viewport__scroll">
          {adjustedWidth > 0 && (
            <GraphCanvas
              {...fullCanvasProps}
              containerWidth={adjustedWidth}
              containerHeight={height}
              isFullscreen
            />
          )}
        </div>
        {tooltipContent}
      </div>
      {sidebar}
    </div>
  );
}
