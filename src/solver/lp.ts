/** Petit constructeur de modèle MILP sérialisé au format LP (CPLEX) pour HiGHS. */
export interface Term {
  v: string;
  c: number;
}

export interface VarDef {
  name: string;
  type: 'bin' | 'cont';
  lb: number;
  ub: number;
}

export interface ConDef {
  name: string;
  terms: Term[];
  sense: '<=' | '>=' | '=';
  rhs: number;
}

export class LpModel {
  vars = new Map<string, VarDef>();
  cons: ConDef[] = [];
  private n = 0;

  addVar(name: string, type: 'bin' | 'cont', lb = 0, ub = 1): string {
    if (!this.vars.has(name)) this.vars.set(name, { name, type, lb, ub });
    return name;
  }

  fix(name: string, value: number): void {
    const v = this.vars.get(name);
    if (v) {
      v.lb = value;
      v.ub = value;
    }
  }

  add(terms: Term[], sense: ConDef['sense'], rhs: number, prefix = 'c'): void {
    const merged = mergeTerms(terms);
    if (merged.length === 0) return;
    this.cons.push({ name: `${prefix}${++this.n}`, terms: merged, sense, rhs });
  }

  clone(): LpModel {
    const m = new LpModel();
    for (const [k, v] of this.vars) m.vars.set(k, { ...v });
    m.cons = this.cons.map((c) => ({ ...c, terms: c.terms }));
    m.n = this.n;
    return m;
  }

  toLP(objective: Term[], sense: 'Minimize' | 'Maximize' = 'Minimize'): string {
    const lines: string[] = [sense];
    const obj = mergeTerms(objective);
    const firstVar = this.vars.keys().next().value as string | undefined;
    lines.push(' obj: ' + (obj.length ? expr(obj) : `0 ${firstVar ?? 'dummy'}`));
    lines.push('Subject To');
    for (const c of this.cons) lines.push(` ${c.name}: ${expr(c.terms)} ${c.sense} ${num(c.rhs)}`);
    lines.push('Bounds');
    const bins: string[] = [];
    for (const v of this.vars.values()) {
      if (v.lb === v.ub) lines.push(` ${v.name} = ${num(v.lb)}`);
      else lines.push(` ${num(v.lb)} <= ${v.name} <= ${num(v.ub)}`);
      if (v.type === 'bin') bins.push(v.name);
    }
    if (bins.length) {
      lines.push('Binary');
      for (let i = 0; i < bins.length; i += 20) lines.push(' ' + bins.slice(i, i + 20).join(' '));
    }
    lines.push('End');
    return lines.join('\n');
  }
}

export function mergeTerms(terms: Term[]): Term[] {
  const m = new Map<string, number>();
  for (const t of terms) m.set(t.v, (m.get(t.v) ?? 0) + t.c);
  return [...m.entries()].filter(([, c]) => c !== 0).map(([v, c]) => ({ v, c }));
}

function num(x: number): string {
  if (Number.isInteger(x)) return String(x);
  return x.toFixed(6);
}

function expr(terms: Term[]): string {
  const parts: string[] = [];
  terms.forEach((t, i) => {
    const sign = t.c < 0 ? '-' : i === 0 ? '' : '+';
    const abs = Math.abs(t.c);
    parts.push(`${sign}${sign && i > 0 ? ' ' : ''}${abs === 1 ? '' : num(abs) + ' '}${t.v}`);
    if ((i + 1) % 12 === 0) parts.push('\n  ');
  });
  return parts.join(' ').replace(/ \n {2} /g, '\n   ');
}

export function evalTerms(terms: Term[], values: Record<string, number>): number {
  let s = 0;
  for (const t of terms) s += t.c * (values[t.v] ?? 0);
  return s;
}
