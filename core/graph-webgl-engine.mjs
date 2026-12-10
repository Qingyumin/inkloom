/**
 * ITER-06 · v5.4.0 · GRAPH-001
 * Hardware-Accelerated WebGL2 / WebGL1 Knowledge Graph Batch Renderer & Lossless Canvas 2D Fallback Engine
 *
 * Pure deterministic geometry, color parsing, frustum culling, O(1) spatial grid hit-testing,
 * interleaved Float32Array vertex batching, and zero-leak WebGL context / shader / buffer lifecycle.
 */

export const GRAPH_RENDERER_MODES = Object.freeze(['auto', 'webgl', 'canvas2d']);

export function normalizeGraphRendererMode(mode = 'auto') {
  const normalized = String(mode || 'auto').trim().toLowerCase();
  return GRAPH_RENDERER_MODES.includes(normalized) ? normalized : 'auto';
}

const NAMED_COLORS = Object.freeze({
  white: [1, 1, 1, 1],
  black: [0, 0, 0, 1],
  transparent: [0, 0, 0, 0],
});

/**
 * Parses hex (#rgb / #rrggbb / #rrggbbaa) or rgb()/rgba() CSS color strings into normalized [r, g, b, a] in [0, 1].
 */
export function parseCssColorToRgba(input, fallback = [0.17, 0.45, 0.35, 1]) {
  if (Array.isArray(input) && input.length >= 3) {
    return [
      clamp01(Number(input[0])),
      clamp01(Number(input[1])),
      clamp01(Number(input[2])),
      input.length >= 4 ? clamp01(Number(input[3])) : 1,
    ];
  }
  const raw = String(input || '').trim().toLowerCase();
  if (!raw) return [...fallback];
  if (NAMED_COLORS[raw]) return [...NAMED_COLORS[raw]];

  if (raw.startsWith('#')) {
    const hex = raw.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      const a = hex.length === 4 ? parseInt(hex[3] + hex[3], 16) / 255 : 1;
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return [r / 255, g / 255, b / 255, clamp01(a)];
      }
    } else if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return [r / 255, g / 255, b / 255, clamp01(a)];
      }
    }
  }

  const rgbMatch = raw.match(/^rgba?\(\s*([0-9.]+)\s*[, ]\s*([0-9.]+)\s*[, ]\s*([0-9.]+)(?:\s*[,/]\s*([0-9.%]+))?\s*\)$/);
  if (rgbMatch) {
    const r = clamp01(Number(rgbMatch[1]) / 255);
    const g = clamp01(Number(rgbMatch[2]) / 255);
    const b = clamp01(Number(rgbMatch[3]) / 255);
    let a = 1;
    if (rgbMatch[4] !== undefined) {
      a = rgbMatch[4].endsWith('%')
        ? clamp01(Number(rgbMatch[4].slice(0, -1)) / 100)
        : clamp01(Number(rgbMatch[4]));
    }
    return [r, g, b, a];
  }

  return [...fallback];
}

