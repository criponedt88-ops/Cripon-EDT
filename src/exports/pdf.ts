/** Export PDF à texte sélectionnable (jsPDF + autotable), fond blanc, cellules fusionnées. */
import { jsPDF } from 'jspdf';
import autoTable, { type CellDef, type RowInput } from 'jspdf-autotable';
import { HIGHLIGHT_HEX } from '../domain/roles';
import type { Plan } from '../domain/types';
import { exportGrid, exportTitle, type ExportOptions } from './common';

function pdfSafe(s: string): string {
  return s.replace(/[\u26a0\u25cb]/g, '!').replace(/[\u2009\u202f]/g, ' ');
}

function tint(hex: string): [number, number, number] {
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  const mix = (x: number) => Math.round(x + (255 - x) * 0.55);
  return [mix(r), mix(g), mix(b)];
}

export function exportPdf(plan: Plan, opts: ExportOptions): Blob {
  const { plan: p, rows, slots } = exportGrid(plan, opts);
  const landscape = p.columns.length > 6;
  const doc = new jsPDF({ orientation: landscape ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  const w = doc.internal.pageSize.getWidth();
  doc.text(exportTitle(plan, opts.date), w / 2, 10, { align: 'center' });
  const head: RowInput[] = [['', ...p.columns.map((c) => c.header || (c.kind === 'cpe' ? 'CPE' : ''))]];
  const labelStart = rows.map((r, i) => !(r.labelGroup && i > 0 && rows[i - 1].labelGroup === r.labelGroup));
  const body: RowInput[] = rows.map((row, ri) => {
    const line: CellDef[] = [];
    if (labelStart[ri]) {
      let span = 1;
      while (row.labelGroup && ri + span < rows.length && rows[ri + span].labelGroup === row.labelGroup) span++;
      line.push({ content: row.label, rowSpan: span, styles: { fontSize: 6.5 } });
    }
    for (const col of p.columns) {
      const s = slots.get(col.id)?.get(ri);
      if (s === 'covered') continue;
      if (!s) {
        line.push({ content: '' });
        continue;
      }
      const c = s.cell;
      const text = pdfSafe(c.paras.map((pp) => pp.runs.map((r) => r.text).join('')).join('\n'));
      const hl = c.paras.flatMap((pp) => pp.runs).find((r) => r.highlight && HIGHLIGHT_HEX[r.highlight]);
      const fill: [number, number, number] | undefined = c.dark ? [38, 38, 38] : col.id === 'col_apourvoir' ? [253, 232, 232] : hl ? tint(HIGHLIGHT_HEX[hl.highlight!]) : undefined;
      line.push({ content: col.id === 'col_apourvoir' ? `À pourvoir : ${text}` : text, rowSpan: s.span, styles: fill ? { fillColor: fill } : {} });
    }
    return line;
  });
  const fontSize = p.columns.length > 6 ? 6 : rows.length > 34 ? 6.5 : 7.2;
  autoTable(doc, {
    head,
    body,
    startY: 14,
    theme: 'grid',
    margin: { left: 6, right: 6, top: 8, bottom: 8 },
    styles: { font: 'helvetica', fontSize, halign: 'center', valign: 'middle', cellPadding: 0.6, textColor: 20, lineColor: 0, lineWidth: 0.15, overflow: 'linebreak' },
    headStyles: { fillColor: [235, 235, 235], textColor: 0, fontStyle: 'bold' },
    columnStyles: { 0: { cellWidth: 17 } },
    rowPageBreak: 'avoid',
  });
  const y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 280;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  p.notes.forEach((n, i) => doc.text(pdfSafe(n), w / 2, Math.min(y + 5 + i * 4, doc.internal.pageSize.getHeight() - 4), { align: 'center' }));
  return doc.output('blob');
}
