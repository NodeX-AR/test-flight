import React, { useEffect, useRef, useState } from 'react';
import { MapPin, Search, Loader2 } from 'lucide-react';
import { inferBiomeFromText } from '../flight/geoTiles';
import type { BiomeKind } from '../flight/types';

export interface SelectedRealPlace {
  placeId: string;
  name: string;
  formattedAddress: string;
  lat: number;
  lng: number;
  biome: BiomeKind;
}

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    osm_id?: number;
    name?: string;
    city?: string;
    state?: string;
    country?: string;
    osm_value?: string;
  };
}

interface OpenPlaceSearchProps {
  onSelectPlace: (place: SelectedRealPlace) => void;
  placeholder?: string;
}

export const OpenPlaceSearch: React.FC<OpenPlaceSearchProps> = ({
  onSelectPlace,
  placeholder = 'Search city, peak, or coordinates...',
}) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SelectedRealPlace[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setOpen(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/places?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        if (!res.ok) throw new Error('Geocoder unavailable');
        const data = (await res.json()) as { features?: PhotonFeature[] };
        const parsed: SelectedRealPlace[] = [];
        for (const f of data.features ?? []) {
          const coords = f.geometry?.coordinates;
          const p = f.properties;
          if (!coords || coords.length < 2 || !p?.name) continue;
          const [lng, lat] = coords;
          const parts = [p.city, p.state, p.country].filter(
            (part, i, arr) => part && part !== p.name && arr.indexOf(part) === i,
          );
          const address = parts.join(', ') || `${lat.toFixed(2)}, ${lng.toFixed(2)}`;
          const biome = inferBiomeFromText(`${p.name} ${p.osm_value ?? ''}`, 'metropolis');
          parsed.push({
            placeId: `osm-${p.osm_id ?? `${lat}-${lng}`}`,
            name: p.name,
            formattedAddress: address,
            lat,
            lng,
            biome,
          });
        }
        setResults(parsed);
        setOpen(parsed.length > 0);
      } catch {
        if (!controller.signal.aborted) {
          setResults([]);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }, 280);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  return (
    <div ref={containerRef} className="relative">
      <div className="relative flex items-center">
        <Search className="pointer-events-none absolute left-3 h-4 w-4 text-slate-400" />
        <input
          id="city-search-input"
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => {
            if (results.length > 0) setOpen(true);
          }}
          placeholder={placeholder}
          aria-label="Search any real city or landmark"
          autoComplete="off"
          className="w-full rounded-lg border border-slate-700/80 bg-[#080c12] py-2.5 pl-9 pr-9 text-sm text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
        />
        {loading && (
          <Loader2 className="absolute right-3 h-4 w-4 animate-spin text-amber-400" />
        )}
      </div>

      {open && results.length > 0 && (
        <ul
          role="listbox"
          aria-label="Matching destinations"
          className="absolute left-0 right-0 top-full z-40 mt-1.5 max-h-60 overflow-y-auto rounded-xl border border-slate-700 bg-[#0d141f] p-1.5 shadow-2xl"
        >
          {results.map((place) => (
            <li key={place.placeId}>
              <button
                type="button"
                onClick={() => {
                  onSelectPlace(place);
                  setQuery(`${place.name} — ${place.formattedAddress}`);
                  setOpen(false);
                }}
                className="flex w-full items-start gap-2.5 rounded-lg px-3 py-2 text-left transition-colors hover:bg-slate-800/90"
              >
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-semibold text-white">{place.name}</div>
                  <div className="truncate text-[11px] text-slate-400">{place.formattedAddress}</div>
                </div>
                <span className="font-mono text-[10px] text-slate-500 tabular-nums shrink-0">
                  {place.lat.toFixed(2)}, {place.lng.toFixed(2)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