function clamp01(v) {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Computes the world-space axis-aligned frustum bounds visible inside the current screen viewport,
 * expanded by `marginPx` in screen pixels so halos, thick edges, and arrowheads never pop abruptly.
 */
export function computeWorldViewportBounds({
  width = 800,
  height = 600,
  panX = 0,
  panY = 0,
  zoom = 1,
  marginPx = 48,
} = {}) {
  const safeZoom = Math.max(0.005, Number(zoom) || 1);
  const w = Math.max(1, Number(width) || 1);
  const h = Math.max(1, Number(height) || 1);
  const margin = Math.max(0, Number(marginPx) || 0);
  return {
    minX: (-margin - panX) / safeZoom,
    maxX: (w + margin - panX) / safeZoom,
    minY: (-margin - panY) / safeZoom,
    maxY: (h + margin - panY) / safeZoom,
  };
}

export function isNodeInsideFrustum(node, bounds) {
  if (!node || !bounds) return false;
  const r = Math.max(2, Number(node.radius) || 8) + 12;
  return (
    node.x + r >= bounds.minX &&
    node.x - r <= bounds.maxX &&
    node.y + r >= bounds.minY &&
    node.y - r <= bounds.maxY
  );
}

/**
 * Axis-aligned bounding box + Liang-Barsky style segment-vs-frustum intersection test
 * so long cross-screen edges whose endpoints lie outside the viewport are still drawn accurately.
 */
export function isSegmentIntersectingFrustum(x0, y0, x1, y1, bounds) {
  if (!bounds) return false;
  const segMinX = x0 < x1 ? x0 : x1;
  const segMaxX = x0 > x1 ? x0 : x1;
  const segMinY = y0 < y1 ? y0 : y1;
  const segMaxY = y0 > y1 ? y0 : y1;
  if (segMaxX < bounds.minX || segMinX > bounds.maxX || segMaxY < bounds.minY || segMinY > bounds.maxY) {
    return false;
  }
  const dx = x1 - x0;
  const dy = y1 - y0;
  let t0 = 0;
  let t1 = 1;
  const checks = [
    [-dx, x0 - bounds.minX],
    [dx, bounds.maxX - x0],
    [-dy, y0 - bounds.minY],
    [dy, bounds.maxY - y0],
  ];
  for (let i = 0; i < 4; i++) {
    const p = checks[i][0];
    const q = checks[i][1];
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 <= t1;
}

/**
 * Spatial Uniform Grid Index for O(1) average pointer picking across 10,000+ graph nodes.
 */
export function buildSpatialPickIndex(nodes = [], cellSize = 96) {
  const safeCell = Math.max(16, Number(cellSize) || 96);
  const buckets = new Map();
  let maxRadius = 8;

  for (let idx = 0; idx < nodes.length; idx++) {
    const node = nodes[idx];
    if (!node || !Number.isFinite(node.x) || !Number.isFinite(node.y)) continue;
    const r = Math.max(2, Number(node.radius) || 8);
    if (r > maxRadius) maxRadius = r;
    const minCellX = Math.floor((node.x - r) / safeCell);
    const maxCellX = Math.floor((node.x + r) / safeCell);
    const minCellY = Math.floor((node.y - r) / safeCell);
    const maxCellY = Math.floor((node.y + r) / safeCell);
    for (let cx = minCellX; cx <= maxCellX; cx++) {
      for (let cy = minCellY; cy <= maxCellY; cy++) {
        const key = `${cx}:${cy}`;
        let list = buckets.get(key);
        if (!list) {
          list = [];
          buckets.set(key, list);
        }
        list.push(idx);
      }
    }
  }

  return {
    cellSize: safeCell,
    maxRadius,
    nodeCount: nodes.length,
    bucketCount: buckets.size,
    query(worldX, worldY, zoom = 1) {
      if (!nodes.length || !Number.isFinite(worldX) || !Number.isFinite(worldY)) return null;
      const pad = 6 / Math.max(0.015, Number(zoom) || 1);
      const searchPad = maxRadius + pad;
      const minCx = Math.floor((worldX - searchPad) / safeCell);
      const maxCx = Math.floor((worldX + searchPad) / safeCell);
      const minCy = Math.floor((worldY - searchPad) / safeCell);
      const maxCy = Math.floor((worldY + searchPad) / safeCell);
      let bestIdx = -1;
      for (let cx = minCx; cx <= maxCx; cx++) {
        for (let cy = minCy; cy <= maxCy; cy++) {
          const list = buckets.get(`${cx}:${cy}`);
          if (!list) continue;
          for (let i = list.length - 1; i >= 0; i--) {
            const nodeIdx = list[i];
            if (nodeIdx <= bestIdx) continue;
            const candidate = nodes[nodeIdx];
            const hitRadius = (Number(candidate.radius) || 8) + pad;
            const dx = worldX - candidate.x;
            const dy = worldY - candidate.y;
            if (dx * dx + dy * dy <= hitRadius * hitRadius) {
              bestIdx = nodeIdx;
            }
          }
        }
      }
      return bestIdx >= 0 ? nodes[bestIdx] : null;
    },
  };
}

/**
 * Pure WebGL batch geometry builder:
 * Generates two interleaved Float32Array buffers in world space:
 * 1. `edgeVertices`: triangles for anti-aliased thick segments + directional arrowheads + RG super-bubble rings
 *    Layout per vertex (9 floats): [worldX, worldY, r, g, b, a, edgeCoordV, dashPeriod, dashRatio]
 *    - `edgeCoordV` in [-1, 1] across line width for smooth fragment anti-aliasing (0 for solid triangles)
 *    - `dashPeriod` > 0 enables procedural dashed edges along segment length `dashCoordU`
 *    Actually let's use 8 floats per edge vertex: [worldX, worldY, r, g, b, a, crossV, alongU]
 *    where `alongU >= 0` means dashed pattern (fract(alongU) > 0.55 discards) and `alongU < 0` means solid!
 *
 * 2. `nodeVertices`: billboards (6 vertices / 2 triangles per node) rendered via SDF circle/ring/halo/ghost shader
 *    Layout per vertex (13 floats):
 *    [centerX, centerY, cornerX, cornerY, outerRadius, coreRadius, fillR, fillG, fillB, strokeR, strokeG, strokeB, packedStyle]
 *    Wait — passing alpha & halo cleanly is even simpler with 16 floats per vertex (64-byte aligned cache line!):
 *    [centerX, centerY, localX, localY, coreRadius, quadRadius,
 *     fillR, fillG, fillB, fillA,
 *     strokeR, strokeG, strokeB, strokeWidth,
 *     haloAlpha, styleCode]
 *    styleCode: 0 = solid/atlas, 1 = minimal, 2 = constellation (soft glow), 3 = ghost (dashed ring), 4 = rgBubble (large translucent cluster bubble)
 */
export const EDGE_VERTEX_FLOATS = 8;
export const NODE_VERTEX_FLOATS = 16;

export function buildWebglGraphBatches({
  nodes = [],
  edges = [],
  superBubbles = [],
  trophicBands = [],
  width = 800,
  height = 600,
  panX = 0,
  panY = 0,
  zoom = 1,
  visualStyle = 'atlas',
  linkOpacity = 0.5,
  isDark = false,
  accentColor = '#2c7458',
  palette = [],
  hoveredId = null,
  activeNeighbors = null,
  activeCommunity = '',
  pathNodeSet = null,
  pathEdgeSet = null,
  cullFrustum = true,
} = {}) {
  const safeZoom = Math.max(0.015, Number(zoom) || 1);
  const bounds = computeWorldViewportBounds({ width, height, panX, panY, zoom: safeZoom, marginPx: 64 });
  const accentRgba = parseCssColorToRgba(accentColor, isDark ? [0.59, 0.835, 0.76, 1] : [0.17, 0.455, 0.345, 1]);
  const defaultPalette = isDark
    ? ['#97d5c2', '#8ec7ee', '#ebb986', '#ccb3e8', '#98d6ce', '#e6acc0']
    : ['#2c7458', '#347baa', '#9e5d36', '#7b5896', '#3d7a72', '#a1546c'];
  const parsedPalette = (palette.length ? palette : defaultPalette).map(c => parseCssColorToRgba(c));
  const pathGoldRgba = parseCssColorToRgba(isDark ? '#fbbf24' : '#d97706');
  const dimmedEdgeRgba = isDark ? [150 / 255, 168 / 255, 160 / 255, 0.14] : [100 / 255, 125 / 255, 114 / 255, 0.14];
  const normalEdgeRgba = isDark ? [165 / 255, 212 / 255, 196 / 255, 0.42] : [56 / 255, 110 / 255, 88 / 255, 0.34];
  const ghostFillRgba = parseCssColorToRgba(isDark ? '#2b3135' : '#fbfaf6');
  const ghostBaseRgba = parseCssColorToRgba(isDark ? '#dfb573' : '#b87628');
  const minimalFillRgba = parseCssColorToRgba(isDark ? '#202326' : '#ffffff');
  const normalStrokeRgba = parseCssColorToRgba(isDark ? '#1e2426' : '#ffffff');

  // Pre-size dynamic float collector
  const edgeFloats = [];
  const nodeFloats = [];

  function pushEdgeVertex(wx, wy, r, g, b, a, crossV, alongU) {
    edgeFloats.push(wx, wy, r, g, b, a, crossV, alongU);
  }

  function pushQuadSegment(x0, y0, x1, y1, halfWidth, r, g, b, a, dashPeriodWorld = 0) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len < 1e-4) return;
    const nx = (-dy / len) * halfWidth;
    const ny = (dx / len) * halfWidth;
    const u0 = dashPeriodWorld > 0 ? 0 : -1;
    const u1 = dashPeriodWorld > 0 ? len / dashPeriodWorld : -1;

    const ax = x0 + nx;
    const ay = y0 + ny;
    const bx = x0 - nx;
    const by = y0 - ny;
    const cx = x1 + nx;
    const cy = y1 + ny;
    const dxPt = x1 - nx;
    const dyPt = y1 - ny;

    pushEdgeVertex(ax, ay, r, g, b, a, 1, u0);
    pushEdgeVertex(bx, by, r, g, b, a, -1, u0);
    pushEdgeVertex(cx, cy, r, g, b, a, 1, u1);

    pushEdgeVertex(bx, by, r, g, b, a, -1, u0);
    pushEdgeVertex(dxPt, dyPt, r, g, b, a, -1, u1);
    pushEdgeVertex(cx, cy, r, g, b, a, 1, u1);
  }

  function pushSolidTriangle(x0, y0, x1, y1, x2, y2, r, g, b, a) {
    pushEdgeVertex(x0, y0, r, g, b, a, 0, -1);
    pushEdgeVertex(x1, y1, r, g, b, a, 0, -1);
    pushEdgeVertex(x2, y2, r, g, b, a, 0, -1);
  }

  function pushNodeQuad(cx, cy, coreRadius, quadRadius, fillRgba, strokeRgba, strokeWidth, haloAlpha, styleCode) {
    const corners = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, -1],
      [1, 1],
      [-1, 1],
    ];
    for (let i = 0; i < 6; i++) {
      const lx = corners[i][0];
      const ly = corners[i][1];
      nodeFloats.push(
        cx,
        cy,
        lx,
        ly,
        coreRadius,
        quadRadius,
        fillRgba[0],
        fillRgba[1],
        fillRgba[2],
        fillRgba[3],
        strokeRgba[0],
        strokeRgba[1],
        strokeRgba[2],
        strokeWidth,
        haloAlpha,
        styleCode
      );
    }
  }

  // Optional trophic horizontal bands (ALGO-003) rendered in background batch
  for (const band of trophicBands) {
    const bandRgba = parseCssColorToRgba(band.color, [0.5, 0.7, 0.6, 0.08]);
    const left = -420;
    const right = 420;
    const top = band.y - 38;
    const bottom = band.y + 38;
    pushSolidTriangle(left, top, right, top, right, bottom, bandRgba[0], bandRgba[1], bandRgba[2], bandRgba[3]);
    pushSolidTriangle(left, top, right, bottom, left, bottom, bandRgba[0], bandRgba[1], bandRgba[2], bandRgba[3]);
    const lineRgba = isDark ? [155 / 255, 212 / 255, 194 / 255, 0.22] : [44 / 255, 116 / 255, 88 / 255, 0.18];
    pushQuadSegment(left, band.y, right, band.y, 0.6 / safeZoom, lineRgba[0], lineRgba[1], lineRgba[2], lineRgba[3], 11 / safeZoom);
  }

  // Optional RG Super-Bubbles (ALGO-007) rendered as translucent SDF circles with dashed perimeter
  for (let bIdx = 0; bIdx < superBubbles.length; bIdx++) {
    const bubble = superBubbles[bIdx];
    const bubbleStroke = parsedPalette[bIdx % parsedPalette.length];
    const bubbleRadius = Math.max(46, Math.min(135, 36 + Math.sqrt(bubble.memberCount || 1) * 24));
    const bubbleFill = isDark ? [151 / 255, 213 / 255, 194 / 255, 0.09] : [44 / 255, 116 / 255, 88 / 255, 0.065];
    pushNodeQuad(
      bubble.centroidX,
      bubble.centroidY,
      bubbleRadius,
      bubbleRadius + 3 / safeZoom,
      bubbleFill,
      bubbleStroke,
      1.6 / safeZoom,
      0,
      4
    );
  }

  let visibleEdges = 0;
  let culledEdges = 0;
  const zoomScaleWidth = Math.pow(safeZoom, 0.35);
  const arrowZoomScale = Math.pow(safeZoom, 0.25);

  for (let i = 0; i < edges.length; i++) {
    const edge = edges[i];
    const s = edge.sourceNode;
    const t = edge.targetNode;
    if (!s || !t) continue;

    if (cullFrustum && !isSegmentIntersectingFrustum(s.x, s.y, t.x, t.y, bounds)) {
      culledEdges++;
      continue;
    }
    visibleEdges++;

    const inPath = Boolean(
      pathEdgeSet && (pathEdgeSet.has(edge.id) || (pathNodeSet?.has(edge.source) && pathNodeSet?.has(edge.target)))
    );
    const inCommunity =
      !activeCommunity ||
      (activeCommunity === '__bridges__'
        ? s.isBridge || t.isBridge
        : s.communityId === activeCommunity && t.communityId === activeCommunity);
    const isSpotlight = inPath || !hoveredId || edge.source === hoveredId || edge.target === hoveredId;
    const isDimmed = (pathNodeSet && !inPath) || !inCommunity || s.dimmed || t.dimmed || (hoveredId && !isSpotlight);

    const baseRgba = inPath
      ? pathGoldRgba
      : isDimmed
        ? dimmedEdgeRgba
        : hoveredId && isSpotlight
          ? accentRgba
          : normalEdgeRgba;

    const alphaMultiplier = inPath ? 1 : clamp01(Number(linkOpacity) || 0.5);
    const finalAlpha = clamp01(baseRgba[3] * (inPath ? 1 : alphaMultiplier / 0.5));
    const lineWidth = ((inPath ? 3.2 : isSpotlight && hoveredId ? 2.1 : 1.35) / zoomScaleWidth) * 0.55;
    const aaHalfWidth = Math.max(lineWidth, 0.85 / safeZoom);
    const dashPeriod = edge.ghost || edge.kind === 'tag' ? 8 / safeZoom : 0;

    pushQuadSegment(s.x, s.y, t.x, t.y, aaHalfWidth, baseRgba[0], baseRgba[1], baseRgba[2], finalAlpha, dashPeriod);

    // Directional arrowhead (skip in ultra-dense far-zoom LOD when > 2,500 edges unless spotlight/path)
    if (edge.kind !== 'tag' && (inPath || (hoveredId && isSpotlight) || safeZoom >= 0.22 || edges.length <= 2500)) {
      const dx = t.x - s.x;
      const dy = t.y - s.y;
      const dist = Math.hypot(dx, dy);
      if (dist > (t.radius || 8) + (s.radius || 8) + 8) {
        const angle = Math.atan2(dy, dx);
        const ax = t.x - Math.cos(angle) * ((t.radius || 8) + 3);
        const ay = t.y - Math.sin(angle) * ((t.radius || 8) + 3);
        const arrowLen = 5.5 / arrowZoomScale;
        pushSolidTriangle(
          ax,
          ay,
          ax - arrowLen * Math.cos(angle - 0.42),
          ay - arrowLen * Math.sin(angle - 0.42),
          ax - arrowLen * Math.cos(angle + 0.42),
          ay - arrowLen * Math.sin(angle + 0.42),
          baseRgba[0],
          baseRgba[1],
          baseRgba[2],
          finalAlpha
        );
      }
    }
  }

  // Sort nodes so hubs, center, path, and hovered nodes render on top
  const orderedNodes = [...nodes].sort(
    (first, second) =>
      Number(first.id === hoveredId) - Number(second.id === hoveredId) ||
      Number(Boolean(pathNodeSet?.has(first.id))) - Number(Boolean(pathNodeSet?.has(second.id))) ||
      Number(Boolean(first.isCenter)) - Number(Boolean(second.isCenter)) ||
      (first.degree || 0) - (second.degree || 0)
  );

  let visibleNodes = 0;
  let culledNodes = 0;

  for (let i = 0; i < orderedNodes.length; i++) {
    const node = orderedNodes[i];
    if (cullFrustum && !isNodeInsideFrustum(node, bounds)) {
      culledNodes++;
      continue;
    }
    visibleNodes++;

    const isHovered = node.id === hoveredId;
    const inPath = Boolean(pathNodeSet?.has(node.id));
    const inCommunity =
      !activeCommunity ||
      (activeCommunity === '__bridges__' ? node.isBridge : node.communityId === activeCommunity);
    const inSpotlight = inPath || !hoveredId || Boolean(activeNeighbors?.has(node.id)) || isHovered;
    const isDimmed = (pathNodeSet && !inPath) || !inCommunity || node.dimmed || !inSpotlight;

    const baseRgba = inPath
      ? pathGoldRgba
      : visualStyle === 'minimal' || node.isCenter
        ? accentRgba
        : node.ghost
          ? ghostBaseRgba
          : parsedPalette[(node.colorGroup || 0) % parsedPalette.length];

    const nodeAlpha = isDimmed ? 0.25 : 1;
    const radius = Math.max(2, Number(node.radius) || 8);
    const hasHalo = Boolean(node.isCenter || isHovered || inPath);
    const haloPad = hasHalo ? (isHovered || inPath ? 6.5 : 5) : visualStyle === 'constellation' && !node.ghost ? 5.5 : 1.5 / safeZoom;
    const haloAlpha = hasHalo
      ? (inPath ? (isDark ? 0.30 : 0.24) : isDark ? 0.22 : 0.18) * nodeAlpha
      : visualStyle === 'constellation' && !node.ghost
        ? 0.22 * nodeAlpha
        : 0;

    let fillRgba;
    let strokeRgba;
    let strokeWidth;
    let styleCode = 0;

    if (node.ghost) {
      fillRgba = [ghostFillRgba[0], ghostFillRgba[1], ghostFillRgba[2], nodeAlpha];
      strokeRgba = baseRgba;
      strokeWidth = 1.8;
      styleCode = 3;
    } else if (visualStyle === 'minimal') {
      fillRgba = [minimalFillRgba[0], minimalFillRgba[1], minimalFillRgba[2], nodeAlpha];
      strokeRgba = baseRgba;
      strokeWidth = node.isCenter || isHovered ? 2.2 : 1.5;
      styleCode = 1;
    } else {
      fillRgba = [baseRgba[0], baseRgba[1], baseRgba[2], nodeAlpha];
      strokeRgba = normalStrokeRgba;
      strokeWidth = node.isCenter || isHovered ? 2.2 : 1.4;
      styleCode = visualStyle === 'constellation' ? 2 : 0;
    }

    pushNodeQuad(
      node.x,
      node.y,
      radius,
      radius + haloPad + 1.5 / safeZoom,
      fillRgba,
      strokeRgba,
      strokeWidth,
      haloAlpha,
      styleCode
    );
  }

  return {
    edgeVertices: new Float32Array(edgeFloats),
    edgeVertexCount: edgeFloats.length / EDGE_VERTEX_FLOATS,
    nodeVertices: new Float32Array(nodeFloats),
    nodeVertexCount: nodeFloats.length / NODE_VERTEX_FLOATS,
    stats: {
      visibleNodes,
      culledNodes,
      visibleEdges,
      culledEdges,
      bounds,
    },
  };
}

