/**
 * Server-side PDF and Excel files for the engagement portfolio. Both are drawn from the same
 * PortfolioReport object that the page shows (src/services/portfolioReport.ts), with the same
 * filters, so the files never say something the page does not.
 *
 * Every PDF page and every worksheet carries the generated date, who generated it and
 * "Internal – not for client distribution".
 */
import PDFDocument from 'pdfkit';
import ExcelJS from 'exceljs';
import {
  BAND_LABEL,
  INTERNAL_FOOTER,
  RAG_LABEL,
  STORY_STATUSES,
  daysBetween,
  type PortfolioReport,
  type ProjectRollup,
  type Rag,
  type RiskBand,
} from '../services/portfolioReport.ts';

export interface ExportMeta {
  generatedAt: Date;
  generatedBy: string;
}

export function footerText(meta: ExportMeta): string {
  return `Generated ${meta.generatedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC by ${meta.generatedBy} · ${INTERNAL_FOOTER}`;
}

export function exportFileName(report: PortfolioReport, ext: 'pdf' | 'xlsx'): string {
  return `engagement-portfolio-${report.asOf}.${ext}`;
}

const RAG_HEX: Record<Rag, string> = { red: '#c62828', amber: '#b7791f', green: '#15803d' };
const BAND_HEX: Record<RiskBand, string> = { critical: '#c62828', high: '#d9480f', medium: '#b7791f', low: '#475569' };
const INK = '#111827';
const MUTED = '#4b5563';
const RULE = '#cbd5e1';

/** " [Demo]" unless the text already says so (demo names start with "[Demo]"). */
const demoTag = (isDemo: boolean, text = '') => (isDemo && !/\[demo\]/i.test(text) ? ' [Demo]' : '');
const ragText = (r: Rag) => RAG_LABEL[r];
const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : '–');
const sprintText = (p: ProjectRollup) =>
  p.activeSprint
    ? `${p.activeSprint.name}: ${p.activeSprint.donePoints}/${p.activeSprint.committedPoints} pts (${p.activeSprint.elapsedPct}% elapsed)${p.activeSprint.behind ? ' BEHIND' : ''}`
    : p.methodology === 'Kanban'
      ? `Kanban: ${p.kanban.in_progress + p.kanban.in_review} in flight`
      : 'No active sprint';

// =============================================================================================
// PDF
// =============================================================================================

type Doc = InstanceType<typeof PDFDocument>;
interface Col {
  header: string;
  width: number;
  align?: 'left' | 'right' | 'center';
}
interface Cell {
  text: string;
  color?: string;
  bold?: boolean;
}

const MARGIN = 36;

function ensureSpace(doc: Doc, h: number) {
  if (doc.y + h > doc.page.height - MARGIN - 24) doc.addPage();
}

function heading(doc: Doc, text: string, sub?: string, keepWith = 100) {
  // Keep a heading with the start of what follows it.
  ensureSpace(doc, keepWith);
  doc.moveDown(0.4);
  doc.font('Helvetica-Bold').fontSize(13).fillColor(INK).text(text, MARGIN, doc.y);
  if (sub) doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(sub);
  doc.moveDown(0.3);
}

