import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Maximize2, Minus, Plus, X } from 'lucide-react';

const MIN_ZOOM = 1;
const MAX_ZOOM = 5;
const INITIAL_VIEW = { zoom: 1, x: 0, y: 0 };

/**
 * Video box that can be enlarged to the whole window and zoomed.
 * The same <video> element is kept, so the stream is never restarted. It is enlarged with the
 * popover top layer instead of browser fullscreen, because leaving fullscreen counts as a
 * proctoring violation for candidates.
 */
export default function VideoTile({ name, active = false, variant = 'camera', minHeight, children }) {
  const tileRef = useRef(null);
  const dragRef = useRef(null);
  const [expanded, setExpanded] = useState(false);
  const [view, setView] = useState(INITIAL_VIEW);

  const changeView = useCallback((update) => {
    setView((prev) => {
      const next = { ...prev, ...update(prev) };
      const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next.zoom));
      const maxX = ((zoom - 1) * (tileRef.current?.clientWidth || 0)) / 2;
      const maxY = ((zoom - 1) * (tileRef.current?.clientHeight || 0)) / 2;
      return {
        zoom,
        x: Math.min(maxX, Math.max(-maxX, next.x)),
        y: Math.min(maxY, Math.max(-maxY, next.y)),
      };
    });
  }, []);

  const zoomBy = useCallback((factor) => {
    changeView((v) => ({ zoom: v.zoom * factor, x: v.x * factor, y: v.y * factor }));
  }, [changeView]);

  const open = () => {
    setView(INITIAL_VIEW);
    setExpanded(true);
  };
  const close = useCallback(() => setExpanded(false), []);

  useLayoutEffect(() => {
    const tile = tileRef.current;
    if (!expanded || !tile?.showPopover) return undefined;
    tile.setAttribute('popover', 'manual');
    tile.showPopover();
    return () => {
      if (tile.isConnected && tile.matches(':popover-open')) tile.hidePopover();
      tile.removeAttribute('popover');
    };
  }, [expanded]);

  useEffect(() => {
    const tile = tileRef.current;
    if (!expanded || !tile) return undefined;

    const onKeyDown = (e) => {
      if (e.key === 'Escape') close();
      else if (e.key === '+' || e.key === '=') zoomBy(1.25);
      else if (e.key === '-') zoomBy(0.8);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    const onWheel = (e) => {
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12);
    };

    tile.focus({ preventScroll: true });
    window.addEventListener('keydown', onKeyDown, true);
    tile.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      tile.removeEventListener('wheel', onWheel);
    };
  }, [expanded, close, zoomBy]);

  const onPointerDown = (e) => {
    if (!expanded || view.zoom === 1 || e.target.closest('button')) return;
    dragRef.current = { pointerX: e.clientX, pointerY: e.clientY, x: view.x, y: view.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e) => {
    const start = dragRef.current;
    if (!start) return;
    const { clientX, clientY } = e;
    changeView(() => ({ x: start.x + clientX - start.pointerX, y: start.y + clientY - start.pointerY }));
  };
  const endDrag = () => {
    dragRef.current = null;
  };

  const className = [
    'video-tile force-dark',
    variant === 'screen' && 'video-tile--screen',
    expanded && 'is-expanded',
    expanded && view.zoom > 1 && 'is-zoomed',
  ].filter(Boolean).join(' ');

  const style = expanded
    ? { '--zoom': view.zoom, '--pan-x': `${view.x}px`, '--pan-y': `${view.y}px` }
    : { '--tile-min': minHeight ? `${minHeight}px` : undefined };

  return (
    <div
      ref={tileRef}
      className={className}
      style={style}
      tabIndex={-1}
      onDoubleClick={(e) => {
        if (e.target.closest('button')) return;
        if (expanded) close();
        else if (active) open();
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      {children}

      {(active || expanded) && (
        <div className="video-tile__controls">
          {expanded ? (
            <>
              <button type="button" className="video-tile__btn" onClick={() => zoomBy(0.8)} disabled={view.zoom <= MIN_ZOOM} title="Zoom out" aria-label="Zoom out">
                <Minus size={16} />
              </button>
              <button type="button" className="video-tile__btn video-tile__zoom" onClick={() => setView(INITIAL_VIEW)} title="Reset zoom">
                {Math.round(view.zoom * 100)}%
              </button>
              <button type="button" className="video-tile__btn" onClick={() => zoomBy(1.25)} disabled={view.zoom >= MAX_ZOOM} title="Zoom in" aria-label="Zoom in">
                <Plus size={16} />
              </button>
              <button type="button" className="video-tile__btn" onClick={close} title="Back to small view">
                <X size={16} />
                <span>Close</span>
              </button>
            </>
          ) : (
            <button type="button" className="video-tile__btn" onClick={open} title={`Enlarge ${name}`} aria-label={`Enlarge ${name}`}>
              <Maximize2 size={14} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
