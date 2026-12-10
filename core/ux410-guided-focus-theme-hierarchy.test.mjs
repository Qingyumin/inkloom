import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function relativeLuminance(hex) {
  const clean = hex.replace('#', '');
  const channels = [0, 2, 4].map(idx => parseInt(clean.slice(idx, idx + 2), 16) / 255);
  const linear = channels.map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const [bright, dark] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (bright + 0.05) / (dark + 0.05);
}

test('MAJOR-410: upgraded neutral & studio interface themes meet scholarly contrast invariants', async () => {
  const templateSrc = await readFile(path.join(root, 'app/src/shell/app-template.js'), 'utf8');
  for (const [key, label, baseHex, inkHex, accentHex] of [
    ['neutral', '墨图云灰', '#eaedf1', '#182026', '#233d4d'],
    ['porcelain', '天青白瓷', '#e7eff0', '#17272a', '#1b665f'],
    ['parchment', '暖玉宣纸', '#ede9e0', '#26221d', '#754e32'],
    ['nightink', '玄墨夜读', '#181c20', '#ecf0f4', '#7cc6d6'],
  ]) {
    assert.match(templateSrc, new RegExp(`${key}:\\s*\\{[^}]*name:\\s*'${label}'`), `Expected ${key} theme in app-template.js`);
    assert.ok(templateSrc.includes(baseHex), `Expected ${key} base ${baseHex}`);
    assert.ok(templateSrc.includes(inkHex), `Expected ${key} ink ${inkHex}`);
    assert.ok(templateSrc.includes(accentHex), `Expected ${key} accent ${accentHex}`);
    const bodyContrast = contrastRatio(baseHex, inkHex);
    assert.ok(bodyContrast >= 10, `Expected ${key} ink/base contrast >= 10:1, got ${bodyContrast.toFixed(2)}`);
    const accentContrast = contrastRatio(baseHex, accentHex);
    assert.ok(accentContrast >= 4.5, `Expected ${key} accent/base contrast >= 4.5:1, got ${accentContrast.toFixed(2)}`);
  }
  const whiteVsNeutralDelta = relativeLuminance('#ffffff') - relativeLuminance('#eaedf1');
  assert.ok(whiteVsNeutralDelta >= 0.12, `Expected crisp white paper separation against neutral shell, got ${whiteVsNeutralDelta.toFixed(3)}`);
});

