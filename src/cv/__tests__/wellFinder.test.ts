import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WELL_SEARCH_CONFIG,
  findMissingWellCandidates,
  type LayerRgbSampleSource,
} from '../wellFinder';
import type { ConfidenceZone, PozoMarker } from '../../types/project';

function drawSyntheticWell(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  cx: number,
  cy: number,
  outerR = 13,
  innerR = 6
) {
  for (let y = Math.max(0, Math.floor(cy - outerR - 2)); y <= Math.min(h - 1, Math.ceil(cy + outerR + 2)); y++) {
    for (let x = Math.max(0, Math.floor(cx - outerR - 2)); x <= Math.min(w - 1, Math.ceil(cx + outerR + 2)); x++) {
      const d = Math.hypot(x - cx, y - cy);
      const idx = (y * w + x) * 4;
      if (d <= innerR) {
        // Dark shaft interior
        rgba[idx] = 24;
        rgba[idx + 1] = 35;
        rgba[idx + 2] = 42;
      } else if (d <= outerR) {
        // Bright stone brocal ring
        rgba[idx] = 216;
        rgba[idx + 1] = 205;
        rgba[idx + 2] = 182;
      }
    }
  }
}

function makeFieldRgba(w: number, h: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const base = 95 + 10 * Math.sin(x * 0.04) * Math.cos(y * 0.03);
      rgba[idx] = base + 6;
      rgba[idx + 1] = base + 12;
      rgba[idx + 2] = base - 10;
      rgba[idx + 3] = 255;
    }
  }
  return rgba;
}

describe('Missing Well Finder (Multi-Signal Engine)', () => {
  it('pinpoints an unmarked 3rd well using visual similarity, ring geometry, and alignment', () => {
    const w = 640;
    const h = 440;
    const rgba1 = makeFieldRgba(w, h);
    const rgba2 = makeFieldRgba(w, h);

    // Known wells P1 and P2 in both layers (world coords centered at 0,0 -> offset by w/2, h/2)
    drawSyntheticWell(rgba1, w, h, 160, 220);
    drawSyntheticWell(rgba1, w, h, 320, 220);
    drawSyntheticWell(rgba2, w, h, 160, 220);
    drawSyntheticWell(rgba2, w, h, 320, 220);

    // Missing 3rd well at (480, 220) — ONLY visible in historical Layer 2!
    drawSyntheticWell(rgba2, w, h, 480, 220);

    const layers: LayerRgbSampleSource[] = [
      {
        id: 'l1',
        name: 'foto_actual',
        origWidth: w,
        origHeight: h,
        transform: { x: 0, y: 0, scale: 1, rotation: 0 },
        rgba: rgba1,
        rgbaWidth: w,
        rgbaHeight: h,
      },
      {
        id: 'l2',
        name: 'foto_historica',
        origWidth: w,
        origHeight: h,
        transform: { x: 0, y: 0, scale: 1, rotation: 0 },
        rgba: rgba2,
        rgbaWidth: w,
        rgbaHeight: h,
      },
    ];

    // World coordinates: image px (160, 220) -> world (-160, 0), (320, 220) -> world (0, 0)
    // Missing well at image px (480, 220) -> world (+160, 0)
    const pozos: PozoMarker[] = [
      {
        id: 'p1',
        code: 'P-01',
        name: 'Pozo 1',
        x: -160,
        y: 0,
        status: 'confirmado',
        notes: '',
        createdAt: 0,
        updatedAt: 0,
      },
      {
        id: 'p2',
        code: 'P-02',
        name: 'Pozo 2',
        x: 0,
        y: 0,
        status: 'confirmado',
        notes: '',
        createdAt: 0,
        updatedAt: 0,
      },
    ];

    const result = findMissingWellCandidates(
      layers,
      pozos,
      [],
      [],
      { ...DEFAULT_WELL_SEARCH_CONFIG, expectedRadius: 13 }
    );

    expect(result.candidates.length).toBeGreaterThanOrEqual(1);
    const top = result.candidates[0];
    // Top candidate should hit the missing well at world (+160, 0)
    expect(Math.hypot(top.x - 160, top.y - 0)).toBeLessThan(18);
    expect(top.bestLayerId).toBe('l2');
    expect(top.probability).toBeGreaterThan(0.7);
  });

  it('prioritizes confidence zones while still surfacing strong findings outside zones', () => {
    const w = 640;
    const h = 440;
    const rgba = makeFieldRgba(w, h);

    // One well inside the user's confidence zone (px 180, 140 -> world -140, -80)
    drawSyntheticWell(rgba, w, h, 180, 140);
    // Another strong well OUTSIDE the user's confidence zone (px 480, 310 -> world +160, +90)
    drawSyntheticWell(rgba, w, h, 480, 310);

    const layers: LayerRgbSampleSource[] = [
      {
        id: 'l1',
        name: 'orto_base',
        origWidth: w,
        origHeight: h,
        transform: { x: 0, y: 0, scale: 1, rotation: 0 },
        rgba,
        rgbaWidth: w,
        rgbaHeight: h,
      },
    ];

    const zones: ConfidenceZone[] = [
      {
        id: 'z1',
        name: 'Zona Norte',
        kind: 'priority',
        x: -140,
        y: -80,
        radius: 85,
        weight: 1.55,
      },
    ];

    const result = findMissingWellCandidates(layers, [], zones, [], {
      ...DEFAULT_WELL_SEARCH_CONFIG,
      expectedRadius: 13,
      maxCandidates: 6,
    });

    const inZoneMatch = result.candidates.find(
      (c) => c.inConfidenceZone && Math.hypot(c.x - -140, c.y - -80) < 20
    );
    const outZoneMatch = result.candidates.find(
      (c) => !c.inConfidenceZone && Math.hypot(c.x - 160, c.y - 90) < 20
    );

    expect(inZoneMatch).toBeDefined();
    expect(outZoneMatch).toBeDefined();
    // In-zone well should outrank identical outside well due to priority zone
    expect(inZoneMatch!.probability).toBeGreaterThan(outZoneMatch!.probability);
  });
});