const EDGE_VERTEX_SHADER = `
attribute vec2 a_pos;
attribute vec4 a_color;
attribute vec2 a_uv;
uniform vec2 u_resolution;
uniform vec2 u_pan;
uniform float u_zoom;
varying vec4 v_color;
varying vec2 v_uv;
void main() {
  vec2 screen = a_pos * u_zoom + u_pan;
  vec2 clip = (screen / u_resolution) * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  v_color = a_color;
  v_uv = a_uv;
}
`;

const EDGE_FRAGMENT_SHADER = `
precision mediump float;
varying vec4 v_color;
varying vec2 v_uv;
void main() {
  if (v_uv.y >= 0.0) {
    float phase = fract(v_uv.y);
    if (phase > 0.54) discard;
  }
  float dist = abs(v_uv.x);
  float aa = 1.0 - smoothstep(0.62, 1.0, dist);
  gl_FragColor = vec4(v_color.rgb, v_color.a * aa);
}
`;

const NODE_VERTEX_SHADER = `
attribute vec2 a_center;
attribute vec2 a_local;
attribute vec2 a_radii;
attribute vec4 a_fill;
attribute vec4 a_stroke;
attribute vec2 a_meta;
uniform vec2 u_resolution;
uniform vec2 u_pan;
uniform float u_zoom;
varying vec2 v_localWorld;
varying vec2 v_radii;
varying vec4 v_fill;
varying vec4 v_stroke;
varying vec2 v_meta;
varying float v_zoom;
void main() {
  float quadRadius = a_radii.y;
  vec2 worldPos = a_center + a_local * quadRadius;
  vec2 screen = worldPos * u_zoom + u_pan;
  vec2 clip = (screen / u_resolution) * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  v_localWorld = a_local * quadRadius;
  v_radii = a_radii;
  v_fill = a_fill;
  v_stroke = a_stroke;
  v_meta = a_meta;
  v_zoom = u_zoom;
}
`;