function table(doc: Doc, cols: Col[], rows: (string | Cell)[][], empty = 'Nothing to show.') {
  const fs = 7.5;
  const pad = 3;
  const drawHeader = () => {
    let x = MARGIN;
    const y = doc.y;
    doc.rect(MARGIN, y, cols.reduce((n, c) => n + c.width, 0), 14).fill(INK);
    doc.font('Helvetica-Bold').fontSize(fs).fillColor('#ffffff');
    for (const c of cols) {
      doc.text(c.header, x + pad, y + 3.5, { width: c.width - pad * 2, align: c.align || 'left', lineBreak: false, ellipsis: true });
      x += c.width;
    }
    doc.y = y + 14;
  };
  ensureSpace(doc, 60);
  drawHeader();
  if (!rows.length) {
    doc.font('Helvetica-Oblique').fontSize(fs).fillColor(MUTED).text(empty, MARGIN + pad, doc.y + 3);
    doc.moveDown(0.5);
    return;
  }
  rows.forEach((row, i) => {
    const cells = row.map((c) => (typeof c === 'string' ? { text: c } : c));
    doc.fontSize(fs);
    const h =
      Math.max(
        ...cells.map((c, j) => doc.font(c.bold ? 'Helvetica-Bold' : 'Helvetica').heightOfString(c.text || ' ', { width: cols[j].width - pad * 2 })),
      ) +
      pad * 2;
    if (doc.y + h > doc.page.height - MARGIN - 24) {
      doc.addPage();
      drawHeader();
    }
    const y = doc.y;
    if (i % 2 === 1) doc.rect(MARGIN, y, cols.reduce((n, c) => n + c.width, 0), h).fill('#f1f8f5');
    let x = MARGIN;
    cells.forEach((c, j) => {
      doc
        .font(c.bold ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(fs)
        .fillColor(c.color || '#1d2b26')
        .text(c.text || '', x + pad, y + pad, { width: cols[j].width - pad * 2, align: cols[j].align || 'left' });
      x += cols[j].width;
    });
    doc.y = y + h;
    doc.moveTo(MARGIN, doc.y).lineTo(MARGIN + cols.reduce((n, c) => n + c.width, 0), doc.y).lineWidth(0.4).strokeColor(RULE).stroke();
  });
  doc.x = MARGIN;
  doc.moveDown(0.6);
}

function ragCell(r: Rag): Cell {
  return { text: ragText(r), color: RAG_HEX[r], bold: true };
}

function kpiTiles(doc: Doc, tiles: { label: string; value: string; note?: string; color?: string }[]) {
  const gap = 8;
  const width = (doc.page.width - MARGIN * 2 - gap * (tiles.length - 1)) / tiles.length;
  const y = doc.y;
  tiles.forEach((t, i) => {
    const x = MARGIN + i * (width + gap);
    doc.roundedRect(x, y, width, 54, 5).lineWidth(0.8).strokeColor(RULE).stroke();
    doc.font('Helvetica').fontSize(7).fillColor(MUTED).text(t.label.toUpperCase(), x + 7, y + 7, { width: width - 14 });
    doc.font('Helvetica-Bold').fontSize(17).fillColor(t.color || INK).text(t.value, x + 7, y + 19, { width: width - 14 });
    if (t.note) doc.font('Helvetica').fontSize(6.5).fillColor(MUTED).text(t.note, x + 7, y + 40, { width: width - 14, lineBreak: false, ellipsis: true });
  });
  doc.y = y + 64;
  doc.x = MARGIN;
}

function timeline(doc: Doc, report: PortfolioReport) {
  const projects = report.projects.filter((p) => p.startDate && p.targetEndDate);
  if (!projects.length) return;
  ensureSpace(doc, Math.min(projects.length * 14 + 70, doc.page.height - MARGIN * 2 - 40));
  heading(doc, 'Delivery timeline', 'Bars run from start to target end date. Diamonds are milestones (filled = done, red = overdue). The vertical line is today.');
  const labelW = 190;
  const x0 = MARGIN + labelW;
  const w = doc.page.width - MARGIN - x0;
  const starts = projects.map((p) => p.startDate).concat(report.asOf).sort();
  const ends = projects.map((p) => p.targetEndDate).concat(report.asOf).sort();
  const min = starts[0];
  const max = ends[ends.length - 1];
  const span = Math.max(1, daysBetween(min, max));
  const xOf = (d: string) => x0 + (Math.min(Math.max(daysBetween(min, d), 0), span) / span) * w;
  doc.font('Helvetica').fontSize(6.5).fillColor(MUTED);
  // Month ticks.
  const first = new Date(min + 'T00:00:00Z');
  for (let d = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 1)); d.toISOString().slice(0, 10) <= max; d.setUTCMonth(d.getUTCMonth() + 1)) {
    const iso = d.toISOString().slice(0, 10);
    if (iso < min) continue;
    doc.text(iso.slice(0, 7), xOf(iso) + 1, doc.y, { lineBreak: false });
  }
  doc.y += 10;
  const top = doc.y;
  for (const p of projects) {
    ensureSpace(doc, 16);
    const y = doc.y;
    doc.font('Helvetica').fontSize(7).fillColor('#1d2b26').text(`${p.code}${demoTag(p.isDemo)}`, MARGIN, y + 2, { width: labelW - 6, lineBreak: false, ellipsis: true });
    const xs = xOf(p.startDate);
    const xe = xOf(p.targetEndDate);
    doc.roundedRect(xs, y + 2, Math.max(2, xe - xs), 8, 2).fill(RAG_HEX[p.overall]).fillOpacity(1);
    for (const m of report.milestones.filter((ms) => ms.projectId === p.id)) {
      const mx = xOf(m.dueDate);
      const color = m.status === 'completed' ? INK : m.daysOverdue > 0 ? '#c62828' : '#ffffff';
      doc.save().translate(mx, y + 6).rotate(45).rect(-3, -3, 6, 6).fillAndStroke(color, INK).restore();
    }
    doc.y = y + 14;
  }
  const tx = xOf(report.asOf);
  doc.moveTo(tx, top - 2).lineTo(tx, doc.y).lineWidth(0.8).strokeColor('#0a76db').dash(2, { space: 2 }).stroke().undash();
  doc.x = MARGIN;
  doc.moveDown(0.8);
}

