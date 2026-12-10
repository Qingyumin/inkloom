import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { computeSha256HexSync } from './crypto-sha256.mjs';
import { buildStoredZipBytes } from './raw-document-ingestor.mjs';
import {
  parseOneNoteHierarchyXml,
  convertOneNotePageXmlToMarkdown,
  convertOneNoteToMarkdown,
  convertOmmlToLatex,
  convertMathMlToLatex,
  convertComplexTableToMarkdown,
  verifyOneNoteXmlIntegrity,
  parseOneNoteExportPackage,
  compileOneNoteBatchMigration,
  auditOneNoteMigrationFidelity,
  encodeBytesToBase64,
} from './onenote-importer.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('ONENOTE-420: nested <one:SectionGroup>, L1..L3 subpages, RecycleBin exclusion, and recursive nested lists', () => {
  const hierarchyXml = [
    '<?xml version="1.0"?>',
    '<one:Notebooks xmlns:one="http://schemas.microsoft.com/office/onenote/2013/onenote">',
    '  <one:Notebook name="核心工程总本" ID="{NB-ENG}">',
    '    <one:SectionGroup name="OneNote_RecycleBin" isRecycleBin="true">',
    '      <one:Section name="已删除草稿" ID="{SEC-DEL}">',
    '        <one:Page ID="{P-DEL}" name="废弃记录" pageLevel="1"/>',
    '      </one:Section>',
    '    </one:SectionGroup>',
    '    <one:SectionGroup name="后端架构" ID="{SG-BACKEND}">',
    '      <one:SectionGroup name="分布式存储" ID="{SG-STORAGE}">',
    '        <one:Section name="共识与复制" ID="{SEC-RAFT}">',
    '          <one:Page ID="{P-RAFT-ROOT}" name="Raft 状态机总览" dateTime="2026-11-20T10:00:00Z" pageLevel="1"/>',
    '          <one:Page ID="{P-RAFT-LOG}" name="日志复制与提交规则" dateTime="2026-11-21T10:00:00Z" pageLevel="2"/>',
    '          <one:Page ID="{P-RAFT-SNAP}" name="快照截断边界细节" dateTime="2026-11-22T10:00:00Z" pageLevel="3"/>',
    '        </one:Section>',
    '      </one:SectionGroup>',
    '    </one:SectionGroup>',
    '  </one:Notebook>',
    '</one:Notebooks>',
  ].join('\n');

  const parsed = parseOneNoteHierarchyXml(hierarchyXml);
  assert.equal(parsed.totalNotebooks, 1);
  assert.equal(parsed.totalSectionGroups, 2);
  assert.equal(parsed.totalSections, 1);
  assert.equal(parsed.totalPages, 3);
  assert.equal(parsed.skippedRecycleBinSections, 1);

  const sec = parsed.notebooks[0].sections[0];
  assert.deepEqual(sec.sectionGroupPath, ['后端架构', '分布式存储']);
  assert.equal(sec.displayPath, '后端架构 / 分布式存储 / 共识与复制');
  assert.equal(sec.pages[0].parentPageTitle, '');
  assert.equal(sec.pages[1].parentPageTitle, 'Raft 状态机总览');
  assert.equal(sec.pages[2].parentPageTitle, '日志复制与提交规则');

  const nestedListPageXml = [
    '<?xml version="1.0"?>',
    '<one:Page xmlns:one="http://schemas.microsoft.com/office/onenote/2013/onenote" ID="{P-RAFT-SNAP}" name="快照截断边界细节" pageLevel="3">',
    '  <one:Title><one:OE><one:T><![CDATA[快照截断边界细节]]></one:T></one:OE></one:Title>',
    '  <one:Outline>',
    '    <one:Position x="36" y="48" z="0"/>',
    '    <one:OEChildren>',
    '      <one:OE>',
    '        <one:List><one:Number text="1."/></one:List>',
    '        <one:T><![CDATA[快照触发前置检查]]></one:T>',
    '        <one:OEChildren>',
    '          <one:OE>',
    '            <one:List><one:Bullet bullet="2"/></one:List>',
    '            <one:T><![CDATA[核验 lastIncludedIndex 与应用位点一致]]></one:T>',
    '            <one:OEChildren>',
    '              <one:OE>',
    '                <one:Tag index="0" completed="true"/>',
    '                <one:T><![CDATA[落盘原子 rename 后再清理旧段]]></one:T>',
    '              </one:OE>',
    '            </one:OEChildren>',
    '          </one:OE>',
    '        </one:OEChildren>',
    '      </one:OE>',
    '      <one:OE>',
    '        <one:List><one:Number text="2."/></one:List>',
    '        <one:T><![CDATA[Follower InstallSnapshot 追赶闭环]]></one:T>',
    '      </one:OE>',
    '    </one:OEChildren>',
    '  </one:Outline>',
    '</one:Page>',
  ].join('\n');

  const converted = convertOneNotePageXmlToMarkdown(nestedListPageXml, {
    notebookName: '核心工程总本',
    sectionGroupPath: ['后端架构', '分布式存储'],
    sectionName: '共识与复制',
    parentPageTitle: '日志复制与提交规则',
    pageLevel: 3,
    targetRootFolder: 'OneNote迁入',
    today: '2026-11-25',
  });

  assert.equal(converted.folder, 'OneNote迁入/核心工程总本/后端架构/分布式存储/共识与复制');
  assert.ok(converted.markdown.includes('section_group: "后端架构/分布式存储"'));
  assert.ok(converted.markdown.includes('page_level: 3'));
  assert.ok(converted.markdown.includes('parent_page: "[[日志复制与提交规则]]"'));
  assert.ok(converted.markdown.includes('1. 快照触发前置检查\n  - 核验 lastIncludedIndex 与应用位点一致\n    - [x] 落盘原子 rename 后再清理旧段\n2. Follower InstallSnapshot 追赶闭环'));
  assert.equal(converted.fidelityAudit.passed, true);
});

