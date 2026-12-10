import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeClipUrl,
  extractClipboardHtmlPayload,
  cleanAndConvertHtmlToMarkdown,
  compileWebClipNoteMarkdown,
  resolveUniqueVaultClipTitle,
  buildSampleWebClipHtml,
} from './web-clipper.mjs';
import {
  researchSource,
  parseAcademicReferences,
  parseCslJsonEntries,
  exportSourcesToCslJson,
  exportSourcesToBibtex,
  planCslJsonVaultSync,
  auditVaultCitations,
  compilePublicationManuscript,
  buildSampleCslJsonText,
} from './research-notes.mjs';

test('MAJOR-320: cleanAndConvertHtmlToMarkdown & compileWebClipNoteMarkdown strip scripts/ads, convert tables/code/tasks, resolve safe URLs, and never fabricate missing metadata', () => {
  const sampleHtml = buildSampleWebClipHtml();
  const compiled = compileWebClipNoteMarkdown(sampleHtml, {
    clippedAt: '2026-11-15',
    existingNotes: [{ relativePath: 'clips/本地优先软件架构与双链卡片盒实践.md' }],
  });

  assert.equal(compiled.title, '本地优先软件架构与双链卡片盒实践');
  assert.equal(compiled.suggestedTitle, '本地优先软件架构与双链卡片盒实践 (2)');
  assert.equal(compiled.sourceUrl, 'https://inkloom.example.org/articles/local-first-zettelkasten');
  assert.equal(compiled.author, 'Martin Kleppmann & Inkloom Research');
  assert.equal(compiled.publishedDate, '2026-11-10');
  assert.ok(compiled.stats.tableCount >= 1);
  assert.ok(compiled.stats.codeBlockCount >= 1);
  assert.ok(compiled.stats.strippedNoiseNodes >= 4);

  // Noise stripped completely
  assert.ok(!compiled.markdown.includes('__AD_TRACKER__'));
  assert.ok(!compiled.markdown.includes('限时促销广告横幅'));
  assert.ok(!compiled.markdown.includes('Cookie 追踪偏好设置'));
  assert.ok(!compiled.markdown.includes('订阅广告'));

  // Semantic Markdown preserved & relative URL resolved against canonical URL
  assert.ok(compiled.markdown.includes('category: clipping'));
  assert.ok(compiled.markdown.includes('source_url: https://inkloom.example.org/articles/local-first-zettelkasten'));
  assert.ok(compiled.markdown.includes('[增量索引架构说明](<https://inkloom.example.org/specs/crdt-overview>)'));
  assert.ok(compiled.markdown.includes('| 专有云数据库 | 受限 | 依赖厂商导出 |'));
  assert.ok(compiled.markdown.includes('```js\nexport function shouldReparseNote'));
  assert.ok(compiled.markdown.includes('- [x] 剥离网页广告横幅与追踪脚本'));
  assert.ok(compiled.markdown.includes('- [ ] 整理核心概念双链与题录引用'));

  // Unsafe schemes & missing metadata honesty check
  assert.equal(sanitizeClipUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeClipUrl('https://user:secret@example.com/private'), '');
  const minimalClip = compileWebClipNoteMarkdown(
    '<div><h2>纯剪贴板片段</h2><p>点击 <a href="javascript:void(0)">无效脚本链接</a> 与表格单元格 <code>a|b</code>。</p><table><tr><th>列A</th><th>列B</th></tr><tr><td>1|2</td><td>正常</td></tr></table></div>',
    { clippedAt: '2026-11-15' }
  );
  assert.ok(!minimalClip.markdown.includes('source_url:'));
  assert.ok(!minimalClip.markdown.includes('author:'));
  assert.ok(!minimalClip.markdown.includes('published_date:'));
  assert.ok(!minimalClip.markdown.includes('javascript:'));
  assert.ok(minimalClip.markdown.includes('| 1\\|2 | 正常 |'));

  // Windows CF_HTML clipboard header extraction
  const cfClipboard = [
    'Version:0.9',
    'StartHTML:00000090',
    'SourceURL:https://docs.example.org/guide/intro',
    '<!--StartFragment--><p>来自系统剪贴板的 <strong>富文本段落</strong></p><!--EndFragment-->',
  ].join('\r\n');
  const cfExtracted = extractClipboardHtmlPayload(cfClipboard);
  assert.equal(cfExtracted.clipboardSourceUrl, 'https://docs.example.org/guide/intro');
  const cfCompiled = compileWebClipNoteMarkdown(cfClipboard, { clippedAt: '2026-11-15' });
  assert.equal(cfCompiled.sourceUrl, 'https://docs.example.org/guide/intro');
  assert.ok(cfCompiled.bodyMarkdown.includes('**富文本段落**'));
});