export function buildPortfolioPdf(report: PortfolioReport, meta: ExportMeta): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    layout: 'landscape',
    margin: MARGIN,
    bufferPages: true,
    info: { Title: `Engagement portfolio ${report.asOf} (internal)`, Author: meta.generatedBy, Subject: INTERNAL_FOOTER },
  });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const k = report.kpis;
  const W = doc.page.width - MARGIN * 2;

  // ---- Page 1: executive summary -------------------------------------------------------------
  doc.font('Helvetica-Bold').fontSize(20).fillColor(INK).text('Engagement portfolio', MARGIN, MARGIN);
  doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(`Executive summary as of ${report.asOf} · ${report.filterLabel}`);
  doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#c62828').text(INTERNAL_FOOTER.toUpperCase());
  if (k.demoEngagements) doc.font('Helvetica').fontSize(8).fillColor('#b7791f').text(`${k.demoEngagements} engagement(s) in this report are fictional demo records, marked [Demo].`);
  doc.moveDown(0.6);
  kpiTiles(doc, [
    { label: 'Engagements', value: String(k.engagements), note: `${k.customers} customer(s) · ${k.byStatus.active} active` },
    { label: 'Red / Amber / Green', value: `${k.overall.red} / ${k.overall.amber} / ${k.overall.green}`, note: 'Worse of reported and signals', color: k.overall.red ? RAG_HEX.red : INK },
    { label: 'Status gaps', value: String(k.mismatches), note: 'Reported better than signals', color: k.mismatches ? RAG_HEX.amber : INK },
    { label: 'Critical + high risks', value: String(k.openRisks.critical + k.openRisks.high), note: `${k.openRisks.critical} critical open`, color: k.openRisks.critical ? RAG_HEX.red : INK },
    { label: 'Milestones overdue', value: String(k.milestonesOverdue), note: `${k.milestonesDone}/${k.milestonesTotal} done · ${k.milestonesDueSoon} due in 30 days`, color: k.milestonesOverdue ? RAG_HEX.red : INK },
    { label: 'Actions overdue', value: String(k.actionsOverdue), note: `${k.actionsOpen} open` },
    { label: 'Decisions needed', value: String(k.decisions), note: 'See list below', color: k.decisions ? RAG_HEX.amber : INK },
  ]);

  heading(doc, 'Engagement status', 'Worst first. Reported = project manager’s RAG. Signals = computed from milestones, risks, actions and sprint progress.');
  table(
    doc,
    [
      { header: 'Customer', width: 110 },
      { header: 'Engagement', width: 150 },
      { header: 'Reported', width: 48 },
      { header: 'Signals', width: 44 },
      { header: 'Why', width: 170 },
      { header: 'Plan', width: 34, align: 'right' },
      { header: 'Next milestone', width: 110 },
      { header: 'Delivery', width: W - 666 },
    ],
    report.projects.map((p) => [
      `${p.customerName}`,
      { text: `${p.code} ${p.name}${demoTag(p.isDemo, p.name)}`, bold: p.mismatch },
      ragCell(p.reported),
      ragCell(p.signal),
      p.reasons.slice(0, 3).join('; ') || 'No warning signals',
      `${p.planProgressPct}%`,
      p.nextMilestone ? `${p.nextMilestone.dueDate} ${p.nextMilestone.title}` : '–',
      sprintText(p),
    ]),
    'No engagements match the filters.',
  );

  heading(doc, 'Decisions needed', 'From the data: critical risks with no mitigation started, status gaps, past end dates, charters in review, projects on hold.');
  table(
    doc,
    [
      { header: 'Decision', width: 190 },
      { header: 'Engagement', width: 150 },
      { header: 'Detail', width: 280 },
      { header: 'Owner', width: W - 620 },
    ],
    report.decisions.map((d) => [{ text: d.title, bold: true }, `${d.projectCode} · ${d.customerName}${demoTag(d.isDemo, d.customerName)}`, d.detail, d.owner]),
    'No decisions are waiting.',
  );

  heading(doc, 'Top risks across the portfolio');
  riskTable(doc, report, 10, W);

  timeline(doc, report);

  heading(doc, 'Not tracked in this report');
  doc.font('Helvetica').fontSize(8).fillColor(MUTED);
  for (const n of report.notTracked) doc.text(`• ${n}`, { width: W });

  // ---- Per customer ------------------------------------------------------------------------
  for (const c of report.customers) {
    doc.addPage();
    doc.font('Helvetica-Bold').fontSize(16).fillColor(INK).text(`${c.name}${demoTag(c.isDemo, c.name)}`, MARGIN, MARGIN);
    doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(`Customer service report · ${c.code} · ${c.tier} · ${c.industry} · ${c.region} · contact ${c.primaryContactName || 'not recorded'}`);
    doc.moveDown(0.3);
    doc.font('Helvetica-Bold').fontSize(10).fillColor(RAG_HEX[c.overall]).text(`Overall: ${ragText(c.overall)}`, { continued: true });
    doc.font('Helvetica').fillColor('#1d2b26').text(`  ${c.summary}`);
    doc.moveDown(0.4);
    kpiTiles(doc, [
      { label: 'Engagements', value: String(c.projects.length) },
      { label: 'Milestones done', value: `${c.milestonesDone}/${c.milestonesTotal}`, note: `${c.milestonesOverdue} overdue`, color: c.milestonesOverdue ? RAG_HEX.red : INK },
      { label: 'Critical + high risks', value: String(c.openRisks.critical + c.openRisks.high), note: `${c.openRisks.medium + c.openRisks.low} medium/low` },
      { label: 'Actions open', value: String(c.actionsOpen), note: `${c.actionsOverdue} overdue` },
      { label: 'Stories done', value: `${c.storiesDone}/${c.storiesTotal}`, note: pct(c.storiesDone, c.storiesTotal) },
    ]);
    heading(doc, 'Engagements');
    table(
      doc,
      [
        { header: 'Engagement', width: 170 },
        { header: 'Status', width: 50 },
        { header: 'Reported', width: 48 },
        { header: 'Signals', width: 44 },
        { header: 'Why', width: 140 },
        { header: 'Dates', width: 80 },
        { header: 'Manager', width: 80 },
        { header: 'Charter', width: 50 },
        { header: 'Delivery', width: W - 662 },
      ],
      c.projects.map((p) => [
        `${p.code} ${p.name}${demoTag(p.isDemo, p.name)}`,
        p.status.replace('_', ' '),
        ragCell(p.reported),
        ragCell(p.signal),
        p.reasons.join('; ') || 'No warning signals',
        `${p.startDate} to ${p.targetEndDate}`,
        p.manager,
        p.charterStatus.replace('_', ' '),
        sprintText(p),
      ]),
    );
    heading(doc, 'Top open risks');
    table(
      doc,
      [
        { header: 'Score', width: 58 },
        { header: 'Risk', width: 222 },
        { header: 'Engagement', width: 90 },
        { header: 'Status', width: 60 },
        { header: 'Owner', width: 100 },
        { header: 'Mitigation', width: W - 530 },
      ],
      c.topRisks.map((r) => [
        { text: `${r.score} ${BAND_LABEL[r.band]}`, color: BAND_HEX[r.band], bold: true },
        `${r.riskKey} ${r.title}`,
        r.projectCode,
        r.status,
        r.owner,
        r.mitigationPlan,
      ]),
      'No open risks.',
    );
    heading(doc, 'Next milestones');
    table(
      doc,
      [
        { header: 'Due', width: 64 },
        { header: 'Milestone', width: 260 },
        { header: 'Engagement', width: 100 },
        { header: 'Status', width: 70 },
        { header: 'Progress', width: 50, align: 'right' },
        { header: 'Owner', width: W - 544 },
      ],
      c.upcoming.map((m) => [
        { text: m.dueDate, color: m.daysOverdue ? RAG_HEX.red : undefined, bold: m.daysOverdue > 0 },
        `${m.title}${m.daysOverdue ? ` (${m.daysOverdue} days late)` : ''}`,
        m.projectCode,
        m.status.replace('_', ' '),
        `${m.progressPct}%`,
        m.owner,
      ]),
      'No open milestones.',
    );
  }

  // ---- Risk report ----------------------------------------------------------------------------
  doc.addPage();
  doc.font('Helvetica-Bold').fontSize(16).fillColor(INK).text('Risk report', MARGIN, MARGIN);
  doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(
    `Every open or mitigating risk in scope, ranked by severity (likelihood x impact, 1-25). Critical 20+, high 12-19, medium 6-11, low 1-5. ${report.risks.length} risk(s).`,
  );
  doc.moveDown(0.4);
  riskTable(doc, report, Infinity, W);

  // ---- Delivery: blockers and team load --------------------------------------------------
  doc.addPage();
  doc.font('Helvetica-Bold').fontSize(16).fillColor(INK).text('Delivery detail', MARGIN, MARGIN);
  heading(doc, 'Sprint and Kanban snapshot');
  table(
    doc,
    [
      { header: 'Engagement', width: 170 },
      { header: 'Method', width: 50 },
      { header: 'Active sprint', width: 200 },
      ...STORY_STATUSES.map((s) => ({ header: s.replace('_', ' '), width: 52, align: 'right' as const })),
      { header: 'Points done', width: W - 680, align: 'right' },
    ],
    report.projects.map((p) => [
      `${p.code}${demoTag(p.isDemo)}`,
      p.methodology,
      sprintText(p),
      ...STORY_STATUSES.map((s) => String(p.kanban[s])),
      `${p.pointsDone}/${p.pointsTotal}`,
    ]),
  );
  heading(doc, 'Blockers and overdue items', 'Overdue milestones, actions and stories, worst first.');
  table(
    doc,
    [
      { header: 'Type', width: 55 },
      { header: 'Item', width: 290 },
      { header: 'Priority', width: 55 },
      { header: 'Engagement', width: 110 },
      { header: 'Owner', width: 110 },
      { header: 'Due', width: 60 },
      { header: 'Days late', width: W - 680, align: 'right' },
    ],
    report.blockers.map((b) => [b.kind, b.title, b.priority, `${b.projectCode}${demoTag(b.isDemo)}`, b.owner, b.dueDate, { text: String(b.daysOverdue), color: RAG_HEX.red, bold: true }]),
    'Nothing is overdue.',
  );
  heading(doc, 'Team load', 'Counted in items and story points; the app holds no capacity or hours.');
  table(
    doc,
    [
      { header: 'Person', width: 150 },
      { header: 'Engagements', width: 70, align: 'right' },
      { header: 'Open stories', width: 70, align: 'right' },
      { header: 'Open points', width: 70, align: 'right' },
      { header: 'Overdue stories', width: 80, align: 'right' },
      { header: 'Open actions', width: 70, align: 'right' },
      { header: 'Overdue actions', width: 80, align: 'right' },
      { header: 'Risks owned', width: 70, align: 'right' },
      { header: 'Critical/high owned', width: W - 660, align: 'right' },
    ],
    report.team.map((t) => [t.name, String(t.projects), String(t.openStories), String(t.openPoints), String(t.overdueStories), String(t.openActions), String(t.overdueActions), String(t.risksOwned), String(t.criticalHighRisksOwned)]),
  );

  // ---- Footer on every page --------------------------------------------------------------------
  const range = doc.bufferedPageRange();
  const foot = footerText(meta);
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const y = doc.page.height - MARGIN + 8;
    doc.page.margins.bottom = 0;
    doc.moveTo(MARGIN, y - 4).lineTo(doc.page.width - MARGIN, y - 4).lineWidth(0.5).strokeColor(RULE).stroke();
    doc.font('Helvetica').fontSize(7).fillColor(MUTED).text(foot, MARGIN, y, { width: W - 80, lineBreak: false });
    doc.text(`Page ${i + 1} of ${range.count}`, doc.page.width - MARGIN - 80, y, { width: 80, align: 'right', lineBreak: false });
  }
  doc.end();
  return done;
}

