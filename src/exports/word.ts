/** Export Word natif (.docx) : tableau A4, cellules fusionnées, horaires, texte centré, surlignages. */
import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  VerticalMergeType,
  WidthType,
} from 'docx';
import type { Para } from '../domain/types';
import type { Plan } from '../domain/types';
import { exportGrid, exportTitle, type ExportOptions } from './common';

const HL_DOCX = new Set(['yellow', 'green', 'cyan', 'magenta', 'blue', 'red', 'darkBlue', 'darkCyan', 'darkGreen', 'darkMagenta', 'darkRed', 'darkYellow', 'darkGray', 'lightGray', 'black', 'white']);

function paras(ps: Para[], size: number, extraPrefix?: string): Paragraph[] {
  if (!ps.length) return [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: extraPrefix ?? '', size })] })];
  return ps.map(
    (p, i) =>
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 0, after: 0 },
        children: [
          ...(i === 0 && extraPrefix ? [new TextRun({ text: extraPrefix, size })] : []),
          ...p.runs.map(
            (r) =>
              new TextRun({
                text: r.text,
                size,
                bold: r.bold,
                italics: r.italic,
                ...(r.highlight && HL_DOCX.has(r.highlight) ? { highlight: r.highlight } : {}),
                ...(r.shade ? { shading: { type: ShadingType.CLEAR, color: 'auto', fill: r.shade } } : {}),
              }),
          ),
        ],
      }),
  );
}

export async function exportWord(plan: Plan, opts: ExportOptions): Promise<Blob> {
  const { plan: p, rows, slots } = exportGrid(plan, opts);
  const landscape = p.columns.length > 6;
  const pageW = landscape ? 16838 : 11906;
  const margin = 500;
  const usable = pageW - 2 * margin;
  const timeW = 1100;
  const colW = Math.floor((usable - timeW) / Math.max(1, p.columns.length));
  const size = p.columns.length > 6 ? 14 : 16; // demi-points
  const border = { style: BorderStyle.SINGLE, size: 4, color: '000000' };
  const borders = { top: border, bottom: border, left: border, right: border };

  const header = new TableRow({
    tableHeader: true,
    children: [
      new TableCell({ width: { size: timeW, type: WidthType.DXA }, borders, children: [new Paragraph('')] }),
      ...p.columns.map(
        (c) =>
          new TableCell({
            width: { size: colW, type: WidthType.DXA },
            borders,
            verticalAlign: VerticalAlign.CENTER,
            children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: c.header, size, bold: false })] })],
          }),
      ),
    ],
  });

  // groupes de libellés horaires
  const labelStart = rows.map((r, i) => !(r.labelGroup && i > 0 && rows[i - 1].labelGroup === r.labelGroup));
  const body = rows.map(
    (row, ri) =>
      new TableRow({
        children: [
          new TableCell({
            width: { size: timeW, type: WidthType.DXA },
            borders,
            verticalAlign: VerticalAlign.CENTER,
            ...(row.labelGroup ? { verticalMerge: labelStart[ri] ? VerticalMergeType.RESTART : VerticalMergeType.CONTINUE } : {}),
            children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: labelStart[ri] ? row.label : '', size: size - 2 })] })],
          }),
          ...p.columns.map((col) => {
            const s = slots.get(col.id)?.get(ri);
            if (s === 'covered') {
              // continuation de fusion verticale
              let k = ri;
              let origin: { cell: Plan['cells'][number]; span: number } | null = null;
              while (k >= 0) {
                const x = slots.get(col.id)?.get(k);
                if (x && x !== 'covered') {
                  origin = x;
                  break;
                }
                k--;
              }
              return new TableCell({
                width: { size: colW, type: WidthType.DXA },
                borders,
                verticalMerge: VerticalMergeType.CONTINUE,
                ...(origin?.cell.dark ? { shading: { type: ShadingType.CLEAR, color: 'auto', fill: '262626' } } : {}),
                children: [new Paragraph('')],
              });
            }
            if (!s) return new TableCell({ width: { size: colW, type: WidthType.DXA }, borders, children: [new Paragraph('')] });
            const c = s.cell;
            return new TableCell({
              width: { size: colW, type: WidthType.DXA },
              borders,
              verticalAlign: VerticalAlign.CENTER,
              ...(s.span > 1 ? { verticalMerge: VerticalMergeType.RESTART } : {}),
              ...(c.dark ? { shading: { type: ShadingType.CLEAR, color: 'auto', fill: '262626' } } : {}),
              children: paras(c.paras, size, col.id === 'col_apourvoir' ? 'À pourvoir : ' : undefined),
            });
          }),
        ],
      }),
  );

  const doc = new Document({
    creator: 'CRIPON EDT',
    title: exportTitle(plan, opts.date),
    styles: { default: { document: { run: { font: 'Calibri' } } } },
    sections: [
      {
        properties: {
          page: {
            size: { orientation: landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT, width: 11906, height: 16838 },
            margin: { top: margin, bottom: margin, left: margin, right: margin },
          },
        },
        children: [
          new Paragraph({ heading: HeadingLevel.HEADING_1, alignment: AlignmentType.CENTER, children: [new TextRun({ text: exportTitle(plan, opts.date), bold: true, size: 28, color: '000000' })] }),
          new Table({ width: { size: usable, type: WidthType.DXA }, columnWidths: [timeW, ...p.columns.map(() => colW)], rows: [header, ...body] }),
          ...p.notes.map((n) => new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: n, size: 20 })] })),
        ],
      },
    ],
  });
  return Packer.toBlob(doc);
}