test('ONENOTE-420: OMML & MathML equations convert offline to clean LaTeX without < or > corruption', () => {
  const ommlDisplay = [
    '<m:oMathPara xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">',
    '  <m:oMath>',
    '    <m:nary>',
    '      <m:naryPr><m:chr m:val="∑"/></m:naryPr>',
    '      <m:sub><m:r><m:t>k=1</m:t></m:r></m:sub>',
    '      <m:sup><m:r><m:t>∞</m:t></m:r></m:sup>',
    '      <m:e><m:f><m:num><m:r><m:t>1</m:t></m:r></m:num><m:den><m:sSup><m:e><m:r><m:t>k</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup></m:den></m:f></m:e>',
    '    </m:nary>',
    '    <m:r><m:t>=</m:t></m:r>',
    '    <m:f><m:num><m:sSup><m:e><m:r><m:t>π</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup></m:num><m:den><m:r><m:t>6</m:t></m:r></m:den></m:f>',
    '  </m:oMath>',
    '</m:oMathPara>',
  ].join('');
  const displayLatex = convertOmmlToLatex(ommlDisplay);
  assert.ok(displayLatex.startsWith('$$\n') && displayLatex.endsWith('\n$$'));
  assert.ok(displayLatex.includes('\\sum_{k=1}^{\\infty}'));
  assert.ok(displayLatex.includes('\\frac{1}{k^{2}}'));
  assert.ok(displayLatex.includes('\\frac{{\\pi}^{2}}{6}'));

  const ommlCasesAndMatrix = [
    '<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">',
    '  <m:d><m:dPr><m:begChr m:val="["/><m:endChr m:val="]"/></m:dPr>',
    '    <m:e><m:m>',
    '      <m:mr><m:e><m:r><m:t>a</m:t></m:r></m:e><m:e><m:r><m:t>b</m:t></m:r></m:e></m:mr>',
    '      <m:mr><m:e><m:r><m:t>c</m:t></m:r></m:e><m:e><m:r><m:t>d</m:t></m:r></m:e></m:mr>',
    '    </m:m></m:e>',
    '  </m:d>',
    '</m:oMath>',
  ].join('');
  assert.equal(convertOmmlToLatex(ommlCasesAndMatrix), '$\\begin{bmatrix} a & b \\\\ c & d \\end{bmatrix}$');

  const mathMl = '<math xmlns="http://www.w3.org/1998/Math/MathML"><mroot><mfrac><mrow><mi>x</mi><mo>+</mo><mn>1</mn></mrow><mi>y</mi></mfrac><mn>3</mn></mroot></math>';
  assert.equal(convertMathMlToLatex(mathMl), '$\\sqrt[3]{\\frac{x + 1}{y}}$');

  // Verify inline inequalities (< and >) inside <one:Page> are never stripped as HTML tags
  const pageWithInequality = [
    '<one:Page xmlns:one="http://schemas.microsoft.com/office/onenote/2013/onenote" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" name="公式保真测试">',
    '  <one:Outline><one:OEChildren>',
    '    <one:OE><one:T><![CDATA[约束条件：<m:oMath><m:r><m:t>x&lt;y</m:t></m:r></m:oMath> 且满足 <m:oMath><m:r><m:t>y&gt;0</m:t></m:r></m:oMath>。]]></one:T></one:OE>',
    '  </one:OEChildren></one:Outline>',
    '</one:Page>',
  ].join('\n');
  const pageRes = convertOneNotePageXmlToMarkdown(pageWithInequality);
  assert.equal(pageRes.stats.formulaCount, 2);
  assert.ok(pageRes.markdown.includes('$x<y$ 且满足 $y>0$'));
});

