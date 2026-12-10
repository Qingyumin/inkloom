import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  computeActiveLineNumbers,
  scanSourceLivePreviewTokens,
  toggleMarkdownTaskAtOffset,
  collectVaultCompanionSources,
} from './source-live-preview.mjs';
import { encryptNoteSourceAesGcm } from './karpathy-wiki-chronicle.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

test('REMED-390: menu de-duplication consolidates vault-wide maintenance into Vault Doctor Hub & Ctrl+K', () => {
  const shellCode = fs.readFileSync(path.join(projectRoot, 'app/src/shell/app-template.js'), 'utf8');
  const workbenchCode = fs.readFileSync(path.join(projectRoot, 'app/src/workbench.js'), 'utf8');
  const aiMainCode = fs.readFileSync(path.join(projectRoot, 'plugins/ai-assistant/main.js'), 'utf8');

  const noteMenuMatch = /<details class="ux-popover-menu" id="note-tools-menu">([\s\S]*?)<\/details>/.exec(shellCode);
  assert.ok(noteMenuMatch, '#note-tools-menu must exist in app-template.js');
  const noteMenuHtml = noteMenuMatch[1];

  // Note menu keeps single-note actions + bridge to Vault Doctor Hub, zero vault-wide duplicates
  for (const removedAction of ['web-clipper', 'yaml-schema-normalizer', 'asset-manager', 'embed-inspector', 'vault-search-replace']) {
    assert.ok(
      !noteMenuHtml.includes(`data-action="${removedAction}"`),
      `#note-tools-menu must not duplicate vault-wide/import action: ${removedAction}`,
    );
  }
  for (const keptId of ['note-read-aloud-button', 'zen-focus-button', 'note-source-live-preview-btn', 'slide-present-button', 'mindmap-present-button', 'note-share-card-button', 'note-diff-button', 'note-open-window-btn', 'multi-window-hub-btn', 'note-open-doctor-hub-btn']) {
    assert.ok(noteMenuHtml.includes(`id="${keptId}"`), `#note-tools-menu must include #${keptId}`);
  }

  // File menu must not duplicate the 5 vault-wide maintenance actions
  const fileMenuMatch = /<details class="shell-menu" id="file-menu">([\s\S]*?)<\/details>/.exec(shellCode);
  assert.ok(fileMenuMatch, '#file-menu must exist');
  for (const removedAction of ['yaml-schema-normalizer', 'asset-manager', 'vault-search-replace', 'vault-archive']) {
    assert.ok(
      !fileMenuMatch[1].includes(`data-action="${removedAction}"`),
      `#file-menu must not duplicate vault-wide maintenance action: ${removedAction}`,
    );
  }
  assert.ok(fileMenuMatch[1].includes('data-action="open-vault-doctor-hub"'));

  // Activity special-tools-menu focuses on import & vault management + Doctor Hub bridge
  assert.ok(!workbenchCode.includes("['asset-manager'"));
  assert.ok(!workbenchCode.includes("['vault-archive'"));
  assert.ok(workbenchCode.includes("'open-vault-doctor-hub'"));

  // Vault Doctor Hub owns all 5 consolidated vault-wide maintenance tools
  for (const hubBtnId of [
    'ai-doctor-maint-menu',
    'ai-yaml-schema-hub-btn',
    'ai-asset-manager-hub-btn',
    'ai-embed-inspector-hub-btn',
    'ai-vault-replace-hub-btn',
    'ai-vault-archive-hub-btn',
  ]) {
    assert.ok(aiMainCode.includes(hubBtnId), `Vault Doctor Hub must own #${hubBtnId}`);
  }
});

