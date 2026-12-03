import JSZip from 'jszip';
import type { Highlight, Para, Run } from '../domain/types';

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

export interface RawCell {
  gridSpan: number;
  vMerge: 'restart' | 'continue' | null;
  /** Trame de cellule (w:tcPr/w:shd@fill) */
  fill: string | null;
  paras: Para[];
}

export interface RawRow {
  cells: RawCell[];
}

export interface RawDocument {
  /** Paragraphes avant le premier tableau */
  before: string[];
  /** Paragraphes après le premier tableau */
  after: string[];
  gridCols: number[];
  rows: RawRow[];
}

function children(el: Element, local: string): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < el.childNodes.length; i++) {
    const n = el.childNodes[i] as Element;
    if (n.nodeType === 1 && n.localName === local && n.namespaceURI === W_NS) out.push(n);
  }
  return out;
}

function child(el: Element | null | undefined, local: string): Element | null {
  if (!el) return null;
  return children(el, local)[0] ?? null;
}

function attr(el: Element | null, name: string): string | null {
  if (!el) return null;
  return el.getAttributeNS(W_NS, name) ?? el.getAttribute(`w:${name}`);
}

function descendants(el: Element, local: string): Element[] {
  const list = el.getElementsByTagNameNS(W_NS, local);
  const out: Element[] = [];
  for (let i = 0; i < list.length; i++) out.push(list[i]);
  return out;
}

function readRun(r: Element): Run | null {
  let text = '';
  for (let i = 0; i < r.childNodes.length; i++) {
    const n = r.childNodes[i] as Element;
    if (n.nodeType !== 1) continue;
    if (n.localName === 't') text += n.textContent ?? '';
    else if (n.localName === 'tab') text += '\t';
    else if (n.localName === 'br') text += '\n';
  }
  if (!text) return null;
  const rPr = child(r, 'rPr');
  const hl = attr(child(rPr, 'highlight'), 'val');
  const shd = child(rPr, 'shd');
  const shade = attr(shd, 'fill');
  const b = child(rPr, 'b');
  const it = child(rPr, 'i');
  const run: Run = { text };
  if (hl && hl !== 'none') run.highlight = hl as Highlight;
  if (shade && shade !== 'auto' && shade.toUpperCase() !== 'FFFFFF') run.shade = shade.toUpperCase();
  if (b && attr(b, 'val') !== '0' && attr(b, 'val') !== 'false') run.bold = true;
  if (it && attr(it, 'val') !== '0' && attr(it, 'val') !== 'false') run.italic = true;
  return run;
}

function sameFormat(a: Run, b: Run): boolean {
  return (a.highlight ?? null) === (b.highlight ?? null) && (a.shade ?? null) === (b.shade ?? null) && !!a.bold === !!b.bold && !!a.italic === !!b.italic;
}

function readPara(p: Element): Para {
  const runs: Run[] = [];
  // runs directs et runs dans w:hyperlink / w:ins / w:smartTag
  for (const r of descendants(p, 'r')) {
    // ignore les runs supprimés (w:del)
    if ((r.parentNode as Element | null)?.localName === 'del') continue;
    const run = readRun(r);
    if (!run) continue;
    const prev = runs[runs.length - 1];
    if (prev && sameFormat(prev, run)) prev.text += run.text;
    else runs.push(run);
  }
  return { runs };
}

function paraPlain(p: Element): string {
  return readPara(p).runs.map((r) => r.text).join('');
}

export async function readDocx(data: ArrayBuffer | Uint8Array): Promise<RawDocument> {
  const zip = await JSZip.loadAsync(data);
  const file = zip.file('word/document.xml');
  if (!file) throw new Error('Fichier Word invalide : word/document.xml introuvable.');
  const xml = await file.async('string');
  return parseDocumentXml(xml);
}

export function parseDocumentXml(xml: string): RawDocument {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const parseErr = doc.getElementsByTagName('parsererror')[0];
  if (parseErr) throw new Error('XML Word illisible.');
  const body = doc.getElementsByTagNameNS(W_NS, 'body')[0];
  if (!body) throw new Error('Corps du document introuvable.');
  const before: string[] = [];
  const after: string[] = [];
  let tbl: Element | null = null;
  for (let i = 0; i < body.childNodes.length; i++) {
    const n = body.childNodes[i] as Element;
    if (n.nodeType !== 1) continue;
    if (n.localName === 'tbl' && !tbl) {
      tbl = n;
      continue;
    }
    if (n.localName === 'p') {
      const t = paraPlain(n).trim();
      if (t) (tbl ? after : before).push(t);
    }
  }
  if (!tbl) throw new Error('Aucun tableau trouvé dans le document.');
  const gridCols = children(child(tbl, 'tblGrid') ?? tbl, 'gridCol').map((g) => Number(attr(g, 'w') ?? 0));
  const rows: RawRow[] = children(tbl, 'tr').map((tr) => ({
    cells: children(tr, 'tc').map((tc) => {
      const pr = child(tc, 'tcPr');
      const gs = Number(attr(child(pr, 'gridSpan'), 'val') ?? 1) || 1;
      const vmEl = child(pr, 'vMerge');
      const vmVal = attr(vmEl, 'val');
      const vMerge: RawCell['vMerge'] = vmEl ? (vmVal === 'restart' ? 'restart' : 'continue') : null;
      const fillRaw = attr(child(pr, 'shd'), 'fill');
      const fill = fillRaw && fillRaw !== 'auto' ? fillRaw.toUpperCase() : null;
      const paras = children(tc, 'p').map(readPara);
      return { gridSpan: gs, vMerge, fill, paras };
    }),
  }));
  return { before, after, gridCols, rows };
}
