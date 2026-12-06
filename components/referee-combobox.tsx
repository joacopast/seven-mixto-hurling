"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/cn";

export interface RefereeComboboxOption {
  id: string;
  name: string;
}

function normalize(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

/**
 * Select de árbitro que se puede escribir para filtrar — con ~100 árbitros
 * cargados, elegir de un <select> nativo es lento. Guarda el id elegido
 * (`value`), no el texto: lo que se escribe es solo para buscar.
 */
export function RefereeCombobox({
  value,
  options,
  onSelect,
  disabled,
  placeholder = "— Árbitro —",
  className,
  ariaLabel,
}: {
  value: string;
  options: RefereeComboboxOption[];
  onSelect: (id: string | null) => void;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
}) {
  const selected = options.find((o) => o.id === value) ?? null;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function onDocMouseDown(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    }
    document.addEventListener("mousedown", onDocMouseDown);
    return () => document.removeEventListener("mousedown", onDocMouseDown);
  }, []);

  const filtered = useMemo(() => {
    const q = normalize(query.trim());
    if (!q) return options;
    return options.filter((o) => normalize(o.name).includes(q));
  }, [options, query]);

  useEffect(() => {
    setHighlight(0);
  }, [query, open]);

  function choose(id: string | null) {
    onSelect(id);
    setOpen(false);
    setQuery("");
  }

  const displayValue = open ? query : (selected?.name ?? "");

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-label={ariaLabel}
        disabled={disabled}
        value={displayValue}
        placeholder={placeholder}
        autoComplete="off"
        onFocus={() => {
          setOpen(true);
          setQuery("");
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setHighlight((h) => Math.min(h + 1, filtered.length));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setHighlight((h) => Math.max(h - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (highlight === 0) choose(null);
            else {
              const opt = filtered[highlight - 1];
              if (opt) choose(opt.id);
            }
          } else if (e.key === "Escape") {
            setOpen(false);
            setQuery("");
            inputRef.current?.blur();
          }
        }}
        className="h-9 w-full rounded-lg border border-line bg-surface-3 px-2 text-xs text-ink placeholder:text-ink-faint focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent disabled:opacity-50"
      />
      {open && (
        <ul className="absolute z-20 mt-1 max-h-56 w-full min-w-[180px] overflow-y-auto rounded-lg border border-line bg-surface-3 py-1 text-xs shadow-lg">
          <li
            className={cn(
              "cursor-pointer px-2 py-1.5 text-ink-faint hover:bg-surface-2",
              highlight === 0 && "bg-surface-2",
            )}
            onMouseDown={(e) => {
              e.preventDefault();
              choose(null);
            }}
          >
            — Sin árbitro —
          </li>
          {filtered.length === 0 && <li className="px-2 py-1.5 text-ink-faint">Sin resultados</li>}
          {filtered.map((o, i) => (
            <li
              key={o.id}
              className={cn(
                "cursor-pointer truncate px-2 py-1.5 text-ink hover:bg-surface-2",
                highlight === i + 1 && "bg-surface-2",
                o.id === value && "font-semibold text-pop-soft",
              )}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(o.id);
              }}
            >
              {o.name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