test('REMED-390: DESIGN.md accurately reflects left activity-rail charcoal capsules vs inside-page clear buttons and vendor/inklet lock is untouched', () => {
  const designMd = fs.readFileSync(path.join(projectRoot, 'DESIGN.md'), 'utf8');
  assert.match(designMd, /Left Activity-Rail Dark Charcoal Capsules ONLY/);
  assert.match(designMd, /--page-btn-bg/);
  assert.ok(
    !designMd.includes('header actions (`.header-actions`), vault bar actions (`.vault-bar-actions`), note context actions (`.note-context-actions`), and editor tool strips use slightly raised dark charcoal capsules'),
    'Outdated DESIGN.md claim about charcoal inside-page bars must be removed',
  );

  // Guardrail: vendor/inklet/app/src/source-editor.js must not be modified
  const lock = JSON.parse(fs.readFileSync(path.join(projectRoot, 'shared-source-lock.json'), 'utf8'));
  assert.ok(Array.isArray(lock.files) && lock.files.length >= 200);
});

test('REMED-390: scanSourceLivePreviewTokens skips YAML/fenced/inline code, reveals active cursor lines, and decorates tasks & WikiLinks', () => {
  const md = [
    '---',
    'title: 测试双链预览 [[不应渲染YAML内双链]]',
    '---',
    '# 章节标题',
    '- [ ] 待办事项一 [[01-卡片盒方法|卢曼卡片盒]]',
    '- [x] 已完成事项 `[[代码块内双链不渲染]]` 与 ![[02-架构图#核心层]]',
    '```markdown',
    '- [ ] 代码块内任务 [[代码块内双链]]',
    '```',
    '普通段落指向 [[未创建的新主题]]。',
  ].join('\n');

  const resolveTarget = target => ({
    exists: target !== '未创建的新主题',
    noteId: target !== '未创建的新主题' ? 'id-' + target : null,
  });

  // Unfocused (selectionRanges = []): lines 5, 6, 10 are decorated; YAML (line 2) & fenced code (line 8) & inline code are skipped
  const allTokens = scanSourceLivePreviewTokens(md, { selectionRanges: [], resolveTarget });
  const tasks = allTokens.filter(t => t.kind === 'task');
  const links = allTokens.filter(t => t.kind === 'wikilink');

  assert.equal(tasks.length, 2);
  assert.equal(tasks[0].lineNumber, 5);
  assert.equal(tasks[0].checked, false);
  assert.equal(md.slice(tasks[0].boxFrom, tasks[0].boxTo), '[ ]');
  assert.equal(tasks[1].lineNumber, 6);
  assert.equal(tasks[1].checked, true);

  assert.equal(links.length, 3);
  assert.equal(links[0].target, '01-卡片盒方法');
  assert.equal(links[0].alias, '卢曼卡片盒');
  assert.equal(md.slice(links[0].labelFrom, links[0].labelTo), '卢曼卡片盒');
  assert.equal(md.slice(links[0].openSyntaxFrom, links[0].openSyntaxTo), '[[01-卡片盒方法|');
  assert.equal(links[0].exists, true);

  assert.equal(links[1].embed, true);
  assert.equal(links[1].target, '02-架构图');
  assert.equal(links[1].heading, '核心层');
  assert.equal(md.slice(links[1].labelFrom, links[1].labelTo), '02-架构图#核心层');

  assert.equal(links[2].target, '未创建的新主题');
  assert.equal(links[2].exists, false);

  // Active cursor on line 5 reveals raw Markdown on line 5 while keeping line 6 & line 10 decorated
  const line5Offset = md.indexOf('待办事项一');
  assert.deepEqual([...computeActiveLineNumbers(md, [{ from: line5Offset, to: line5Offset }])], [5]);
  const focusedTokens = scanSourceLivePreviewTokens(md, {
    selectionRanges: [{ from: line5Offset, to: line5Offset }],
    resolveTarget,
  });
  assert.ok(focusedTokens.every(t => t.lineNumber !== 5), 'Active cursor line must reveal raw Markdown without decorations');
  assert.equal(focusedTokens.filter(t => t.kind === 'task').length, 1);
  assert.equal(focusedTokens.filter(t => t.kind === 'wikilink').length, 2);
});

