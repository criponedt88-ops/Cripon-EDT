import loadHighs from 'highs';
import { demoPeople, demoTemplate } from '../../src/demo/demoData';
import { generate, type GenerateInput } from '../../src/solver/generate';
import type { HighsLike } from '../../src/solver/solve';
import { DEFAULT_RULES, type DayEvent, type Plan, type RuleSettings } from '../../src/domain/types';
import type { Weekday } from '../../src/domain/time';
import { paraText } from '../../src/domain/roles';
import { missionParas } from '../../src/solver/context';

let highs: HighsLike | null = null;
export async function getHighs(): Promise<HighsLike> {
  if (!highs) highs = (await loadHighs()) as unknown as HighsLike;
  return highs;
}

let n = 0;
export function ev<T extends Omit<DayEvent, 'id'>>(e: T): DayEvent {
  return { id: `t${++n}`, ...e } as DayEvent;
}

export async function run(wd: Weekday, events: DayEvent[], opts: { base?: Plan; settings?: Partial<RuleSettings>; date?: string } = {}) {
  const t = demoTemplate(wd);
  const input: GenerateInput = {
    base: opts.base ?? t.plan,
    reference: t.plan,
    people: demoPeople(),
    date: opts.date ?? '2026-12-07',
    events,
    settings: { ...DEFAULT_RULES, solverTimeoutProfile: 20, solverTimeoutTotal: 60, ...opts.settings },
  };
  return generate(input, await getHighs());
}

export function cellsOf(plan: Plan, personId: string) {
  const col = plan.columns.find((c) => c.personId === personId);
  return col ? plan.cells.filter((c) => c.col === col.id).sort((a, b) => a.start - b.start) : [];
}

export function textOf(c: { paras: Plan['cells'][number]['paras'] }): string {
  return paraText(missionParas(c as Plan['cells'][number]));
}