function riskTable(doc: Doc, report: PortfolioReport, limit: number, W: number) {
  table(
    doc,
    [
      { header: 'Score', width: 58 },
      { header: 'Risk', width: 210 },
      { header: 'Category', width: 80 },
      { header: 'Engagement', width: 130 },
      { header: 'Status', width: 55 },
      { header: 'Owner', width: 90 },
      { header: 'Age (d)', width: 38, align: 'right' },
      { header: 'Mitigation', width: W - 661 },
    ],
    report.risks.slice(0, limit).map((r) => [
      { text: `${r.score} ${BAND_LABEL[r.band]}`, color: BAND_HEX[r.band], bold: true },
      `${r.riskKey} ${r.title}`,
      r.category,
      `${r.projectCode} · ${r.customerName}${demoTag(r.isDemo, r.customerName)}`,
      r.status,
      r.owner,
      String(r.ageDays),
      r.mitigationPlan,
    ]),
    'No open risks.',
  );
}

// =============================================================================================
// Excel
// =============================================================================================

const XL_RAG: Record<Rag, string> = { red: 'FFFFE3E3', amber: 'FFFFF4CC', green: 'FFD9FCEE' };
const XL_BAND: Record<RiskBand, string> = { critical: 'FFFFE3E3', high: 'FFFFE8D6', medium: 'FFFFF4CC', low: 'FFECFDF6' };

