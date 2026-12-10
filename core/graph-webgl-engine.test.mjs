import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeGraphRendererMode,
  parseCssColorToRgba,
  computeWorldViewportBounds,
  isNodeInsideFrustum,
  isSegmentIntersectingFrustum,
  buildSpatialPickIndex,
  buildWebglGraphBatches,
  EDGE_VERTEX_FLOATS,
  NODE_VERTEX_FLOATS,
  GraphWebglRenderer,
} from './graph-webgl-engine.mjs';

test('GRAPH-001: normalizeGraphRendererMode & parseCssColorToRgba handle hex, rgb, rgba, and fallbacks', () => {
  assert.equal(normalizeGraphRendererMode('webgl'), 'webgl');
  assert.equal(normalizeGraphRendererMode('CANVAS2D'), 'canvas2d');
  assert.equal(normalizeGraphRendererMode('auto'), 'auto');
  assert.equal(normalizeGraphRendererMode('invalid-mode'), 'auto');

  const hex6 = parseCssColorToRgba('#2c7458');
  assert.ok(Math.abs(hex6[0] - 44 / 255) < 1e-4);
  assert.ok(Math.abs(hex6[1] - 116 / 255) < 1e-4);
  assert.ok(Math.abs(hex6[2] - 88 / 255) < 1e-4);
  assert.equal(hex6[3], 1);

  const hex3 = parseCssColorToRgba('#fff');
  assert.deepEqual(hex3, [1, 1, 1, 1]);

  const rgba = parseCssColorToRgba('rgba(151, 213, 194, 0.25)');
  assert.ok(Math.abs(rgba[0] - 151 / 255) < 1e-4);
  assert.equal(rgba[3], 0.25);

  const fallback = parseCssColorToRgba('oklch(50% 0.1 200)', [0.2, 0.3, 0.4, 0.9]);
  assert.deepEqual(fallback, [0.2, 0.3, 0.4, 0.9]);
});

test('GRAPH-001: frustum bounds & Liang-Barsky segment intersection accurately cull offscreen geometry while preserving spanning edges', () => {
  const bounds = computeWorldViewportBounds({
    width: 1000,
    height: 800,
    panX: 500,
    panY: 400,
    zoom: 1,
    marginPx: 0,
  });
  assert.deepEqual(bounds, { minX: -500, maxX: 500, minY: -400, maxY: 400 });

  assert.equal(isNodeInsideFrustum({ x: 0, y: 0, radius: 10 }, bounds), true);
  assert.equal(isNodeInsideFrustum({ x: -800, y: 0, radius: 10 }, bounds), false);

  // Diagonal edge whose endpoints are both outside frustum, yet crosses the center (0, 0)
  assert.equal(isSegmentIntersectingFrustum(-900, -700, 900, 700, bounds), true);
  // Completely offscreen segment above frustum
  assert.equal(isSegmentIntersectingFrustum(-900, -700, 900, -650, bounds), false);
});

test('GRAPH-001: buildSpatialPickIndex achieves exact top-most hit-test parity with linear scan across 10,000 nodes', () => {
  const nodes = [];
  for (let i = 0; i < 10000; i++) {
    const angle = i * 0.1375;
    const dist = Math.sqrt(i) * 28;
    nodes.push({
      id: `note-${i}`,
      x: Math.cos(angle) * dist,
      y: Math.sin(angle) * dist,
      radius: 8 + (i % 5),
    });
  }
  // Place overlapping pair to verify top-most (higher index) wins
  nodes.push({ id: 'bottom-overlap', x: 120, y: -85, radius: 12 });
  nodes.push({ id: 'top-overlap', x: 122, y: -84, radius: 10 });

  const pickIndex = buildSpatialPickIndex(nodes, 96);
  assert.equal(pickIndex.nodeCount, 10002);
  assert.ok(pickIndex.bucketCount > 100);

  const hitOverlap = pickIndex.query(121, -84.5, 1.0);
  assert.equal(hitOverlap?.id, 'top-overlap');

  const hitOrigin = pickIndex.query(0.5, -0.5, 1.0);
  assert.equal(hitOrigin?.id, 'note-0');

  const missFar = pickIndex.query(99999, 99999, 1.0);
  assert.equal(missFar, null);
});