test('ONENOTE-420: 2D occupancy grid flattens colspan & rowspan merged tables while preserving alignment & escaping pipes', () => {
  const built = convertComplexTableToMarkdown([
    [
      { text: '子系统', colspan: 1, rowspan: 1, align: 'left' },
      { text: '吞吐与延迟指标', colspan: 2, rowspan: 1, align: 'center' },
      { text: '成本占比', colspan: 1, rowspan: 1, align: 'right' },
    ],
    [
      { text: '存储引擎', colspan: 1, rowspan: 2, align: 'left' },
      { text: '18,000 QPS', colspan: 1, rowspan: 1, align: 'center' },
      { text: '4.2 ms (P99 | 主库)', colspan: 1, rowspan: 1, align: 'center' },
      { text: '45%', colspan: 1, rowspan: 1, align: 'right' },
    ],
    [
      { text: '12,000 QPS', colspan: 1, rowspan: 1, align: 'center' },
      { text: '6.8 ms (只读 `$a|b$`)', colspan: 1, rowspan: 1, align: 'center' },
      { text: '25%', colspan: 1, rowspan: 1, align: 'right' },
    ],
    [
      { text: '合计预算配额', colspan: 3, rowspan: 1, align: 'left' },
      { text: '70%', colspan: 1, rowspan: 1, align: 'right' },
    ],
  ]);

  assert.equal(built.colCount, 4);
  assert.equal(built.rowCount, 4);
  assert.equal(built.mergedCellCount, 3);
  assert.equal(built.hasAlignment, true);
  const lines = built.markdown.split('\n');
  assert.equal(lines[1], '| :--- | :---: | :---: | ---: |');
  // Row 2 has cell 0 occupied by rowspan=2 from Row 1, so '25%' stays in column 4!
  assert.ok(lines[3].endsWith('| 25% |'));
  assert.ok(lines[2].includes('P99 \\| 主库'));
  assert.ok(lines[3].includes('`$a|b$`'));
  // Row 3 colspan=3 keeps '70%' aligned in column 4!
  assert.equal(lines[4], '| 合计预算配额 |  |  | 70% |');
});