test('MAJOR-320: parseCslJsonEntries, exportSourcesToCslJson & exportSourcesToBibtex round-trip Zotero CSL-JSON without fabricating missing fields', () => {
  const sampleCsl = buildSampleCslJsonText();
  const parsed = parseAcademicReferences(sampleCsl);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].citeKey, 'luhmann1992slipbox');
  assert.equal(parsed[0].author, 'Luhmann, Niklas');
  assert.equal(parsed[0].year, '1992');
  assert.equal(parsed[0].pages, '53-61');
  assert.equal(parsed[1].doi, '10.1145/3359591.3359737');
  assert.equal(parsed[1].author, 'Kleppmann, Martin; Wiggins, Adam');

  // Include a 3rd source note with NO year, NO author, NO DOI to verify zero-fabrication policy
  const sourceNotes = [
    {
      id: 'src-1',
      relativePath: 'sources/Luhmann 1992.md',
      source: researchSource(parsed[0]),
    },
    {
      id: 'src-2',
      relativePath: 'sources/Kleppmann 2019.md',
      source: researchSource(parsed[1]),
    },
    {
      id: 'src-3',
      relativePath: 'sources/Internal Spec.md',
      source: researchSource({
        title: '未署名的内部架构草案',
        kind: 'other',
      }),
    },
  ];

  const cslExport = exportSourcesToCslJson(sourceNotes, { today: '2026-11-15' });
  assert.equal(cslExport.itemCount, 3);
  assert.equal(cslExport.fileName, 'inkloom-bibliography-2026-11-15.csl.json');

  const thirdCsl = cslExport.items[2];
  assert.equal(thirdCsl.title, '未署名的内部架构草案');
  assert.equal(thirdCsl.issued, undefined, 'Must not fabricate issued year when source has no year');
  assert.equal(thirdCsl.author, undefined, 'Must not fabricate author when source has no author');
  assert.equal(thirdCsl.DOI, undefined, 'Must not fabricate DOI');

  // Round-trip back through parseCslJsonEntries
  const roundTripped = parseCslJsonEntries(cslExport.jsonText);
  assert.equal(roundTripped.length, 3);
  assert.equal(roundTripped[0].citeKey, 'luhmann1992slipbox');
  assert.equal(roundTripped[1].doi, '10.1145/3359591.3359737');
  assert.equal(roundTripped[2].year, '');
  assert.equal(roundTripped[2].author, '');

  const bibExport = exportSourcesToBibtex(sourceNotes, { today: '2026-11-15' });
  assert.equal(bibExport.itemCount, 3);
  assert.ok(bibExport.bibtexText.includes('@article{luhmann1992slipbox,'));
  assert.ok(!bibExport.bibtexText.includes('year = {}'));
});

test('MAJOR-320: planCslJsonVaultSync deduplicates by cite_key, DOI, and title+year without overwriting existing notes', () => {
  const existingNotes = [
    {
      id: 'src-1',
      relativePath: 'sources/Luhmann.md',
      source: researchSource({
        title: 'Communicating with Slip Boxes: An Empirical Account',
        kind: 'paper',
        author: 'Luhmann, Niklas',
        year: '1992',
        citeKey: 'luhmann1992slipbox',
      }),
    },
    {
      id: 'src-2',
      relativePath: 'sources/Kleppmann.md',
      source: researchSource({
        title: 'Local-First Software',
        kind: 'paper',
        doi: '10.1145/3359591.3359737',
      }),
    },
  ];

  const incomingJson = JSON.stringify([
    {
      id: 'luhmann1992slipbox',
      type: 'article-journal',
      title: 'Different Subtitle Same CiteKey',
    },
    {
      id: 'new_key_same_doi',
      type: 'paper-conference',
      title: 'Local-First Software Copy',
      DOI: 'https://doi.org/10.1145/3359591.3359737',
    },
    {
      id: 'engelbart1962augmenting',
      type: 'report',
      title: 'Augmenting Human Intellect: A Conceptual Framework',
      author: [{ family: 'Engelbart', given: 'Douglas C.' }],
      issued: { 'date-parts': [[1962]] },
      publisher: 'Stanford Research Institute',
    },
  ]);

  const plan = planCslJsonVaultSync(existingNotes, incomingJson);
  assert.equal(plan.totalIncoming, 3);
  assert.equal(plan.duplicatesSkipped.length, 2);
  assert.equal(plan.toCreate.length, 1);
  assert.equal(plan.toCreate[0].citeKey, 'engelbart1962augmenting');
  assert.equal(plan.toCreate[0].year, '1962');
  assert.equal(plan.toCreate[0].publisher, 'Stanford Research Institute');
});