function sheetName(base: string, used: Set<string>): string {
  const clean = base.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31).trim() || 'Sheet';
  let name = clean;
  let i = 2;
  while (used.has(name.toLowerCase())) name = `${clean.slice(0, 27)} (${i++})`;
  used.add(name.toLowerCase());
  return name;
}

interface XCol {
  header: string;
  key: string;
  width: number;
}

function addTable(
  ws: ExcelJS.Worksheet,
  startRow: number,
  cols: XCol[],
  rows: Record<string, string | number | null>[],
  fill?: (row: Record<string, string | number | null>, key: string) => string | undefined,
): number {
  const header = ws.getRow(startRow);
  cols.forEach((c, i) => {
    const cell = header.getCell(i + 1);
    cell.value = c.header;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF00472E' } };
    cell.alignment = { vertical: 'middle', wrapText: true };
    const col = ws.getColumn(i + 1);
    col.width = Math.max(col.width || 0, c.width);
  });
  rows.forEach((r, ri) => {
    const row = ws.getRow(startRow + 1 + ri);
    cols.forEach((c, i) => {
      const cell = row.getCell(i + 1);
      cell.value = r[c.key] ?? '';
      cell.alignment = { vertical: 'top', wrapText: typeof r[c.key] === 'string' && String(r[c.key]).length > c.width };
      const f = fill?.(r, c.key);
      if (f) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: f } };
    });
  });
  if (rows.length) {
    ws.autoFilter = { from: { row: startRow, column: 1 }, to: { row: startRow + rows.length, column: cols.length } };
  } else {
    ws.getRow(startRow + 1).getCell(1).value = 'Nothing to show.';
  }
  return startRow + Math.max(rows.length, 1) + 1;
}

function sheetHeader(ws: ExcelJS.Worksheet, title: string, report: PortfolioReport, meta: ExportMeta): number {
  ws.getCell('A1').value = title;
  ws.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FF00472E' } };
  ws.getCell('A2').value = `As of ${report.asOf} · ${report.filterLabel}`;
  ws.getCell('A3').value = footerText(meta);
  ws.getCell('A3').font = { bold: true, color: { argb: 'FFC62828' } };
  ws.headerFooter.oddFooter = `&L${footerText(meta).replace(/&/g, '&&')}&RPage &P of &N`;
  ws.headerFooter.evenFooter = ws.headerFooter.oddFooter;
  ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 };
  return 5;
}

const ragFill = (keys: string[]) => (r: Record<string, string | number | null>, key: string) =>
  keys.includes(key) ? XL_RAG[String(r[key]).toLowerCase() as Rag] : undefined;

function projectRow(p: ProjectRollup): Record<string, string | number | null> {
  return {
    customer: p.customerName,
    code: p.code,
    name: p.name,
    demo: p.isDemo ? 'Demo' : '',
    status: p.status,
    reported: ragText(p.reported),
    signal: ragText(p.signal),
    overall: ragText(p.overall),
    gap: p.mismatch ? 'Reported better than signals' : '',
    reasons: p.reasons.join('; '),
    manager: p.manager,
    sponsor: p.sponsor,
    charter: p.charterStatus,
    methodology: p.methodology,
    stage: p.targetCsdmStage,
    start: p.startDate,
    end: p.targetEndDate,
    plan: p.planProgressPct / 100,
    msDone: p.milestonesDone,
    msTotal: p.milestonesTotal,
    msOverdue: p.milestonesOverdue,
    next: p.nextMilestone ? `${p.nextMilestone.dueDate} ${p.nextMilestone.title}` : '',
    crit: p.openRisks.critical,
    high: p.openRisks.high,
    med: p.openRisks.medium,
    low: p.openRisks.low,
    actionsOpen: p.actionsOpen,
    actionsOverdue: p.actionsOverdue,
    storiesDone: p.storiesDone,
    storiesTotal: p.storiesTotal,
    team: p.teamSize,
    budget: p.budgetUsd || null,
  };
}