const NODE_FRAGMENT_SHADER = `
precision mediump float;
varying vec2 v_localWorld;
varying vec2 v_radii;
varying vec4 v_fill;
varying vec4 v_stroke;
varying vec2 v_meta;
varying float v_zoom;
void main() {
  float d = length(v_localWorld);
  float coreR = v_radii.x;
  float quadR = v_radii.y;
  if (d > quadR) discard;

  float px = 1.15 / max(0.02, v_zoom);
  float strokeW = v_stroke.w;
  float haloAlpha = v_meta.x;
  float styleCode = v_meta.y;

  // Style 4: RG Super-Bubble (translucent disk + dashed perimeter)
  if (styleCode > 3.5) {
    float angle = atan(v_localWorld.y, v_localWorld.x);
    float dashes = fract((angle + 3.14159265) * 9.0 / 6.2831853);
    float inDisk = 1.0 - smoothstep(coreR - px, coreR + px, d);
    float ringMask = (1.0 - smoothstep(strokeW * 0.65, strokeW * 0.65 + px, abs(d - coreR))) * (dashes < 0.58 ? 1.0 : 0.0);
    vec3 col = mix(v_fill.rgb, v_stroke.rgb, clamp(ringMask, 0.0, 1.0));
    float alpha = max(inDisk * v_fill.a, ringMask * 0.85);
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(col, alpha);
    return;
  }

  // Outer halo / constellation glow
  float haloMask = 0.0;
  if (haloAlpha > 0.001 && d > coreR - px) {
    float t = clamp((d - coreR) / max(0.001, quadR - coreR), 0.0, 1.0);
    haloMask = (1.0 - smoothstep(0.0, 1.0, t)) * haloAlpha;
  }

  float innerEdge = max(0.0, coreR - strokeW);
  float outerMask = 1.0 - smoothstep(coreR - px, coreR + px, d);
  float coreFillMask = 1.0 - smoothstep(innerEdge - px, innerEdge + px, d);
  float borderMask = clamp(outerMask - coreFillMask, 0.0, 1.0);

  if (styleCode > 2.5 && styleCode < 3.5) {
    // Ghost node: dashed stroke perimeter
    float angle = atan(v_localWorld.y, v_localWorld.x);
    float dashPhase = fract((angle + 3.14159265) * 6.0 / 6.2831853);
    if (dashPhase > 0.6) borderMask = 0.0;
  }

  vec3 haloColor = styleCode > 0.5 && styleCode < 1.5 ? v_stroke.rgb : v_fill.rgb;
  vec3 nodeRgb = mix(v_stroke.rgb, v_fill.rgb, coreFillMask);
  float nodeAlpha = (coreFillMask + borderMask) * v_fill.a;

  vec3 outRgb = nodeAlpha > 0.01 ? mix(haloColor, nodeRgb, clamp(nodeAlpha / max(0.001, nodeAlpha + haloMask), 0.0, 1.0)) : haloColor;
  float outAlpha = clamp(nodeAlpha + haloMask * (1.0 - outerMask), 0.0, 1.0);
  if (outAlpha < 0.004) discard;
  gl_FragColor = vec4(outRgb, outAlpha);
}
`;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('WebGL createShader returned null');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) || 'unknown shader compile error';
    gl.deleteShader(shader);
    throw new Error(info);
  }
  return shader;
}