test('MAJOR-320: auditVaultCitations & compilePublicationManuscript inspect [@citekey] integrity, ignore code/task tokens, detect [1][2] hazards, and format bibliography', () => {
  const luhmannSource = researchSource({
    title: 'Communicating with Slip Boxes',
    kind: 'paper',
    author: 'Luhmann, Niklas',
    year: '1992',
    journal: 'Empirical Studies of Literature',
    volume: '19',
    issue: '2',
    pages: '53-61',
    citeKey: 'luhmann1992slipbox',
  });
  const duplicateKeySource = researchSource({
    title: 'Zettelkasten Duplicate Entry',
    kind: 'book',
    author: 'Luhmann, Niklas',
    year: '1992',
    citeKey: 'luhmann1992slipbox',
  });
  const keylessSource = researchSource({
    title: 'How to Take Smart Notes',
    kind: 'book',
    author: 'Ahrens, Sönke',
    year: '2022',
    publisher: 'CreateSpace',
  });
  const uncitedSource = researchSource({
    title: 'As We May Think',
    kind: 'paper',
    author: 'Bush, Vannevar',
    year: '1945',
    citeKey: 'bush1945think',
  });

  const chapterMd = [
    '---',
    'title: 第一章 · 双链演进',
    'category: chapter',
    '---',
    '',
    '# 第一章 · 双链演进',
    '',
    '卡片盒的核心在于跨主题网络涌现 [参见 @luhmann1992slipbox, p. 55; @missing2026ghost]，同时参考 [[sources/How to Take Smart Notes]]。',
    '连续编号脚标误写示例 [1][2] 应被语法巡检捕获。',
    '- [ ] 复核文献任务 [@due] 不计入断链 @due(2026-11-20) @priority(high)',
    '行内代码 `[@code_ignored_key]` 与下方代码块中的引用均不误报：',
    '```markdown',
    '[@fenced_ignored_key]',
    '```',
  ].join('\n');

  const vaultNotes = [
    { id: 's1', relativePath: 'sources/Luhmann 1992.md', source: luhmannSource },
    { id: 's2', relativePath: 'sources/Luhmann Dup.md', source: duplicateKeySource },
    { id: 's3', relativePath: 'sources/How to Take Smart Notes.md', source: keylessSource },
    { id: 's4', relativePath: 'sources/Bush 1945.md', source: uncitedSource },
    { id: 'c1', relativePath: 'chapters/01-双链演进.md', source: chapterMd },
  ];

  const report = auditVaultCitations(vaultNotes);
  assert.equal(report.totalSources, 4);
  assert.equal(report.citedSourceCount, 2); // s1 via @luhmann1992slipbox, s3 via [[sources/How to Take Smart Notes]]
  assert.equal(report.resolvedCitations.length, 1);
  assert.equal(report.resolvedCitations[0].citeKey, 'luhmann1992slipbox');
  assert.equal(report.missingCitations.length, 1);
  assert.equal(report.missingCitations[0].citeKey, 'missing2026ghost');
  assert.equal(report.missingCitations[0].occurrences[0].lineNum, 8);
  assert.equal(report.duplicateCiteKeys.length, 1);
  assert.equal(report.duplicateCiteKeys[0].citeKey, 'luhmann1992slipbox');
  assert.equal(report.missingCiteKeySources.length, 1);
  assert.equal(report.missingCiteKeySources[0].noteId, 's3');
  assert.ok(report.missingCiteKeySources[0].suggestedCiteKey.includes('2022'));
  assert.equal(report.adjacentBracketHazards.length, 1);
  assert.equal(report.adjacentBracketHazards[0].match, '[1][2]');

  // Publication manuscript resolves [@luhmann1992slipbox] into GB/T 7714 bibliography automatically
  const pub = compilePublicationManuscript(
    { title: '知识系统论稿', targetWords: 1000 },
    [{ id: 'c1', title: '双链演进', chapterOrder: 1, source: chapterMd }],
    {
      citationStyle: 'gbt7714',
      referenceNotes: [
        {
          id: 's1',
          relativePath: 'sources/Luhmann 1992.md',
          title: 'Communicating with Slip Boxes',
          sourceType: 'paper',
          author: 'Luhmann, Niklas',
          year: '1992',
          journal: 'Empirical Studies of Literature',
          volume: '19',
          issue: '2',
          pages: '53-61',
          citeKey: 'luhmann1992slipbox',
        },
      ],
    }
  );
  assert.ok(pub.markdown.includes('## 参考文献与关联索引'));
  assert.ok(pub.markdown.includes('Communicating with Slip Boxes[J]'));
});