test('ONENOTE-420: offline .zip multi-section export package unpacks sidecar binaries, SHA-256 deduplicates assets, and rewrites cross-section WikiLinks', async () => {
  const pngBytes = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  const sharedPdfBytes = new TextEncoder().encode('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n');
  const distinctZipBytes = buildStoredZipBytes({ 'readme.txt': 'architecture-bundle-v2' });
  const sharedPdfSha = computeSha256HexSync(sharedPdfBytes);

  const pageA = [
    '<?xml version="1.0"?>',
    '<one:Page xmlns:one="http://schemas.microsoft.com/office/onenote/2013/onenote" ID="{PAGE-A1}" name="存储层设计规范" dateTime="2026-11-24T09:00:00Z">',
    '  <one:Title><one:OE><one:T><![CDATA[存储层设计规范]]></one:T></one:OE></one:Title>',
    '  <one:Outline><one:OEChildren>',
    '    <one:OE><one:T><![CDATA[关联网关章节：<a href="onenote:网关组.one#网关限流矩阵&amp;page-id={PAGE-B2}">查看网关限流矩阵</a>。]]></one:T></one:OE>',
    '    <one:OE><one:Image format="png" alt="存储拓扑" pathCache="存储层_files/topo.png"/></one:OE>',
    '    <one:OE><one:InsertedFile pathCache="attachments/shared-spec.pdf" preferredName="架构白皮书.pdf"/></one:OE>',
    '  </one:OEChildren></one:Outline>',
    '</one:Page>',
  ].join('\n');

  const pageB = [
    '<!DOCTYPE html><html><head><title>网关限流矩阵</title></head><body>',
    '<h1>网关限流矩阵</h1>',
    '<table border="1"><tr><th>路由域</th><th colspan="2" align="center">阈值窗口</th></tr>',
    '<tr><td>核心下单</td><td align="right">5000</td><td align="right">100ms</td></tr></table>',
    '<object data="attachments/shared-spec.pdf" data-attachment="架构白皮书.pdf" type="application/pdf"></object>',
    '<a href="attachments/sdk-pack.zip">SDK离线压缩包</a>',
    '</body></html>',
  ].join('\n');

  const zipArchiveBytes = buildStoredZipBytes({
    '企业架构笔记本/后端组/存储层/存储层设计规范.xml': pageA,
    '企业架构笔记本/后端组/网关层/网关限流矩阵.html': pageB,
    '存储层_files/topo.png': pngBytes,
    'attachments/shared-spec.pdf': sharedPdfBytes,
    'attachments/sdk-pack.zip': distinctZipBytes,
  });

  const pkg = await parseOneNoteExportPackage(zipArchiveBytes, { packageName: '企业架构笔记本.zip' });
  assert.equal(pkg.hierarchy.totalNotebooks, 1);
  assert.equal(pkg.hierarchy.totalSections, 2);
  assert.equal(pkg.hierarchy.totalPages, 2);
  assert.equal(pkg.diagnostics.length, 0);

  const allPages = pkg.hierarchy.notebooks.flatMap(nb => nb.sections.flatMap(s => s.pages));
  // Ensure pageB gets ID {PAGE-B2} to test exact page-id resolution
  allPages[1].id = '{PAGE-B2}';
  pkg.pageSourceById.set('{PAGE-B2}', pkg.pageSourceById.get('{PKG-PAGE-2}'));

  const batch = compileOneNoteBatchMigration(allPages, {
    getPageSource: p => pkg.pageSourceById.get(p.id),
    targetRootFolder: 'OneNote迁入',
    sidecarAssets: pkg.sidecarAssets,
    packageDiagnostics: pkg.diagnostics,
  });

  assert.equal(batch.passed, true);
  assert.equal(batch.blocked, false);
  assert.equal(batch.conversions.length, 2);
  // Both pages embedded shared-spec.pdf (identical SHA-256), plus sdk-pack.zip -> 2 unique attachment writes, 1 deduplicated!
  assert.equal(batch.stats.uniqueImageWrites, 1);
  assert.equal(batch.stats.uniqueAttachmentWrites, 2);
  assert.equal(batch.stats.deduplicatedAssetCount, 1);
  assert.equal(batch.stats.totalMergedTableCells, 1);

  const sharedAsset = batch.uniqueBinaryAssets.find(a => a.sha256 === sharedPdfSha);
  assert.ok(sharedAsset, 'Expected shared PDF with exact FIPS 180-4 SHA-256');
  // Both converted Markdown documents must point to the single deduplicated canonical attachment path!
  assert.ok(batch.conversions[0].markdown.includes(`(${sharedAsset.relativePath})`));
  assert.ok(batch.conversions[1].markdown.includes(`(${sharedAsset.relativePath})`));
  // Cross-section onenote:// link resolved with target title + custom label
  assert.ok(batch.conversions[0].markdown.includes('[[网关限流矩阵|查看网关限流矩阵]]'));
});