const PROJECT_COLS: XCol[] = [
  { header: 'Customer', key: 'customer', width: 30 },
  { header: 'Code', key: 'code', width: 16 },
  { header: 'Engagement', key: 'name', width: 42 },
  { header: 'Demo', key: 'demo', width: 7 },
  { header: 'Status', key: 'status', width: 11 },
  { header: 'Reported', key: 'reported', width: 10 },
  { header: 'Signals', key: 'signal', width: 10 },
  { header: 'Overall', key: 'overall', width: 10 },
  { header: 'Status gap', key: 'gap', width: 16 },
  { header: 'Why (signals)', key: 'reasons', width: 50 },
  { header: 'Manager', key: 'manager', width: 20 },
  { header: 'Sponsor', key: 'sponsor', width: 20 },
  { header: 'Charter', key: 'charter', width: 11 },
  { header: 'Method', key: 'methodology', width: 9 },
  { header: 'Target stage', key: 'stage', width: 10 },
  { header: 'Start', key: 'start', width: 11 },
  { header: 'Target end', key: 'end', width: 11 },
  { header: 'Plan progress', key: 'plan', width: 10 },
  { header: 'Milestones done', key: 'msDone', width: 10 },
  { header: 'Milestones', key: 'msTotal', width: 10 },
  { header: 'Milestones overdue', key: 'msOverdue', width: 10 },
  { header: 'Next milestone', key: 'next', width: 36 },
  { header: 'Critical risks', key: 'crit', width: 8 },
  { header: 'High risks', key: 'high', width: 8 },
  { header: 'Medium risks', key: 'med', width: 8 },
  { header: 'Low risks', key: 'low', width: 8 },
  { header: 'Actions open', key: 'actionsOpen', width: 8 },
  { header: 'Actions overdue', key: 'actionsOverdue', width: 8 },
  { header: 'Stories done', key: 'storiesDone', width: 8 },
  { header: 'Stories', key: 'storiesTotal', width: 8 },
  { header: 'Team size', key: 'team', width: 8 },
  { header: 'Budget EUR (as entered)', key: 'budget', width: 14 },
];

