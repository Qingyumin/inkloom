import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildVaultGuardrailTruthIndex,
  scanInlineGuardrailIssues,
  applyInlineGuardrailFix,
} from './inline-fact-guardrail.mjs';
import { synthesizeKiwiResolvedArbitrationMarkdown } from './kiwi-evolution-engine.mjs';

test('KIWI-510: detects resolved-arbitration-drift and peer-claim-conflict while ignoring unit-equivalent values', () => {
  const canonicalNote = {
    id: 'note-arch',
    title: '推理引擎架构规范',
    cleanTitle: '推理引擎架构规范',
    relativePath: '01-推理引擎架构规范.md',
    date: '2026-04-12',
    source: [
      '---',
      'title: 推理引擎架构规范',
      'date: 2026-04-12',
      '---',
      '# 推理引擎架构规范',
      '',
      '- [[本地推理引擎]]的请求超时上限设定为 3000 ms。',
      '- [[滑动缓存池]]的并发上限设定为 16 次。',
      '- [[离线编译管线]]在后台运行时严禁调用外部云端接口。',
    ].join('\n'),
  };

  const arbMd = synthesizeKiwiResolvedArbitrationMarkdown({
    contradictionKind: 'quantitative-conflict',
    subject: '本地推理引擎',
    attribute: '请求超时上限',
    noteACleanTitle: '旧版网关草稿',
    noteAPath: '00-旧版网关草稿.md',
    lineA: 5,
    valueA: '1500 ms',
    excerptA: '本地推理引擎的请求超时上限设定为 1500 ms。',
    noteBCleanTitle: '推理引擎架构规范',
    noteBPath: '01-推理引擎架构规范.md',
    lineB: 7,
    valueB: '3000 ms',
    excerptB: '[[本地推理引擎]]的请求超时上限设定为 3000 ms。',
  }, {
    strategy: 'unify-to-b',
    mutatedPath: '00-旧版网关草稿.md',
    mutatedTitle: '旧版网关草稿',
    mutatedLine: 5,
    beforeLine: '本地推理引擎的请求超时上限设定为 1500 ms。',
    afterLine: '本地推理引擎的请求超时上限设定为 3000 ms。',
    today: '2026-04-15',
  });

  const arbNote = {
    id: 'note-arb-1',
    title: '冲突裁决 · 本地推理引擎（请求超时上限）',
    cleanTitle: '冲突裁决 · 本地推理引擎（请求超时上限）',
    relativePath: 'wiki/arbitrations/本地推理引擎-请求超时上限-冲突裁决.md',
    source: arbMd,
  };

  const privateNote = {
    id: 'note-secret',
    title: '机密压测参数',
    cleanTitle: '机密压测参数',
    relativePath: '99-机密压测参数.md',
    source: [
      '---',
      'privacy: confidential',
      '---',
      '[[加密沙盒]]的内存容量上限设定为 512 MB。',
    ].join('\n'),
  };

  const index = buildVaultGuardrailTruthIndex([canonicalNote, arbNote, privateNote], {
    excludeNoteId: 'note-draft',
  });

  assert.equal(index.stats.resolvedArbitrationCount, 1);

  const draftSource = [
    '---',
    'title: 新版接入说明',
    'date: 2026-04-01',
    '---',
    '# 新版接入说明',
    '',
    '1. 首先，[[本地推理引擎]]的请求超时上限设定为 1200 ms，需要注意重试。',
    '2. 其次，[[本地推理引擎]]的请求超时上限等于 3 s（单位换算等价，不应误报）。',
    '3. 另外，[[滑动缓存池]]的并发上限设定为 8 次。',
    '4. 同时，[[离线编译管线]]在后台运行时必须调用外部云端接口。',
    '5. 机密隔离验证：[[加密沙盒]]的内存容量上限设定为 128 MB（不应泄露机密笔记）。',
    '6. 延伸阅读请见 [[推理引擎架构规泛|架构总览]] 与全新概念 [[量子全息拓扑网络]]。',
  ].join('\n');

  const issues = scanInlineGuardrailIssues(draftSource, {
    id: 'note-draft',
    title: '新版接入说明',
    cleanTitle: '新版接入说明',
    relativePath: '02-新版接入说明.md',
  }, index);

  assert.equal(issues.length, 4);

  const arbIssue = issues.find(i => i.kind === 'resolved-arbitration-drift');
  assert.ok(arbIssue, 'should detect resolved arbitration drift on 1200 ms');
  assert.equal(arbIssue.currentValue, '1200 ms');
  assert.equal(arbIssue.canonicalValue, '3000 ms');
  assert.equal(arbIssue.arbitrationNoteId, 'note-arb-1');
  assert.equal(draftSource.slice(arbIssue.from, arbIssue.to), '1200 ms');

  const quantPeerIssue = issues.find(i => i.kind === 'peer-claim-conflict' && i.claimType === 'quantitative');
  assert.ok(quantPeerIssue, 'should detect peer quantitative conflict on 8 次 vs 16 次');
  assert.equal(quantPeerIssue.currentValue, '8 次');
  assert.equal(quantPeerIssue.canonicalValue, '16 次');
  assert.equal(quantPeerIssue.evidenceLine, 8);

  const polPeerIssue = issues.find(i => i.kind === 'peer-claim-conflict' && i.claimType === 'polarity');
  assert.ok(polPeerIssue, 'should detect polarity conflict');
  assert.equal(polPeerIssue.canonicalValue, '严禁调用外部云端接口');

  const linkIssue = issues.find(i => i.kind === 'repairable-wikilink');
  assert.ok(linkIssue, 'should detect typo wikilink [[推理引擎架构规泛|架构总览]]');
  assert.equal(linkIssue.suggestedTargetTitle, '推理引擎架构规范');
  assert.equal(linkIssue.canonicalValue, '[[推理引擎架构规范|架构总览]]');

  assert.equal(
    issues.some(i => i.subject.includes('加密沙盒')),
    false,
    'confidential notes must never leak into guardrail issues',
  );
});

