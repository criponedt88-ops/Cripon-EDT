// Génère un planning Word FICTIF (aucun nom réel) reproduisant les particularités
// des modèles : fusions verticales, surlignages, cases sombres, colonne CPE sans en-tête,
// note « Principale adjointe ».
import { AlignmentType, Document, HighlightColor, Packer, Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, VerticalMergeType, WidthType } from 'docx';

const DARK = { type: ShadingType.CLEAR, color: 'auto', fill: '262626' };

function p(...runs) {
  return new Paragraph({ alignment: AlignmentType.CENTER, children: runs.map((r) => (typeof r === 'string' ? new TextRun(r) : new TextRun(r))) });
}
function cell(content, opts = {}) {
  const paras = content === null ? [new Paragraph('')] : Array.isArray(content) ? content : [p(content)];
  return new TableCell({ children: paras, width: { size: 2000, type: WidthType.DXA }, ...opts });
}
const dark = () => cell(null, { shading: DARK });
const hl = (text, highlight) => ({ text, highlight });

export async function buildFictifDocx() {
  const rows = [
    ['Horaires', 'ALEX', 'SAM', ''],
  ].map((r) => new TableRow({ children: r.map((t) => cell(t)) }));
  const add = (label, cells) => rows.push(new TableRow({ children: [cell(label), ...cells] }));
  add('7h30-8h00', [cell([p(hl('Permanence', HighlightColor.CYAN))]), dark(), cell([p('CPE : ', hl('Bus', HighlightColor.LIGHT_GRAY))])]);
  add('8h00-9h30', [cell([p(hl('Bureau', HighlightColor.GREEN))], { verticalMerge: VerticalMergeType.RESTART }), dark(), cell(null)]);
  add('9h30-10h10', [cell(null, { verticalMerge: VerticalMergeType.CONTINUE }), cell([p('9h45 : prise des infos')]), cell(null)]);
  add('10h10-12h00', [cell('Aide bureau'), cell([p(hl('Permanence', HighlightColor.CYAN))]), cell([p('Principale adjointe : accueil')])]);
  add('12h00-12h45', [cell([p(hl('REPAS', HighlightColor.YELLOW))]), cell([p(hl('Surveillance réfectoire', HighlightColor.LIGHT_GRAY))]), cell(null)]);
  add('12h45-13h30', [cell([p(hl('Surveillance réfectoire', HighlightColor.LIGHT_GRAY))]), cell([p(hl('REPAS', HighlightColor.YELLOW))]), cell([p('Passage DP')])]);
  add('13h30-17h00', [cell([p(hl('Permanence', HighlightColor.CYAN))]), cell([p(hl('Bureau', HighlightColor.GREEN))]), cell(null)]);
  add('17h00-17h30', [cell([p(hl('Portail', HighlightColor.MAGENTA), ' 17h15')]), dark(), cell(null)]);
  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'JEUDI', bold: true })] }),
          new Table({ rows, width: { size: 8000, type: WidthType.DXA } }),
          new Paragraph('Modèle fictif de test'),
        ],
      },
    ],
  });
  return Packer.toBuffer(doc);
}
