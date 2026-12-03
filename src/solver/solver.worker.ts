/// <reference lib="webworker" />
/**
 * Web Worker du solveur : reçoit un objet JSON, renvoie les propositions.
 * N'accède ni au DOM ni à Firebase. HiGHS (WebAssembly mono-thread) est servi
 * comme asset local par Vite.
 */
import loadHighs from 'highs';
import wasmUrl from 'highs/runtime?url';
import { generate, type GenerateInput } from './generate';
import type { HighsLike } from './solve';

export type WorkerRequest = { type: 'generate'; requestId: string; input: GenerateInput } | { type: 'ping'; requestId: string };

export type WorkerResponse =
  | { type: 'progress'; requestId: string; stage: string; level?: number; levels?: number }
  | { type: 'result'; requestId: string; result: ReturnType<typeof generate> }
  | { type: 'error'; requestId: string; message: string }
  | { type: 'pong'; requestId: string; ready: boolean; message?: string };

let highsPromise: Promise<HighsLike> | null = null;
function getHighs(): Promise<HighsLike> {
  if (!highsPromise) {
    highsPromise = loadHighs({ locateFile: () => new URL(wasmUrl, self.location.href).href }) as unknown as Promise<HighsLike>;
    highsPromise.catch(() => {
      highsPromise = null;
    });
  }
  return highsPromise;
}

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  if (msg.type === 'ping') {
    try {
      const h = await getHighs();
      const r = h.solve('Minimize\n obj: x\nSubject To\n c1: x >= 1\nBounds\n 0 <= x <= 2\nEnd', { output_flag: false });
      ctx.postMessage({ type: 'pong', requestId: msg.requestId, ready: r.Status === 'Optimal' } satisfies WorkerResponse);
    } catch (err) {
      ctx.postMessage({ type: 'pong', requestId: msg.requestId, ready: false, message: (err as Error).message } satisfies WorkerResponse);
    }
    return;
  }
  try {
    const highs = await getHighs();
    const result = generate(msg.input, highs, {
      onProgress: (p) => ctx.postMessage({ type: 'progress', requestId: msg.requestId, stage: p.stage, level: p.level, levels: p.levels } satisfies WorkerResponse),
    });
    ctx.postMessage({ type: 'result', requestId: msg.requestId, result } satisfies WorkerResponse);
  } catch (err) {
    ctx.postMessage({ type: 'error', requestId: msg.requestId, message: (err as Error).message ?? String(err) } satisfies WorkerResponse);
  }
};