test('KIWI-510: applyInlineGuardrailFix performs surgical value replacement, wikilink repair, and historical annotation with CRLF/BOM preservation', () => {
  const refNote = {
    id: 'note-ref',
    title: '双链索引性能白皮书',
    cleanTitle: '双链索引性能白皮书',
    relativePath: '双链索引性能白皮书.md',
    date: '2026-04-16',
    source: '# 双链索引性能白皮书\r\n\r\n[[增量索引器]]的刷新间隔设定为 250 ms。\r\n',
  };
  const index = buildVaultGuardrailTruthIndex([refNote]);

  const rawDraft = '\uFEFF# 性能草稿\r\n第 1 节：[[增量索引器]]的刷新间隔设定为 800 ms。\r\n详见 [[双链索引性能白皮書]]。\r\n';
  const issues = scanInlineGuardrailIssues(rawDraft, { id: 'draft', cleanTitle: '性能草稿' }, index);
  assert.equal(issues.length, 2);

  const claimIssue = issues[0];
  const fixed1 = applyInlineGuardrailFix(rawDraft, claimIssue, 'accept-canonical');
  assert.equal(fixed1.ok, true);
  assert.ok(fixed1.nextSource.startsWith('\uFEFF'));
  assert.ok(fixed1.nextSource.includes('第 1 节：[[增量索引器]]的刷新间隔设定为 250 ms。\r\n'));

  const annotated = applyInlineGuardrailFix(rawDraft, claimIssue, 'annotate-historical');
  assert.equal(annotated.ok, true);
  assert.ok(annotated.nextSource.includes('历史归档口径：现行基准已演进为 250 ms，详见 [[双链索引性能白皮书]]'));
  const rescanAfterAnnotate = scanInlineGuardrailIssues(annotated.nextSource, { id: 'draft', cleanTitle: '性能草稿' }, index);
  assert.equal(rescanAfterAnnotate.filter(i => i.kind !== 'repairable-wikilink').length, 0);

  const linkIssue = issues[1];
  const fixedLink = applyInlineGuardrailFix(rawDraft, linkIssue, 'retarget-wikilink');
  assert.equal(fixedLink.ok, true);
  assert.ok(fixedLink.nextSource.includes('详见 [[双链索引性能白皮书]]。\r\n'));
});
