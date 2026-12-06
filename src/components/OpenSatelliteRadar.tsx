import React, { useEffect, useRef } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import type { LiveTrafficFlight } from '../flight/types';
import { latLngToTileFloat } from '../flight/geoTiles';

interface OpenSatelliteRadarProps {
  lat: number;
  lng: number;
  headingDeg: number;
  traffic?: LiveTrafficFlight[];
  expanded: boolean;
  onToggleExpand: () => void;
}

const RADAR_ZOOM = 12;
const tileBitmapCache = new Map<string, HTMLImageElement>();

function getRadarTileImage(z: number, x: number, y: number, onLoad: () => void): HTMLImageElement | null {
  const n = Math.pow(2, z);
  const wx = ((x % n) + n) % n;
  if (y < 0 || y >= n) return null;
  const key = `${z}:${y}:${wx}`;
  const existing = tileBitmapCache.get(key);
  if (existing) {
    return existing.complete && existing.naturalWidth > 0 ? existing : null;
  }

  if (tileBitmapCache.size > 80) {
    const oldest = tileBitmapCache.keys().next().value;
    if (oldest) tileBitmapCache.delete(oldest);
  }

  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = onLoad;
  img.src = `/api/tiles/satellite/${z}/${y}/${wx}`;
  tileBitmapCache.set(key, img);
  return null;
}

export const OpenSatelliteRadar: React.FC<OpenSatelliteRadarProps> = ({
  lat,
  lng,
  headingDeg,
  traffic = [],
  expanded,
  onToggleExpand,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sizePx = expanded ? 276 : 176;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const drawRadar = () => {
      const w = sizePx;
      const h = sizePx;
      const tilePx = 128;

      ctx.fillStyle = '#08101a';
      ctx.fillRect(0, 0, w, h);

      const { fx, fy, tx, ty } = latLngToTileFloat(lat, lng, RADAR_ZOOM);
      const fracX = fx - tx;
      const fracY = fy - ty;
      const centerX = w / 2;
      const centerY = h / 2;

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const img = getRadarTileImage(RADAR_ZOOM, tx + dx, ty + dy, drawRadar);
          const drawX = centerX + (dx - fracX) * tilePx;
          const drawY = centerY + (dy - fracY) * tilePx;
          if (img) {
            ctx.drawImage(img, drawX, drawY, tilePx, tilePx);
          }
        }
      }

      // Tactical vignette & concentric range rings
      ctx.fillStyle = 'rgba(8, 12, 18, 0.28)';
      ctx.fillRect(0, 0, w, h);

      ctx.strokeStyle = 'rgba(52, 211, 153, 0.42)';
      ctx.lineWidth = 1;
      for (const r of [w * 0.22, w * 0.42]) {
        ctx.beginPath();
        ctx.arc(centerX, centerY, r, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Plot live ADS-B air traffic contacts directly over real coordinates
      for (const ac of traffic.slice(0, 30)) {
        const tf = latLngToTileFloat(ac.lat, ac.lng, RADAR_ZOOM);
        const px = centerX + (tf.fx - fx) * tilePx;
        const py = centerY + (tf.fy - fy) * tilePx;
        if (px < 6 || px > w - 6 || py < 6 || py > h - 6) continue;

        ctx.fillStyle = ac.phase === 'APPROACH' || ac.phase === 'LANDING' ? '#38bdf8' : '#34d399';
        ctx.beginPath();
        ctx.arc(px, py, expanded ? 3.2 : 2.5, 0, Math.PI * 2);
        ctx.fill();

        if (expanded) {
          ctx.fillStyle = 'rgba(226, 232, 240, 0.9)';
          ctx.font = 'bold 9px monospace';
          ctx.fillText(ac.callsign, px + 5, py + 3);
        }
      }
    };

    drawRadar();
  }, [lat, lng, sizePx, traffic, expanded]);

  return (
    <div
      className="pointer-events-auto relative overflow-hidden rounded-xl border border-slate-700/80 bg-[#080c12] shadow-2xl transition-all duration-200"
      style={{ width: sizePx, height: sizePx }}
      aria-label="Live Satellite Tactical Radar"
    >
      <canvas
        ref={canvasRef}
        width={sizePx}
        height={sizePx}
        className="block h-full w-full"
      />

      {/* Centered Fighter Jet Heading Marker */}
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <svg
          viewBox="0 0 32 32"
          className="h-6 w-6 drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]"
          style={{ transform: `rotate(${headingDeg.toFixed(1)}deg)` }}
        >
          <path
            d="M16 2L20 13L29 21V24L19.5 20L19 27L22 29.5V31L16 29L10 31V29.5L13 27L12.5 20L3 24V21L12 13Z"
            fill="#F59E0B"
            stroke="#080C12"
            strokeWidth="1.2"
          />
        </svg>
      </div>

      {/* Header Readout & Expand Toggle */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between bg-gradient-to-b from-[#080c12]/90 to-transparent px-2.5 py-1.5">
        <span className="font-mono text-[10px] font-semibold tracking-wider text-emerald-400">
          RADAR · {Math.round(headingDeg).toString().padStart(3, '0')}°
        </span>
        <button
          type="button"
          tabIndex={-1}
          onClick={(e) => {
            e.currentTarget.blur();
            onToggleExpand();
          }}
          aria-label={expanded ? 'Shrink satellite radar' : 'Expand satellite radar'}
          className="pointer-events-auto rounded p-1 text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
        >
          {expanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
        </button>
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#080c12]/90 to-transparent px-2.5 py-1 text-center font-mono text-[10px] text-slate-300 tabular-nums">
        {lat.toFixed(3)}, {lng.toFixed(3)} · {traffic.length} AC
      </div>
    </div>
  );
};