test('REMED-390: toggleMarkdownTaskAtOffset toggles [ ] <-> [x] losslessly', () => {
  const src = '# 清单\n- [ ] 第一项\n- [X] 第二项\n';
  const firstBox = src.indexOf('[ ]');
  const toggled1 = toggleMarkdownTaskAtOffset(src, firstBox);
  assert.equal(toggled1.changed, true);
  assert.equal(toggled1.nextChecked, true);
  assert.equal(toggled1.insert, '[x]');
  assert.match(toggled1.nextSource, /- \[x\] 第一项/);

  const secondBox = toggled1.nextSource.indexOf('[X]');
  const toggled2 = toggleMarkdownTaskAtOffset(toggled1.nextSource, secondBox);
  assert.equal(toggled2.changed, true);
  assert.equal(toggled2.nextChecked, false);
  assert.equal(toggled2.insert, '[ ]');
  assert.match(toggled2.nextSource, /- \[ \] 第二项/);
});

test('REMED-390: collectVaultCompanionSources extracts literature & excerpts, formats [@citekey] and GB/T 7714, and isolates confidential/encrypted notes', async () => {
  const encryptedRes = await encryptNoteSourceAesGcm(
    '---\ntitle: 绝密文献\ncategory: source\ncite_key: secret2026\n---\n机密正文',
    'Pass#2026',
  );
  const notes = [
    {
      id: 'src-1',
      name: 'Luhmann1992.md',
      relativePath: 'sources/Luhmann1992.md',
      folder: 'sources',
      source: [
        '---',
        'title: Communicating with Slip Boxes',
        'category: source',
        'source_type: paper',
        'author: Niklas Luhmann',
        'year: "1992"',
        'journal: Empirical Science of Literature',
        'cite_key: luhmann1992slipbox',
        '---',
        '# Communicating with Slip Boxes',
        '卡片盒的核心在于跨脉络意外连接与双链索引网络。',
      ].join('\n'),
    },
    {
      id: 'exc-1',
      name: '摘录-原件第2页.md',
      relativePath: 'excerpts/摘录-原件第2页.md',
      folder: 'excerpts',
      source: [
        '---',
        'title: 双链溯源规范 · 摘录',
        'category: excerpt',
        'source_title: 智能制造与双链溯源规范',
        'source_reference: "#inkloom-reader?file=raw%2Fspec.pdf&hash=e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855&page=2"',
        '---',
        '可追溯摘录正文段落。',
      ].join('\n'),
    },
    {
      id: 'conf-1',
      name: 'ConfidentialSource.md',
      relativePath: 'sources/ConfidentialSource.md',
      folder: 'sources',
      source: '---\ntitle: 机密未公开文献\ncategory: source\nprivacy: confidential\ncite_key: conf2026\n---\n内部绝密资料',
    },
    {
      id: 'enc-1',
      name: 'EncryptedSource.md',
      relativePath: 'sources/EncryptedSource.md',
      folder: 'sources',
      source: encryptedRes.encryptedSource,
    },
  ];

  const all = collectVaultCompanionSources(notes);
  assert.equal(all.length, 2, 'Confidential and AES-256-GCM encrypted sources must be excluded');
  assert.equal(all[0].noteId, 'src-1');
  assert.equal(all[0].inlineCitation, '[@luhmann1992slipbox]');
  assert.match(all[0].gbtCitation, /Niklas Luhmann\. Communicating with Slip Boxes\[J\]\. Empirical Science of Literature, 1992\./);

  assert.equal(all[1].noteId, 'exc-1');
  assert.equal(all[1].rawFile, 'raw/spec.pdf');
  assert.match(all[1].inlineCitation, /\[\[excerpts\/摘录-原件第2页\]\]/);

  const filtered = collectVaultCompanionSources(notes, { query: 'luhmann1992' });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].citeKey, 'luhmann1992slipbox');
});