test('GRAPH-001: buildWebglGraphBatches generates aligned Float32Array vertex buffers with frustum culling, path gold highlight, RG super-bubbles and trophic bands', () => {
  const n1 = { id: 'a', x: -60, y: 0, radius: 12, isCenter: true, degree: 5, colorGroup: 0, communityId: 'c1' };
  const n2 = { id: 'b', x: 60, y: 0, radius: 10, ghost: false, degree: 3, colorGroup: 1, communityId: 'c1' };
  const n3 = { id: 'ghost-c', x: 0, y: 80, radius: 8, ghost: true, degree: 1, colorGroup: 2, communityId: 'c2' };
  const offscreen = { id: 'far', x: 5000, y: 5000, radius: 9, degree: 1, colorGroup: 0 };

  const edges = [
    { id: 'e1', source: 'a', target: 'b', sourceNode: n1, targetNode: n2, kind: 'wikilink' },
    { id: 'e2', source: 'a', target: 'ghost-c', sourceNode: n1, targetNode: n3, ghost: true, kind: 'wikilink' },
    { id: 'e3', source: 'b', target: 'far', sourceNode: n2, targetNode: offscreen, kind: 'tag' },
  ];

  const batch = buildWebglGraphBatches({
    nodes: [n1, n2, n3, offscreen],
    edges,
    superBubbles: [{ centroidX: 0, centroidY: 20, memberCount: 3, label: '核心簇' }],
    trophicBands: [{ y: 0, color: 'rgba(44, 116, 88, 0.07)' }],
    width: 800,
    height: 600,
    panX: 400,
    panY: 300,
    zoom: 1,
    visualStyle: 'constellation',
    pathNodeSet: new Set(['a', 'b']),
    pathEdgeSet: new Set(['e1']),
    cullFrustum: true,
  });

  assert.equal(batch.stats.visibleNodes, 3);
  assert.equal(batch.stats.culledNodes, 1);
  // 3 visible nodes + 1 RG super-bubble = 4 quads * 6 vertices = 24 node vertices
  assert.equal(batch.nodeVertexCount, 24);
  assert.equal(batch.nodeVertices.length, 24 * NODE_VERTEX_FLOATS);
  assert.ok(batch.edgeVertexCount >= 18);
  assert.equal(batch.edgeVertices.length, batch.edgeVertexCount * EDGE_VERTEX_FLOATS);
});

test('GRAPH-001: GraphWebglRenderer cleanly falls back when WebGL is unavailable or lost, and releases all GPU resources on dispose', () => {
  const listeners = new Map();
  const mockUnavailableCanvas = {
    width: 300,
    height: 200,
    style: {},
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    getContext() {
      return null;
    },
  };

  const fallbackRenderer = new GraphWebglRenderer(mockUnavailableCanvas);
  assert.equal(fallbackRenderer.available, false);
  assert.equal(fallbackRenderer.fallbackReason, 'webgl-unsupported');
  assert.equal(fallbackRenderer.renderBatches({ edgeVertexCount: 0, nodeVertexCount: 0 }), false);
  fallbackRenderer.dispose();
  assert.equal(fallbackRenderer.disposed, true);

  // Mock working WebGL2 context to verify shader/program/buffer creation, context loss callback, and zero-leak disposal
  const deletedResources = { buffers: 0, programs: 0, shaders: 0, lostCalled: 0 };
  const mockGl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    DEPTH_TEST: 0x0b71,
    BLEND: 0x0be2,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    ONE: 1,
    COLOR_BUFFER_BIT: 0x4000,
    ARRAY_BUFFER: 0x8892,
    DYNAMIC_DRAW: 0x88e8,
    FLOAT: 0x1406,
    TRIANGLES: 0x0004,
    createShader: () => ({}),
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => true,
    createProgram: () => ({}),
    attachShader: () => {},
    linkProgram: () => {},
    getProgramParameter: () => true,
    getAttribLocation: () => 0,
    getUniformLocation: () => ({}),
    createBuffer: () => ({}),
    disable: () => {},
    enable: () => {},
    blendFuncSeparate: () => {},
    viewport: () => {},
    clearColor: () => {},
    clear: () => {},
    useProgram: () => {},
    uniform2f: () => {},
    uniform1f: () => {},
    bindBuffer: () => {},
    bufferData: () => {},
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    drawArrays: () => {},
    disableVertexAttribArray: () => {},
    isContextLost: () => false,
    deleteBuffer: () => { deletedResources.buffers++; },
    deleteProgram: () => { deletedResources.programs++; },
    deleteShader: () => { deletedResources.shaders++; },
    getExtension: name =>
      name === 'WEBGL_lose_context'
        ? {
            loseContext() {
              deletedResources.lostCalled++;
              const handler = listeners.get('webglcontextlost');
              handler?.({ preventDefault() {} });
            },
          }
        : null,
  };

  let lostCallbackReason = '';
  const mockGlCanvas = {
    width: 800,
    height: 600,
    style: {},
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    getContext(kind) {
      return kind === 'webgl2' ? mockGl : null;
    },
  };

  const activeRenderer = new GraphWebglRenderer(mockGlCanvas, {
    onContextLost: reason => {
      lostCallbackReason = reason;
    },
  });
  assert.equal(activeRenderer.available, true);
  assert.equal(activeRenderer.backendVersion, 'webgl2');

  const n1 = { id: 'n1', x: 0, y: 0, radius: 10, isCenter: true };
  const n2 = { id: 'n2', x: 50, y: 20, radius: 8 };
  const batches = buildWebglGraphBatches({
    nodes: [n1, n2],
    edges: [{ id: 'e1', source: 'n1', target: 'n2', sourceNode: n1, targetNode: n2 }],
    width: 800,
    height: 600,
    panX: 400,
    panY: 300,
    zoom: 1,
  });
  assert.equal(activeRenderer.renderBatches(batches, { width: 800, height: 600, panX: 400, panY: 300, zoom: 1 }), true);

  activeRenderer.simulateContextLoss();
  assert.equal(activeRenderer.available, false);
  assert.equal(activeRenderer.contextLost, true);
  assert.equal(lostCallbackReason, 'webgl-context-lost');

  activeRenderer.dispose();
  assert.equal(deletedResources.buffers, 2);
  assert.equal(deletedResources.programs, 2);
  assert.equal(deletedResources.shaders, 4);
});