test('ONENOTE-420: strict byte-level & XML structural gate blocks truncated XML, corrupt Base64, empty ink, missing bytes & oversize media, while keeping .ux-popover-menu UI', async () => {
  // 1. Truncated XML must fail verifyOneNoteXmlIntegrity and block fidelityAudit
  const truncatedXml = '<one:Page name="损坏页"><one:Outline><one:OE><one:InsertedFile preferredName="broken.pdf"><one:Data>JVBERi0xLjQK';
  const xmlCheck = verifyOneNoteXmlIntegrity(truncatedXml);
  assert.equal(xmlCheck.valid, false);
  const convTruncated = convertOneNotePageXmlToMarkdown(truncatedXml);
  assert.equal(convTruncated.fidelityAudit.passed, false);
  assert.equal(convTruncated.fidelityAudit.blocked, true);
  assert.ok(convTruncated.fidelityAudit.corruptXmlCount >= 1);

  // 2. Corrupt Base64 must fail and never emit fake bytes
  const corruptB64Xml = '<one:Page name="损坏编码"><one:Outline><one:OE><one:InsertedFile preferredName="bad.docx"><one:Data>@@@NOT_VALID_BASE64@@@</one:Data></one:InsertedFile></one:OE></one:Outline></one:Page>';
  const convCorrupt = convertOneNotePageXmlToMarkdown(corruptB64Xml);
  assert.equal(convCorrupt.fidelityAudit.passed, false);
  assert.ok(convCorrupt.diagnostics.some(d => d.code === 'CORRUPT_BASE64'));

  // 3. Empty <one:InkDrawing/> without strokes or <one:Data> must NOT fabricate fake polylines
  const emptyInkXml = '<one:Page name="空笔迹"><one:Outline><one:OE><one:InkDrawing recognizedText="丢失笔触"/></one:OE></one:Outline></one:Page>';
  const convEmptyInk = convertOneNotePageXmlToMarkdown(emptyInkXml);
  assert.equal(convEmptyInk.fidelityAudit.passed, false);
  assert.equal(convEmptyInk.extractedInkDrawings[0].svgXml, '');
  assert.ok(convEmptyInk.diagnostics.some(d => d.code === 'EMPTY_INK_STROKES'));

  // 4. Oversize media (> maxAssetBytes) must be explicitly blocked
  const tinyLimitPayload = encodeBytesToBase64(new Uint8Array(2048).fill(0x41));
  const oversizeXml = `<one:Page name="超限媒体"><one:Outline><one:OE><one:InsertedFile preferredName="huge.zip"><one:Data>${tinyLimitPayload}</one:Data></one:InsertedFile></one:OE></one:Outline></one:Page>`;
  const convOversize = convertOneNotePageXmlToMarkdown(oversizeXml, { maxAssetBytes: 1024 });
  assert.equal(convOversize.fidelityAudit.passed, false);
  assert.equal(convOversize.fidelityAudit.oversizeAssetCount, 1);
  assert.ok(convOversize.diagnostics.some(d => d.code === 'OVERSIZE_MEDIA'));

  // 5. Minimalist UI contract: #onenote-options-menu uses .ux-popover-menu and C# verifies SHA-256 read-back
  const [dialogSrc, csSrc] = await Promise.all([
    readFile(path.join(root, 'app/src/dialogs/capture-import-dialogs.js'), 'utf8'),
    readFile(path.join(root, 'native/InkloomApp.cs'), 'utf8'),
  ]);
  assert.ok(dialogSrc.includes('class="ux-popover-menu onenote-options-menu" id="onenote-options-menu"'));
  assert.ok(dialogSrc.includes('id="onenote-integrity-details"'));
  assert.ok(dialogSrc.includes('accept=".zip,.xml,.mht,.mhtml,.html,.htm" multiple'));
  assert.ok(csSrc.includes('expectedSha256'));
  assert.ok(csSrc.includes('ComputeSha256HexLower(verifiedBytes)'));
});
