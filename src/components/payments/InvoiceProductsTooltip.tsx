import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Sale } from '../../types';

export function InvoiceProductsTooltip({ sale }: { sale: Pick<Sale, 'id' | 'numeroFactura' | 'productos'> }) {
  const tooltipId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [position, setPosition] = useState<React.CSSProperties>();
  const open = (hovered || focused) && !dismissed;

  useEffect(() => {
    if (!open) return;

    const updatePosition = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      // Portal fuera de la tabla: el ancho y el lado de apertura dependen del espacio visible.
      const margin = 8;
      const width = Math.min(320, window.innerWidth - margin * 2);
      const left = Math.max(margin, Math.min(rect.left, window.innerWidth - margin - width));
      const above = rect.top - margin;
      const below = window.innerHeight - rect.bottom - margin;
      const opensAbove = below < 180 && above > below;
      setPosition({
        left,
        width,
        maxHeight: Math.max(0, opensAbove ? above : below),
        ...(opensAbove ? { bottom: window.innerHeight - rect.top } : { top: rect.bottom }),
      });
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setHovered(false);
      setDismissed(true);
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    window.addEventListener('keydown', handleEscape, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      window.removeEventListener('keydown', handleEscape, true);
    };
  }, [open]);

  const productos = sale.productos ?? [];
  const content = productos.length ? (
    <>
      <p className="mb-1.5 font-semibold">Productos de la venta</p>
      <ul className="space-y-1">
        {productos.map((item, index) => (
          <li key={`${item.id}-${index}`} className="flex items-baseline gap-2">
            <span className="shrink-0 font-semibold tabular-nums text-slate-600 dark:text-slate-300">
              {item.cantidad} ×
            </span>
            <span className="min-w-0 wrap-break-word">{item.nombre}</span>
          </li>
        ))}
      </ul>
    </>
  ) : (
    <p>Sin productos registrados</p>
  );

  const handleMouseLeave = (event: React.MouseEvent) => {
    const target = event.relatedTarget;
    if (target instanceof Node && (triggerRef.current?.contains(target) || tooltipRef.current?.contains(target))) {
      return;
    }
    setHovered(false);
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-describedby={tooltipId}
        className="cursor-help rounded-sm text-left decoration-dotted underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-violet-600 dark:focus-visible:outline-violet-400"
        onMouseEnter={() => {
          setDismissed(false);
          setHovered(true);
        }}
        onMouseLeave={handleMouseLeave}
        onFocus={() => {
          setDismissed(false);
          setFocused(true);
        }}
        onBlur={() => setFocused(false)}
        onClick={(event) => {
          event.currentTarget.focus();
          setDismissed(false);
        }}
      >
        {sale.numeroFactura || sale.id}
      </button>
      {open && position ? (
        createPortal(
          <div
            id={tooltipId}
            ref={tooltipRef}
            role="tooltip"
            style={position}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={handleMouseLeave}
            className="fixed z-[71] overflow-y-auto rounded-md border border-slate-300 bg-white px-3 py-2 font-sans text-xs leading-relaxed text-slate-900 shadow-lg dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          >
            {content}
          </div>,
          document.body
        )
      ) : (
        <div id={tooltipId} role="tooltip" hidden>
          {content}
        </div>
      )}
    </>
  );
}