export async function buildPortfolioXlsx(report: PortfolioReport, meta: ExportMeta): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = meta.generatedBy;
  wb.created = meta.generatedAt;
  wb.title = `Engagement portfolio ${report.asOf} (internal)`;
  wb.subject = INTERNAL_FOOTER;
  const used = new Set<string>();
  const k = report.kpis;

  // Summary
  const sum = wb.addWorksheet(sheetName('Portfolio summary', used));
  let row = sheetHeader(sum, 'Engagement portfolio: summary', report, meta);
  const kpiRows: [string, string | number][] = [
    ['Customers', k.customers],
    ['Engagements', k.engagements],
    ['Active', k.byStatus.active],
    ['Planning', k.byStatus.planning],
    ['On hold', k.byStatus.on_hold],
    ['Overall red', k.overall.red],
    ['Overall amber', k.overall.amber],
    ['Overall green', k.overall.green],
    ['Status gaps (reported better than signals)', k.mismatches],
    ['Open risks: critical', k.openRisks.critical],
    ['Open risks: high', k.openRisks.high],
    ['Open risks: medium', k.openRisks.medium],
    ['Open risks: low', k.openRisks.low],
    ['Milestones done', `${k.milestonesDone} of ${k.milestonesTotal}`],
    ['Milestones overdue', k.milestonesOverdue],
    ['Milestones due in 30 days', k.milestonesDueSoon],
    ['Actions open', k.actionsOpen],
    ['Actions overdue', k.actionsOverdue],
    ['Stories done', `${k.storiesDone} of ${k.storiesTotal}`],
    ['Story points done', `${k.pointsDone} of ${k.pointsTotal}`],
    ['Active sprints', k.activeSprints],
    ['Sprints behind', k.sprintsBehind],
    ['Decisions needed', k.decisions],
    ['Demo engagements in this file', k.demoEngagements],
  ];
  row = addTable(sum, row, [{ header: 'Measure', key: 'm', width: 44 }, { header: 'Value', key: 'v', width: 18 }], kpiRows.map(([m, v]) => ({ m, v })));
  sum.autoFilter = undefined as unknown as ExcelJS.AutoFilter;
  sum.getCell(`A${row + 1}`).value = 'Not tracked in this report';
  sum.getCell(`A${row + 1}`).font = { bold: true };
  report.notTracked.forEach((n, i) => (sum.getCell(`A${row + 2 + i}`).value = n));

  // Engagements
  const eng = wb.addWorksheet(sheetName('Engagements', used), { views: [{ state: 'frozen', ySplit: 5 }] });
  addTable(eng, sheetHeader(eng, 'Engagements (worst first)', report, meta), PROJECT_COLS, report.projects.map(projectRow), ragFill(['reported', 'signal', 'overall']));
  eng.getColumn(18).numFmt = '0%';
  eng.getColumn(32).numFmt = '#,##0';

  // Risk register
  const rk = wb.addWorksheet(sheetName('Risk register', used), { views: [{ state: 'frozen', ySplit: 5 }] });
  addTable(
    rk,
    sheetHeader(rk, 'Risk register: open and mitigating risks, ranked by severity', report, meta),
    [
      { header: 'Rank', key: 'rank', width: 6 },
      { header: 'Score', key: 'score', width: 7 },
      { header: 'Band', key: 'band', width: 10 },
      { header: 'Key', key: 'key', width: 12 },
      { header: 'Risk', key: 'title', width: 46 },
      { header: 'Category', key: 'category', width: 20 },
      { header: 'Likelihood', key: 'l', width: 9 },
      { header: 'Impact', key: 'i', width: 8 },
      { header: 'Status', key: 'status', width: 11 },
      { header: 'Owner', key: 'owner', width: 22 },
      { header: 'Customer', key: 'customer', width: 28 },
      { header: 'Engagement', key: 'project', width: 16 },
      { header: 'Demo', key: 'demo', width: 7 },
      { header: 'Age (days)', key: 'age', width: 9 },
      { header: 'Mitigation', key: 'mitigation', width: 60 },
    ],
    report.risks.map((r, i) => ({
      rank: i + 1,
      score: r.score,
      band: BAND_LABEL[r.band],
      key: r.riskKey,
      title: r.title,
      category: r.category,
      l: r.likelihood,
      i: r.impact,
      status: r.status,
      owner: r.owner,
      customer: r.customerName,
      project: r.projectCode,
      demo: r.isDemo ? 'Demo' : '',
      age: r.ageDays,
      mitigation: r.mitigationPlan,
    })),
    (r, key) => (key === 'band' ? XL_BAND[String(r.band).toLowerCase() as RiskBand] : undefined),
  );

  // Milestones
  const ms = wb.addWorksheet(sheetName('Milestones', used), { views: [{ state: 'frozen', ySplit: 5 }] });
  addTable(
    ms,
    sheetHeader(ms, 'Milestones and delivery timeline', report, meta),
    [
      { header: 'Due', key: 'due', width: 11 },
      { header: 'Start', key: 'start', width: 11 },
      { header: 'Milestone', key: 'title', width: 44 },
      { header: 'Phase', key: 'phase', width: 7 },
      { header: 'Status', key: 'status', width: 12 },
      { header: 'Progress', key: 'progress', width: 9 },
      { header: 'Days overdue', key: 'late', width: 9 },
      { header: 'Owner', key: 'owner', width: 22 },
      { header: 'Customer', key: 'customer', width: 28 },
      { header: 'Engagement', key: 'project', width: 16 },
      { header: 'Demo', key: 'demo', width: 7 },
    ],
    report.milestones.map((m) => ({
      due: m.dueDate,
      start: m.startDate,
      title: m.title,
      phase: m.phaseNumber,
      status: m.status,
      progress: m.progressPct / 100,
      late: m.daysOverdue || null,
      owner: m.owner,
      customer: m.customerName,
      project: m.projectCode,
      demo: m.isDemo ? 'Demo' : '',
    })),
    (r, key) => (key === 'late' && r.late ? XL_RAG.red : key === 'status' && r.status === 'at_risk' ? XL_RAG.amber : undefined),
  );
  ms.getColumn(6).numFmt = '0%';

  // Sprint & Kanban
  const sk = wb.addWorksheet(sheetName('Sprint & Kanban', used), { views: [{ state: 'frozen', ySplit: 5 }] });
  addTable(
    sk,
    sheetHeader(sk, 'Sprint and Kanban snapshot', report, meta),
    [
      { header: 'Customer', key: 'customer', width: 28 },
      { header: 'Engagement', key: 'project', width: 16 },
      { header: 'Demo', key: 'demo', width: 7 },
      { header: 'Method', key: 'method', width: 9 },
      { header: 'Active sprint', key: 'sprint', width: 26 },
      { header: 'Sprint start', key: 'ss', width: 11 },
      { header: 'Sprint end', key: 'se', width: 11 },
      { header: 'Committed pts', key: 'cp', width: 10 },
      { header: 'Done pts', key: 'dp', width: 9 },
      { header: 'Done %', key: 'dpct', width: 8 },
      { header: 'Elapsed %', key: 'epct', width: 9 },
      { header: 'Behind', key: 'behind', width: 8 },
      { header: 'Sprints completed', key: 'sc', width: 10 },
      ...STORY_STATUSES.map((s) => ({ header: s.replace('_', ' '), key: `k_${s}`, width: 10 })),
      { header: 'Points done', key: 'pd', width: 9 },
      { header: 'Points total', key: 'pt', width: 9 },
    ],
    report.projects.map((p) => ({
      customer: p.customerName,
      project: p.code,
      demo: p.isDemo ? 'Demo' : '',
      method: p.methodology,
      sprint: p.activeSprint?.name || '',
      ss: p.activeSprint?.startDate || '',
      se: p.activeSprint?.endDate || '',
      cp: p.activeSprint?.committedPoints ?? null,
      dp: p.activeSprint?.donePoints ?? null,
      dpct: p.activeSprint ? p.activeSprint.donePct / 100 : null,
      epct: p.activeSprint ? p.activeSprint.elapsedPct / 100 : null,
      behind: p.activeSprint?.behind ? 'Yes' : '',
      sc: p.sprintsCompleted,
      ...Object.fromEntries(STORY_STATUSES.map((s) => [`k_${s}`, p.kanban[s]])),
      pd: p.pointsDone,
      pt: p.pointsTotal,
    })),
    (r, key) => (key === 'behind' && r.behind ? XL_RAG.amber : undefined),
  );
  sk.getColumn(10).numFmt = '0%';
  sk.getColumn(11).numFmt = '0%';

  // Decisions, blockers, team
  const dc = wb.addWorksheet(sheetName('Decisions', used));
  addTable(
    dc,
    sheetHeader(dc, 'Decisions needed', report, meta),
    [
      { header: 'Decision', key: 'title', width: 44 },
      { header: 'Detail', key: 'detail', width: 60 },
      { header: 'Owner', key: 'owner', width: 22 },
      { header: 'Customer', key: 'customer', width: 28 },
      { header: 'Engagement', key: 'project', width: 16 },
      { header: 'Demo', key: 'demo', width: 7 },
    ],
    report.decisions.map((d) => ({ title: d.title, detail: d.detail, owner: d.owner, customer: d.customerName, project: d.projectCode, demo: d.isDemo ? 'Demo' : '' })),
  );
  const bl = wb.addWorksheet(sheetName('Blockers & overdue', used));
  addTable(
    bl,
    sheetHeader(bl, 'Blockers and overdue items', report, meta),
    [
      { header: 'Type', key: 'kind', width: 10 },
      { header: 'Item', key: 'title', width: 50 },
      { header: 'Priority', key: 'priority', width: 10 },
      { header: 'Owner', key: 'owner', width: 22 },
      { header: 'Due', key: 'due', width: 11 },
      { header: 'Days overdue', key: 'late', width: 10 },
      { header: 'Customer', key: 'customer', width: 28 },
      { header: 'Engagement', key: 'project', width: 16 },
      { header: 'Demo', key: 'demo', width: 7 },
    ],
    report.blockers.map((b) => ({ kind: b.kind, title: b.title, priority: b.priority, owner: b.owner, due: b.dueDate, late: b.daysOverdue, customer: b.customerName, project: b.projectCode, demo: b.isDemo ? 'Demo' : '' })),
  );
  const tm = wb.addWorksheet(sheetName('Team load', used));
  addTable(
    tm,
    sheetHeader(tm, 'Team load (items and story points; no capacity data in the app)', report, meta),
    [
      { header: 'Person', key: 'name', width: 26 },
      { header: 'Engagements', key: 'projects', width: 11 },
      { header: 'Open stories', key: 'os', width: 11 },
      { header: 'Open points', key: 'op', width: 11 },
      { header: 'Overdue stories', key: 'ods', width: 11 },
      { header: 'Open actions', key: 'oa', width: 11 },
      { header: 'Overdue actions', key: 'oda', width: 11 },
      { header: 'Risks owned', key: 'ro', width: 11 },
      { header: 'Critical/high risks owned', key: 'rch', width: 13 },
    ],
    report.team.map((t) => ({ name: t.name, projects: t.projects, os: t.openStories, op: t.openPoints, ods: t.overdueStories, oa: t.openActions, oda: t.overdueActions, ro: t.risksOwned, rch: t.criticalHighRisksOwned })),
  );

  // Customer service report: one overview sheet, then one sheet per customer.
  const cs = wb.addWorksheet(sheetName('Customer service', used));
  addTable(
    cs,
    sheetHeader(cs, 'Customer service report: overview', report, meta),
    [
      { header: 'Customer', key: 'name', width: 32 },
      { header: 'Code', key: 'code', width: 14 },
      { header: 'Demo', key: 'demo', width: 7 },
      { header: 'Tier', key: 'tier', width: 11 },
      { header: 'Overall', key: 'overall', width: 9 },
      { header: 'Engagements', key: 'n', width: 11 },
      { header: 'Milestones done', key: 'md', width: 10 },
      { header: 'Milestones', key: 'mt', width: 10 },
      { header: 'Milestones overdue', key: 'mo', width: 10 },
      { header: 'Critical + high risks', key: 'ch', width: 10 },
      { header: 'Actions overdue', key: 'ao', width: 10 },
      { header: 'Stories done', key: 'sd', width: 10 },
      { header: 'Stories', key: 'st', width: 10 },
      { header: 'Summary', key: 'summary', width: 70 },
    ],
    report.customers.map((c) => ({
      name: c.name,
      code: c.code,
      demo: c.isDemo ? 'Demo' : '',
      tier: c.tier,
      overall: ragText(c.overall),
      n: c.projects.length,
      md: c.milestonesDone,
      mt: c.milestonesTotal,
      mo: c.milestonesOverdue,
      ch: c.openRisks.critical + c.openRisks.high,
      ao: c.actionsOverdue,
      sd: c.storiesDone,
      st: c.storiesTotal,
      summary: c.summary,
    })),
    ragFill(['overall']),
  );
  for (const c of report.customers) {
    const ws = wb.addWorksheet(sheetName(`C ${c.code}`, used));
    let r = sheetHeader(ws, `Customer service report: ${c.name}${demoTag(c.isDemo, c.name)}`, report, meta);
    ws.getCell(`A${r}`).value = `Overall ${ragText(c.overall)}. ${c.summary}`;
    ws.getCell(`A${r}`).font = { bold: true };
    r += 2;
    r = addTable(ws, r, PROJECT_COLS.filter((col) => col.key !== 'customer'), c.projects.map(projectRow), ragFill(['reported', 'signal', 'overall'])) + 1;
    ws.getCell(`A${r}`).value = 'Top open risks';
    ws.getCell(`A${r}`).font = { bold: true };
    r = addTable(
      ws,
      r + 1,
      [
        { header: 'Score', key: 'score', width: 8 },
        { header: 'Band', key: 'band', width: 10 },
        { header: 'Risk', key: 'title', width: 46 },
        { header: 'Engagement', key: 'project', width: 16 },
        { header: 'Owner', key: 'owner', width: 22 },
        { header: 'Mitigation', key: 'mitigation', width: 60 },
      ],
      c.topRisks.map((x) => ({ score: x.score, band: BAND_LABEL[x.band], title: `${x.riskKey} ${x.title}`, project: x.projectCode, owner: x.owner, mitigation: x.mitigationPlan })),
    ) + 1;
    ws.getCell(`A${r}`).value = 'Next milestones';
    ws.getCell(`A${r}`).font = { bold: true };
    addTable(
      ws,
      r + 1,
      [
        { header: 'Due', key: 'due', width: 11 },
        { header: 'Milestone', key: 'title', width: 44 },
        { header: 'Engagement', key: 'project', width: 16 },
        { header: 'Status', key: 'status', width: 12 },
        { header: 'Days overdue', key: 'late', width: 10 },
        { header: 'Owner', key: 'owner', width: 22 },
      ],
      c.upcoming.map((m) => ({ due: m.dueDate, title: m.title, project: m.projectCode, status: m.status, late: m.daysOverdue || null, owner: m.owner })),
    );
    ws.autoFilter = undefined as unknown as ExcelJS.AutoFilter;
  }

  return Buffer.from(await wb.xlsx.writeBuffer());
}
