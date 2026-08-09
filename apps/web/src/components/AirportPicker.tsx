import { Search, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { trpc } from "../trpc.js";

/** The departure the pilot picked — ident for the brief, name for the display. */
export interface OriginChoice {
  ident: string;
  name: string;
}

interface AirportPickerProps {
  /** Uppercase placard label for the dial. */
  placard: string;
  value: OriginChoice | undefined;
  /** Called with the chosen airport, or undefined when cleared. */
  onChange: (choice: OriginChoice | undefined) => void;
  /** Shown under the field when nothing is selected. */
  hint?: string;
}

/** Debounce a value so a fast typist doesn't fire a query per keystroke. */
function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

/**
 * The optional departure dial: a searchable ICAO combobox.
 *
 * A `<select>` is the wrong control for ~13,000 airports, so this is a
 * type-to-filter combobox over `flight.searchAirports` — the server searches the
 * same in-memory index the generator flies from, which is why the picker can
 * never offer a departure the engine doesn't know. Unlike the other dials this
 * one owns its query: the search text is transient UI state that the brief never
 * sees, and lifting it into `App` would buy nothing.
 *
 * Leaving it empty is the default and stays a first-class choice — the
 * dispatcher picks the origin too.
 */
export function AirportPicker({ placard, value, onChange, hint }: AirportPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const debouncedQuery = useDebounced(query, 180);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  const search = trpc.flight.searchAirports.useQuery(
    { q: debouncedQuery, limit: 20 },
    {
      enabled: open,
      staleTime: 5 * 60_000,
      // Hold the previous rows while the next query lands, so the list dims
      // rather than collapsing under the cursor mid-type.
      placeholderData: (prev) => prev,
    },
  );
  const results = useMemo(() => search.data ?? [], [search.data]);

  // The rows on screen belong to an older query while the debounce is pending
  // or the request is in flight. Enter must not act on them: a fast typist who
  // types an ident and hits return would otherwise get whatever the *previous*
  // query happened to leave at the top of the list.
  const stale = query.trim() !== debouncedQuery.trim() || search.isFetching;

  // Keep the highlight inside the list as results change under it.
  useEffect(() => setActive(0), [debouncedQuery]);

  // The list scrolls at ~6 rows but returns up to 20, and the input keeps DOM
  // focus throughout — so nothing scrolls the highlighted row into view on its
  // own. Without this, arrowing past the fold moves an invisible cursor.
  useEffect(() => {
    const hit = results[active];
    if (!hit) return;
    document
      .getElementById(`${listId}-${hit.ident}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active, results, listId]);

  // Close on an outside click — a dropdown that traps focus is worse than none.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  function openPicker() {
    setQuery("");
    setOpen(true);
    // Focus comes from the input's `autoFocus` on mount, in the same commit as
    // this click — focusing a frame later would drop keystrokes from anyone who
    // starts typing immediately.
  }

  function choose(choice: OriginChoice) {
    onChange(choice);
    setOpen(false);
    setQuery("");
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (results.length === 0) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((i) => (i + step + results.length) % results.length);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (stale) return; // the list is still catching up — don't pick for them
      const hit = results[active];
      if (hit) choose({ ident: hit.ident, name: hit.name });
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
    }
  }

  const emptyMessage = search.isPending
    ? "Searching…"
    : debouncedQuery.trim() === ""
      ? "No suggestions."
      : `Nothing matches “${debouncedQuery.trim()}”.`;

  return (
    <fieldset className="min-w-0">
      <legend className="placard mb-2">{placard}</legend>
      <div ref={boxRef} className="relative">
        {open ? (
          <>
            <div className="relative">
              <Search
                size={15}
                aria-hidden
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mute"
              />
              <input
                ref={inputRef}
                // eslint-disable-next-line jsx-a11y/no-autofocus -- the field is
                // opened by a deliberate click; focusing it is the whole point.
                autoFocus
                type="text"
                role="combobox"
                aria-expanded
                aria-controls={listId}
                aria-autocomplete="list"
                aria-activedescendant={
                  results[active] ? `${listId}-${results[active]!.ident}` : undefined
                }
                placeholder="ICAO or airport name — e.g. EGLL, Innsbruck"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onKeyDown}
                className="min-h-[44px] w-full rounded-md border border-course bg-panel py-2 pl-9 pr-3 font-instrument text-sm text-chalk shadow-course placeholder:text-mute/70 focus:outline-none"
              />
            </div>
            <ul
              id={listId}
              role="listbox"
              aria-label={placard}
              className={[
                "absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-md border border-line bg-panel-hi py-1 shadow-panel transition-opacity",
                stale ? "opacity-50" : "opacity-100",
              ].join(" ")}
            >
              {results.length === 0 ? (
                <li className="px-3 py-2.5 text-sm text-mute">{emptyMessage}</li>
              ) : (
                results.map((a, i) => (
                  <li key={a.ident} id={`${listId}-${a.ident}`} role="option" aria-selected={i === active}>
                    <button
                      type="button"
                      // Select on mousedown: pointerdown-to-close would otherwise
                      // dismiss the list before a click ever lands.
                      onMouseDown={(e) => {
                        e.preventDefault();
                        choose({ ident: a.ident, name: a.name });
                      }}
                      onMouseEnter={() => setActive(i)}
                      className={[
                        "flex min-h-[44px] w-full items-center gap-3 px-3 py-2 text-left transition",
                        i === active ? "bg-course/[0.10] text-chalk" : "text-mute",
                      ].join(" ")}
                    >
                      <span className="font-instrument text-sm font-semibold tabular-nums text-chalk">
                        {a.ident}
                      </span>
                      <span className="truncate text-sm">{a.name}</span>
                      <span className="ml-auto shrink-0 text-xs text-mute/70">
                        {a.iso_country}
                      </span>
                    </button>
                  </li>
                ))
              )}
            </ul>
          </>
        ) : (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={openPicker}
              className={[
                "flex min-h-[44px] flex-1 items-center gap-2.5 rounded-md border px-3.5 py-2 text-left font-instrument text-sm transition",
                value
                  ? "border-course bg-course/[0.08] text-chalk shadow-course"
                  : "border-line bg-panel text-mute hover:border-mute hover:text-chalk",
              ].join(" ")}
            >
              <span
                aria-hidden
                className={[
                  "h-1.5 w-1.5 shrink-0 rounded-full transition",
                  value
                    ? "bg-course shadow-[0_0_8px_1px_rgba(236,95,164,0.8)]"
                    : "bg-line",
                ].join(" ")}
              />
              {value ? (
                <>
                  <span className="font-semibold tabular-nums">{value.ident}</span>
                  <span className="truncate text-mute">{value.name}</span>
                </>
              ) : (
                <span>Anywhere — let the dispatcher choose</span>
              )}
            </button>
            {value ? (
              <button
                type="button"
                onClick={() => onChange(undefined)}
                aria-label="Clear the departure airport"
                className="flex min-h-[44px] w-11 items-center justify-center rounded-md border border-line bg-panel text-mute transition hover:border-mute hover:text-chalk"
              >
                <X size={16} />
              </button>
            ) : null}
          </div>
        )}
      </div>
      {hint && !open ? <p className="mt-2 text-xs text-mute/80">{hint}</p> : null}
    </fieldset>
  );
}
