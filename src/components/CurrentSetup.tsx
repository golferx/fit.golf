'use client';
import { useState, useMemo, useRef, useEffect } from 'react';
import headsDb from '@/lib/heads.json';
import { HISTORICAL_DRIVERS } from '@/lib/historicalDrivers';

interface Props {
  currentDriverId: string;
  currentDriverFreeText: string;
  currentLoftDeg: string;
  currentShaft: string;
  onChange: (fields: {
    currentDriverId?: string;
    currentDriverFreeText?: string;
    currentLoftDeg?: string;
    currentShaft?: string;
  }) => void;
  variant?: 'compact' | 'full';
}

const LOFT_OPTIONS = ['8', '8.5', '9', '9.5', '10', '10.5', '11', '11.5', '12', '12.5', '13'];

interface DriverOption {
  id: string;
  brand: string;
  model: string;
  year: number | null; // null for current 2026 catalog (no year shown)
  isCurrent: boolean;
  searchText: string;  // lowercased "brand model" for matching
}

// Build the unified driver list once (hot path performance)
const ALL_DRIVERS: DriverOption[] = (() => {
  const current: DriverOption[] = headsDb.heads.map((h) => ({
    id: h.id,
    brand: h.brand,
    model: h.model,
    year: 2026,
    isCurrent: true,
    searchText: `${h.brand} ${h.model}`.toLowerCase(),
  }));
  const historical: DriverOption[] = HISTORICAL_DRIVERS.map((d) => ({
    id: d.id,
    brand: d.brand,
    model: d.model,
    year: d.year,
    isCurrent: false,
    searchText: `${d.brand} ${d.model}`.toLowerCase(),
  }));
  // Sort by year desc, then brand, then model
  return [...current, ...historical].sort((a, b) => {
    if ((b.year ?? 0) !== (a.year ?? 0)) return (b.year ?? 0) - (a.year ?? 0);
    if (a.brand !== b.brand) return a.brand.localeCompare(b.brand);
    return a.model.localeCompare(b.model);
  });
})();