function createProgram(gl, vsSource, fsSource) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
  let fs = null;
  try {
    fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
    const program = gl.createProgram();
    if (!program) throw new Error('WebGL createProgram returned null');
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const info = gl.getProgramInfoLog(program) || 'unknown program link error';
      gl.deleteProgram(program);
      throw new Error(info);
    }
    return { program, vs, fs };
  } catch (err) {
    gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    throw err;
  }
}

/**
 * Hardware-accelerated WebGL2 / WebGL1 renderer bound to a dedicated `<canvas class="graph-webgl-layer">`
 * with deterministic context-loss detection and complete GPU buffer/shader/context disposal.
 */
export class GraphWebglRenderer {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.options = options;
    this.gl = null;
    this.backendVersion = '';
    this.available = false;
    this.contextLost = false;
    this.disposed = false;
    this.fallbackReason = '';
    this.edgeProgramInfo = null;
    this.nodeProgramInfo = null;
    this.edgeBuffer = null;
    this.nodeBuffer = null;
    this.events = new AbortController();

    this._initContext();
  }

  _initContext() {
    if (!this.canvas || typeof this.canvas.getContext !== 'function') {
      this.available = false;
      this.fallbackReason = 'canvas-unavailable';
      return;
    }

    this.canvas.addEventListener(
      'webglcontextlost',
      event => {
        event.preventDefault();
        this.contextLost = true;
        this.available = false;
        this.fallbackReason = 'webgl-context-lost';
        this.options.onContextLost?.('webgl-context-lost');
      },
      { signal: this.events.signal }
    );

    this.canvas.addEventListener(
      'webglcontextrestored',
      () => {
        if (this.disposed) return;
        this.contextLost = false;
        if (this._setupGpuPipeline()) {
          this.available = true;
          this.fallbackReason = '';
          this.options.onContextRestored?.();
        }
      },
      { signal: this.events.signal }
    );

    const ctxAttrs = {
      alpha: true,
      antialias: true,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: Boolean(this.options.preserveDrawingBuffer ?? true),
      powerPreference: 'high-performance',
    };

    let gl = null;
    let version = '';
    if (!this.options.forceDisableWebgl) {
      try {
        gl = this.canvas.getContext('webgl2', ctxAttrs);
        if (gl) version = 'webgl2';
      } catch {}
      if (!gl) {
        try {
          gl = this.canvas.getContext('webgl', ctxAttrs) || this.canvas.getContext('experimental-webgl', ctxAttrs);
          if (gl) version = 'webgl1';
        } catch {}
      }
    }

    if (!gl) {
      this.available = false;
      this.fallbackReason = this.options.forceDisableWebgl ? 'forced-canvas2d' : 'webgl-unsupported';
      return;
    }

    this.gl = gl;
    this.backendVersion = version;
    if (this._setupGpuPipeline()) {
      this.available = true;
      this.fallbackReason = '';
    }
  }

  _setupGpuPipeline() {
    const gl = this.gl;
    if (!gl) return false;
    try {
      const edgeProg = createProgram(gl, EDGE_VERTEX_SHADER, EDGE_FRAGMENT_SHADER);
      const nodeProg = createProgram(gl, NODE_VERTEX_SHADER, NODE_FRAGMENT_SHADER);
      this.edgeProgramInfo = {
        ...edgeProg,
        attribs: {
          pos: gl.getAttribLocation(edgeProg.program, 'a_pos'),
          color: gl.getAttribLocation(edgeProg.program, 'a_color'),
          uv: gl.getAttribLocation(edgeProg.program, 'a_uv'),
        },
        uniforms: {
          resolution: gl.getUniformLocation(edgeProg.program, 'u_resolution'),
          pan: gl.getUniformLocation(edgeProg.program, 'u_pan'),
          zoom: gl.getUniformLocation(edgeProg.program, 'u_zoom'),
        },
      };
      this.nodeProgramInfo = {
        ...nodeProg,
        attribs: {
          center: gl.getAttribLocation(nodeProg.program, 'a_center'),
          local: gl.getAttribLocation(nodeProg.program, 'a_local'),
          radii: gl.getAttribLocation(nodeProg.program, 'a_radii'),
          fill: gl.getAttribLocation(nodeProg.program, 'a_fill'),
          stroke: gl.getAttribLocation(nodeProg.program, 'a_stroke'),
          meta: gl.getAttribLocation(nodeProg.program, 'a_meta'),
        },
        uniforms: {
          resolution: gl.getUniformLocation(nodeProg.program, 'u_resolution'),
          pan: gl.getUniformLocation(nodeProg.program, 'u_pan'),
          zoom: gl.getUniformLocation(nodeProg.program, 'u_zoom'),
        },
      };
      this.edgeBuffer = gl.createBuffer();
      this.nodeBuffer = gl.createBuffer();
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      return true;
    } catch (err) {
      this.available = false;
      this.fallbackReason = `shader-init-failed:${err.message || String(err)}`;
      return false;
    }
  }

  resize(width, height, dpr = 1) {
    if (!this.canvas || this.disposed) return;
    const pixelW = Math.round(width * dpr);
    const pixelH = Math.round(height * dpr);
    if (this.canvas.width !== pixelW || this.canvas.height !== pixelH) {
      this.canvas.width = pixelW;
      this.canvas.height = pixelH;
      this.canvas.style.width = width + 'px';
      this.canvas.style.height = height + 'px';
    }
  }

  clear() {
    const gl = this.gl;
    if (!gl || !this.available || this.contextLost || this.disposed) return false;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return true;
  }

  renderBatches(batches, { width = 800, height = 600, panX = 0, panY = 0, zoom = 1 } = {}) {
    const gl = this.gl;
    if (!gl || !this.available || this.contextLost || this.disposed) return false;
    if (typeof gl.isContextLost === 'function' && gl.isContextLost()) {
      this.contextLost = true;
      this.available = false;
      this.fallbackReason = 'webgl-context-lost';
      return false;
    }

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // 1. Draw batched edges & triangles
    if (batches.edgeVertexCount > 0 && this.edgeProgramInfo) {
      const ep = this.edgeProgramInfo;
      gl.useProgram(ep.program);
      gl.uniform2f(ep.uniforms.resolution, width, height);
      gl.uniform2f(ep.uniforms.pan, panX, panY);
      gl.uniform1f(ep.uniforms.zoom, zoom);

      gl.bindBuffer(gl.ARRAY_BUFFER, this.edgeBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, batches.edgeVertices, gl.DYNAMIC_DRAW);

      const stride = EDGE_VERTEX_FLOATS * 4;
      if (ep.attribs.pos >= 0) {
        gl.enableVertexAttribArray(ep.attribs.pos);
        gl.vertexAttribPointer(ep.attribs.pos, 2, gl.FLOAT, false, stride, 0);
      }
      if (ep.attribs.color >= 0) {
        gl.enableVertexAttribArray(ep.attribs.color);
        gl.vertexAttribPointer(ep.attribs.color, 4, gl.FLOAT, false, stride, 8);
      }
      if (ep.attribs.uv >= 0) {
        gl.enableVertexAttribArray(ep.attribs.uv);
        gl.vertexAttribPointer(ep.attribs.uv, 2, gl.FLOAT, false, stride, 24);
      }
      gl.drawArrays(gl.TRIANGLES, 0, batches.edgeVertexCount);
      if (ep.attribs.pos >= 0) gl.disableVertexAttribArray(ep.attribs.pos);
      if (ep.attribs.color >= 0) gl.disableVertexAttribArray(ep.attribs.color);
      if (ep.attribs.uv >= 0) gl.disableVertexAttribArray(ep.attribs.uv);
    }

    // 2. Draw batched SDF nodes & super-bubbles
    if (batches.nodeVertexCount > 0 && this.nodeProgramInfo) {
      const np = this.nodeProgramInfo;
      gl.useProgram(np.program);
      gl.uniform2f(np.uniforms.resolution, width, height);
      gl.uniform2f(np.uniforms.pan, panX, panY);
      gl.uniform1f(np.uniforms.zoom, zoom);

      gl.bindBuffer(gl.ARRAY_BUFFER, this.nodeBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, batches.nodeVertices, gl.DYNAMIC_DRAW);

      const stride = NODE_VERTEX_FLOATS * 4;
      const bindAttr = (loc, size, offsetBytes) => {
        if (loc >= 0) {
          gl.enableVertexAttribArray(loc);
          gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offsetBytes);
        }
      };
      bindAttr(np.attribs.center, 2, 0);
      bindAttr(np.attribs.local, 2, 8);
      bindAttr(np.attribs.radii, 2, 16);
      bindAttr(np.attribs.fill, 4, 24);
      bindAttr(np.attribs.stroke, 4, 40);
      bindAttr(np.attribs.meta, 2, 56);

      gl.drawArrays(gl.TRIANGLES, 0, batches.nodeVertexCount);

      for (const loc of Object.values(np.attribs)) {
        if (loc >= 0) gl.disableVertexAttribArray(loc);
      }
    }

    return true;
  }

  simulateContextLoss() {
    const ext = this.gl?.getExtension?.('WEBGL_lose_context');
    if (ext) {
      ext.loseContext();
      return true;
    }
    this.contextLost = true;
    this.available = false;
    this.fallbackReason = 'webgl-context-lost';
    this.options.onContextLost?.('webgl-context-lost');
    return false;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.events.abort();
    const gl = this.gl;
    if (gl) {
      try {
        if (this.edgeBuffer) gl.deleteBuffer(this.edgeBuffer);
        if (this.nodeBuffer) gl.deleteBuffer(this.nodeBuffer);
        if (this.edgeProgramInfo) {
          gl.deleteProgram(this.edgeProgramInfo.program);
          gl.deleteShader(this.edgeProgramInfo.vs);
          gl.deleteShader(this.edgeProgramInfo.fs);
        }
        if (this.nodeProgramInfo) {
          gl.deleteProgram(this.nodeProgramInfo.program);
          gl.deleteShader(this.nodeProgramInfo.vs);
          gl.deleteShader(this.nodeProgramInfo.fs);
        }
        if (!this.contextLost) {
          const loseExt = gl.getExtension?.('WEBGL_lose_context');
          loseExt?.loseContext?.();
        }
      } catch {}
    }
    this.edgeBuffer = null;
    this.nodeBuffer = null;
    this.edgeProgramInfo = null;
    this.nodeProgramInfo = null;
    this.gl = null;
    this.available = false;
    if (this.canvas) {
      this.canvas.width = 0;
      this.canvas.height = 0;
    }
  }
}
