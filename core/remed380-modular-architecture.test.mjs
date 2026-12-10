import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

function listJsFilesRecursively(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      results.push(...listJsFilesRecursively(full));
    } else if (entry.isFile() && /\.(?:m?js)$/i.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

function extractModuleSpecifiers(code) {
  const specs = [];
  const staticRe = /\b(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  const dynamicRe = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const match of code.matchAll(staticRe)) specs.push({ kind: 'static', specifier: match[1] });
  for (const match of code.matchAll(dynamicRe)) specs.push({ kind: 'dynamic', specifier: match[1] });
  return specs;
}

test('REMED-380: app/src/shared/rich-markdown-view.js provides shared rich Markdown renderer without plugin coupling', () => {
  const sharedPath = path.join(projectRoot, 'app/src/shared/rich-markdown-view.js');
  assert.ok(fs.existsSync(sharedPath), 'shared/rich-markdown-view.js must exist');
  const code = fs.readFileSync(sharedPath, 'utf8');
  assert.match(code, /export\s+function\s+renderRichMarkdownSnippet\b/);
  assert.match(code, /export\s+function\s+renderRichMarkdownBody\b/);
  assert.match(code, /export\s+function\s+renderRichMarkdownDocument\b/);

  for (const imp of extractModuleSpecifiers(code)) {
    assert.ok(
      !imp.specifier.includes('/plugins/') && !imp.specifier.startsWith('../../../plugins'),
      `shared/rich-markdown-view.js must not import from plugins/: ${imp.specifier}`,
    );
  }
});

test('REMED-380: app/src modules never statically import plugins/* (only workbench.js dynamically loads plugin entries)', () => {
  const appSrcDir = path.join(projectRoot, 'app/src');
  const files = listJsFilesRecursively(appSrcDir);
  assert.ok(files.length >= 25, 'expected modular app/src tree');

  for (const file of files) {
    const rel = path.relative(projectRoot, file).replaceAll('\\', '/');
    const code = fs.readFileSync(file, 'utf8');
    for (const imp of extractModuleSpecifiers(code)) {
      if (!imp.specifier.startsWith('.')) continue;
      const resolved = path.resolve(path.dirname(file), imp.specifier);
      const resolvedRel = path.relative(projectRoot, resolved).replaceAll('\\', '/');
      if (resolvedRel.startsWith('plugins/')) {
        assert.equal(
          rel,
          'app/src/workbench.js',
          `${rel} must not depend on plugin source (${imp.specifier}); only workbench.js may register plugins`,
        );
        if (!resolvedRel.endsWith('/manifest.json')) {
          assert.equal(
            imp.kind,
            'dynamic',
            `workbench.js must load plugin code entries via dynamic import(), found static import: ${imp.specifier}`,
          );
        }
      }
    }
  }
});

test('REMED-380: plugins/* have zero cross-plugin imports and share app/src/shared/rich-markdown-view.js', () => {
  const pluginsDir = path.join(projectRoot, 'plugins');
  const pluginDirs = fs.readdirSync(pluginsDir, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .map(d => d.name);
  assert.ok(pluginDirs.includes('ai-assistant') && pluginDirs.includes('research-desk'));

  for (const pluginName of pluginDirs) {
    const pluginRoot = path.join(pluginsDir, pluginName);
    for (const file of listJsFilesRecursively(pluginRoot)) {
      const rel = path.relative(projectRoot, file).replaceAll('\\', '/');
      const code = fs.readFileSync(file, 'utf8');
      for (const imp of extractModuleSpecifiers(code)) {
        if (!imp.specifier.startsWith('.')) continue;
        const resolved = path.resolve(path.dirname(file), imp.specifier);
        const resolvedRel = path.relative(projectRoot, resolved).replaceAll('\\', '/');
        if (resolvedRel.startsWith('plugins/')) {
          const targetPlugin = resolvedRel.split('/')[1];
          assert.equal(
            targetPlugin,
            pluginName,
            `Cross-plugin import forbidden: ${rel} imported ${resolvedRel}`,
          );
        }
      }
    }
  }

  const aiMain = fs.readFileSync(path.join(pluginsDir, 'ai-assistant/main.js'), 'utf8');
  const researchMain = fs.readFileSync(path.join(pluginsDir, 'research-desk/main.js'), 'utf8');
  assert.match(aiMain, /app\/src\/shared\/rich-markdown-view\.js/);
  assert.match(researchMain, /app\/src\/shared\/rich-markdown-view\.js/);
});

test('REMED-380: inkloom.js monolith is decomposed into shell/, editor/, context-dock/, and lazy dialogs/', () => {
  const inkloomPath = path.join(projectRoot, 'app/src/inkloom.js');
  const inkloomLines = fs.readFileSync(inkloomPath, 'utf8').split(/\r?\n/).length;
  assert.ok(
    inkloomLines < 2600,
    `Expected app/src/inkloom.js to be decomposed well below the 9,600-line monolith (got ${inkloomLines} lines)`,
  );

  const expectedDomainModules = [
    'app/src/shared/rich-markdown-view.js',
    'app/src/shell/release-notes.js',
    'app/src/shell/app-template.js',
    'app/src/shell/vault-tree-controller.js',
    'app/src/shell/quick-switcher-docking.js',
    'app/src/editor/inline-copilot-controller.js',
    'app/src/editor/search-diagram-export.js',
    'app/src/context-dock/right-context-controller.js',
    'app/src/context-dock/reference-pane-controller.js',
    'app/src/dialogs/lazy-dialog-loader.js',
    'app/src/dialogs/vault-maintenance-dialogs.js',
    'app/src/dialogs/presenter-diff-dialogs.js',
    'app/src/dialogs/capture-import-dialogs.js',
  ];
  for (const modRel of expectedDomainModules) {
    const abs = path.join(projectRoot, modRel);
    assert.ok(fs.existsSync(abs), `Expected decomposed module to exist: ${modRel}`);
  }
});

test('REMED-380: low-frequency maintenance & presenter dialogs are excluded from startup shell HTML and loaded via dynamic import()', () => {
  const templateCode = fs.readFileSync(path.join(projectRoot, 'app/src/shell/app-template.js'), 'utf8');
  const loaderCode = fs.readFileSync(path.join(projectRoot, 'app/src/dialogs/lazy-dialog-loader.js'), 'utf8');

  const lazyDialogIds = [
    'vault-archive-dialog',
    'embed-inspector-dialog',
    'vault-replace-dialog',
    'yaml-schema-dialog',
    'asset-manager-dialog',
    'slide-presenter-dialog',
    'mindmap-presenter-dialog',
    'share-card-dialog',
    'note-diff-dialog',
    'multi-window-dialog',
    'web-clipper-dialog',
    'onenote-com-dialog',
    'release-upgrader-dialog',
  ];

  for (const id of lazyDialogIds) {
    assert.ok(
      !templateCode.includes(`id="${id}"`),
      `Startup shell template must not inline low-frequency dialog #${id}`,
    );
  }

  const dynamicSpecs = extractModuleSpecifiers(loaderCode).filter(i => i.kind === 'dynamic').map(i => i.specifier);
  assert.deepEqual(
    dynamicSpecs.sort(),
    ['./capture-import-dialogs.js', './presenter-diff-dialogs.js', './vault-maintenance-dialogs.js'],
  );

  const distAssetsDir = path.join(projectRoot, 'app/dist/assets');
  if (fs.existsSync(distAssetsDir)) {
    const builtAssets = fs.readdirSync(distAssetsDir);
    for (const prefix of ['vault-maintenance-dialogs-', 'presenter-diff-dialogs-', 'capture-import-dialogs-']) {
      assert.ok(
        builtAssets.some(name => name.startsWith(prefix) && name.endsWith('.js')),
        `Expected Vite/Rolldown lazy chunk starting with ${prefix} in app/dist/assets/`,
      );
    }
  }
});