export default function CurrentSetup({
  currentDriverId,
  currentDriverFreeText,
  currentLoftDeg,
  currentShaft,
  onChange,
  variant = 'full',
}: Props) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // Resolve the currently-selected driver into the input's display value
  const selectedLabel = useMemo(() => {
    if (currentDriverId === 'other') return query;
    if (!currentDriverId) return query;
    const match = ALL_DRIVERS.find((d) => d.id === currentDriverId);
    return match ? `${match.brand} ${match.model}` : query;
  }, [currentDriverId, query]);

  // Filter drivers by query
  const filteredDrivers = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ALL_DRIVERS.slice(0, 12); // Show first 12 by default
    const matches = ALL_DRIVERS.filter((d) => d.searchText.includes(q));
    return matches.slice(0, 30); // Cap at 30 matches to keep dropdown manageable
  }, [query]);

  // Reset highlight when filter changes
  useEffect(() => {
    setHighlightIdx(0);
  }, [query]);

  // Close dropdown when clicking outside
  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (!containerRef.current) return;
      if (!containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    if (open) {
      document.addEventListener('mousedown', onDocClick);
      return () => document.removeEventListener('mousedown', onDocClick);
    }
  }, [open]);

  function pickDriver(d: DriverOption) {
    onChange({ currentDriverId: d.id, currentDriverFreeText: '' });
    setQuery(`${d.brand} ${d.model}`);
    setOpen(false);
    inputRef.current?.blur();
  }

  function pickOther() {
    onChange({ currentDriverId: 'other', currentDriverFreeText: query });
    setOpen(false);
  }

  function clearSelection() {
    onChange({ currentDriverId: '', currentDriverFreeText: '' });
    setQuery('');
    inputRef.current?.focus();
    setOpen(true);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setHighlightIdx((i) => Math.min(i + 1, filteredDrivers.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (filteredDrivers[highlightIdx]) {
        pickDriver(filteredDrivers[highlightIdx]);
      } else if (query.trim()) {
        pickOther();
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  }

  // Show "Type your own" row when filter has 0 or very few matches
  const showFallback = query.trim() && filteredDrivers.length <= 1;
  // Once "other" is locked, show the free-text input
  const isOtherSelected = currentDriverId === 'other';

  return (
    <div className="current-setup">
      <div className="current-setup-header">
        <div>
          <div className="current-setup-title">
            What are you currently playing? <span className="optional-tag">Optional</span>
          </div>
          <div className="current-setup-sub">
            Sharing your current setup helps us compare recommendations directly against what
            you own today — we&apos;ll explain how the picks compare to what you play now.
          </div>
        </div>
      </div>

      <div className="form-row">
        <div ref={containerRef} className="autocomplete">
          <label className="form-label">Current Driver</label>
          <div className="autocomplete-input-wrap">
            <input
              ref={inputRef}
              type="text"
              className="form-input"
              placeholder="Start typing brand or model… (e.g., 'Qi10' or 'Ping')"
              value={open ? query : selectedLabel}
              onChange={(e) => {
                setQuery(e.target.value);
                setOpen(true);
                if (currentDriverId) {
                  // Clear the locked selection so user can pick a new one
                  onChange({ currentDriverId: '', currentDriverFreeText: '' });
                }
              }}
              onFocus={() => setOpen(true)}
              onKeyDown={handleKeyDown}
              autoComplete="off"
              role="combobox"
              aria-expanded={open}
              aria-controls="driver-autocomplete-list"
            />
            {currentDriverId && currentDriverId !== 'other' && !open && (
              <button
                type="button"
                className="autocomplete-clear"
                onClick={clearSelection}
                aria-label="Clear selection"
              >
                ×
              </button>
            )}
          </div>

          {open && (
            <div className="autocomplete-dropdown" id="driver-autocomplete-list" role="listbox">
              {filteredDrivers.length === 0 && !showFallback ? (
                <div className="autocomplete-empty">No drivers match your search.</div>
              ) : (
                <>
                  {filteredDrivers.map((d, i) => (
                    <button
                      key={d.id}
                      type="button"
                      role="option"
                      aria-selected={i === highlightIdx}
                      className={`autocomplete-item${i === highlightIdx ? ' highlight' : ''}`}
                      onMouseEnter={() => setHighlightIdx(i)}
                      onClick={() => pickDriver(d)}
                    >
                      <div className="autocomplete-item-main">
                        <span className="autocomplete-brand">{d.brand}</span>{' '}
                        <span className="autocomplete-model">{d.model}</span>
                      </div>
                      {d.year && (
                        <div className="autocomplete-item-sub">{d.year}{d.isCurrent ? ' · Current' : ''}</div>
                      )}
                    </button>
                  ))}
                  {showFallback && (
                    <button
                      type="button"
                      className="autocomplete-item autocomplete-item-other"
                      onClick={pickOther}
                    >
                      <div className="autocomplete-item-main">
                        Don&apos;t see it? <strong>Type &ldquo;{query}&rdquo; manually</strong>
                      </div>
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        <div>
          <label className="form-label">Current Loft</label>
          <select
            className="form-input"
            value={currentLoftDeg}
            onChange={(e) => onChange({ currentLoftDeg: e.target.value })}
          >
            <option value="">Select…</option>
            {LOFT_OPTIONS.map((l) => (
              <option key={l} value={l}>{l}°</option>
            ))}
          </select>
        </div>
      </div>

      {isOtherSelected && (
        <div style={{ marginTop: 8 }}>
          <label className="form-label">Type your current driver</label>
          <input
            type="text"
            className="form-input"
            placeholder="e.g. Mizuno ST-Max 230, Wilson Dynapower"
            value={currentDriverFreeText}
            onChange={(e) => onChange({ currentDriverFreeText: e.target.value })}
            maxLength={80}
            autoFocus
          />
        </div>
      )}

      {variant === 'full' && (
        <div style={{ marginTop: 8 }}>
          <label className="form-label">
            Current Shaft <span>— optional, if you know it</span>
          </label>
          <input
            type="text"
            className="form-input"
            placeholder="e.g. Fujikura Ventus Blue 6 Stiff, Project X HZRDUS Smoke 6.0"
            value={currentShaft}
            onChange={(e) => onChange({ currentShaft: e.target.value })}
            maxLength={100}
          />
          <div className="form-hint">
            Many golfers don&apos;t know their exact shaft — that&apos;s fine, leave blank if so.
          </div>
        </div>
      )}
    </div>
  );
}