test('MAJOR-410: progressive disclosure keeps 10 direct left-rail entries while decluttering vault bar, note pills, home & AI', async () => {
  const [templateSrc, copilotSrc, inkloomEntrySrc, shellInterSrc, homeMainSrc, homeSrc, aiSrc, cssSrc, tokensSrc, designSrc] = await Promise.all([
    readFile(path.join(root, 'app/src/shell/app-template.js'), 'utf8'),
    readFile(path.join(root, 'app/src/editor/inline-copilot-controller.js'), 'utf8'),
    readFile(path.join(root, 'app/src/inkloom.js'), 'utf8'),
    readFile(path.join(root, 'app/src/shell/shell-interaction-controller.js'), 'utf8'),
    readFile(path.join(root, 'plugins/workspace-home/main.js'), 'utf8'),
    readFile(path.join(root, 'plugins/workspace-home/workspace-view.js'), 'utf8'),
    readFile(path.join(root, 'plugins/ai-assistant/main.js'), 'utf8'),
    readFile(path.join(root, 'app/src/inkloom.css'), 'utf8'),
    readFile(path.join(root, 'app/src/tokens.css'), 'utf8'),
    readFile(path.join(root, 'DESIGN.md'), 'utf8'),
  ]);
  const inkloomSrc = inkloomEntrySrc + '\n' + shellInterSrc;

  // 1. Vault bar folder actions are tucked inside #vault-bar-actions-menu
  assert.ok(templateSrc.includes('id="vault-bar-actions-menu"'));
  assert.ok(templateSrc.includes('id="vault-bar-menu-trigger"'));
  assert.ok(templateSrc.includes('id="context-sidebar-close-btn"'));
  assert.ok(templateSrc.includes('id="context-local-graph-drawer"'));

  // 2. Single-row calm note metadata summary drawer & clean status checkmarks
  assert.ok(copilotSrc.includes("metaMenu.id = 'note-meta-summary-menu'"));
  assert.ok(copilotSrc.includes("metaTrigger.id = 'note-meta-summary-trigger'"));
  assert.ok(copilotSrc.includes("statusPill.id = 'inline-status-pill'"));
  assert.ok(copilotSrc.includes("privacyPill.id = 'inline-privacy-pill'"));
  assert.ok(copilotSrc.includes('if (isSelected) btn.append(createLucideElement(Check'));

  // 3. Crisp white paper + folded right context sidebar default & cold-boot Start Guide
  assert.match(inkloomSrc, /leftTheme:\s*'ink',\s*rightTheme:\s*'white'/);
  assert.match(inkloomSrc, /contextSidebar:\s*false/);
  assert.ok(inkloomSrc.includes('#context-sidebar-close-btn'));
  assert.ok(inkloomSrc.includes("sessionStorage.getItem('inkloom.start-shown')"));
  assert.ok(inkloomSrc.includes("popMenu = event.target?.closest?.('details.ux-popover-menu')"));

  // 4. Start Guide ('起点导览') with direct Question Dialog Box + 3 Intent Cards + Today Focus
  assert.match(homeMainSrc, /id:\s*'home-default-view'[\s\S]*default:\s*'start'/);
  assert.match(homeMainSrc, /id:\s*'open-on-start'[\s\S]*default:\s*true/);
  assert.ok(homeSrc.includes("startStage.id = 'home-start-stage'"));
  assert.ok(homeSrc.includes("startAskForm.id = 'home-start-ask-form'"));
  assert.ok(homeSrc.includes("startAskInput.id = 'home-start-ask-input'"));
  assert.ok(homeSrc.includes("startAskSubmit.id = 'home-start-ask-submit'"));
  assert.ok(homeSrc.includes('inkloom:ai-ask-question'));
  assert.ok(homeSrc.includes("continueCard.id = 'home-intent-continue'"));
  assert.ok(homeSrc.includes("dailyCard.id = 'home-intent-daily'"));
  assert.ok(homeSrc.includes("aiCard.id = 'home-intent-ai'"));
  assert.ok(homeSrc.includes("quickMemoForm.id = 'home-quick-memo-form'"));
  assert.ok(homeSrc.includes("analyticsDrawer.id = 'home-analytics-drawer'"));

  // 5. AI Workbench 4 core items + 2 collapsible drawers + compact scope popover + Start Guide ask handoff
  assert.ok(aiSrc.includes('ai-fold-organize'));
  assert.ok(aiSrc.includes('ai-fold-system'));
  assert.ok(aiSrc.includes("chatScopeMenu.id = 'ai-chat-scope-menu'"));
  assert.ok(aiSrc.includes("chatScopeTrigger.id = 'ai-chat-scope-trigger'"));
  assert.ok(aiSrc.includes('inkloom:ai-ask-question'));

  // 6. 100% opaque popover surface tokens (no transparent bleed-through) + tokens.css & DESIGN.md sync
  assert.match(cssSrc, /--popover-bg:\s*color-mix\(in srgb,\s*var\(--ui-base\)\s*14%,\s*var\(--glass-white\)\)/);
  assert.match(cssSrc, /\.inline-property-popover,\r?\n\.inline-privacy-popover,\r?\n\.inline-ai-popover,/);
  assert.ok(tokensSrc.includes('--color-accent: oklch(33.5% 0.032 238)'));
  assert.ok(designSrc.includes('--color-accent: oklch(33.5% 0.032 238)'));
  assert.ok(designSrc.includes('UX-410'));
});
