/** Pilote du Web Worker : délai paramétrable, annulation (terminate puis recréation). */
import type { GenerateInput, GenerateResult } from './generate';
import type { WorkerRequest, WorkerResponse } from './solver.worker';

export interface SolveHandle {
  promise: Promise<GenerateResult>;
  cancel: () => void;
}

let worker: Worker | null = null;

function createWorker(): Worker {
  return new Worker(new URL('./solver.worker.ts', import.meta.url), { type: 'module' });
}

function getWorker(): Worker {
  if (!worker) worker = createWorker();
  return worker;
}

export function resetWorker(): void {
  worker?.terminate();
  worker = null;
}

let seq = 0;

export function runSolver(input: GenerateInput, onProgress?: (stage: string, level?: number, levels?: number) => void): SolveHandle {
  const requestId = `req${++seq}`;
  const w = getWorker();
  let settled = false;
  let cancelFn: () => void = () => {};
  const promise = new Promise<GenerateResult>((resolve, reject) => {
    // garde-fou : délai total + marge, puis arrêt du worker
    const hardLimit = (input.settings.solverTimeoutTotal + 15) * 1000;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resetWorker();
      reject(new Error(`Délai dépassé (${input.settings.solverTimeoutTotal} s) : calcul interrompu.`));
    }, hardLimit);
    const onMsg = (e: MessageEvent<WorkerResponse>) => {
      const m = e.data;
      if (m.requestId !== requestId) return;
      if (m.type === 'progress') onProgress?.(m.stage, m.level, m.levels);
      else if (m.type === 'result') {
        cleanup();
        resolve(m.result);
      } else if (m.type === 'error') {
        cleanup();
        reject(new Error(m.message));
      }
    };
    const onErr = (e: ErrorEvent) => {
      cleanup();
      resetWorker();
      reject(new Error(`Erreur du worker : ${e.message || 'chargement impossible'}`));
    };
    const cleanup = () => {
      settled = true;
      clearTimeout(timer);
      w.removeEventListener('message', onMsg);
      w.removeEventListener('error', onErr);
    };
    w.addEventListener('message', onMsg);
    w.addEventListener('error', onErr);
    cancelFn = () => {
      if (settled) return;
      cleanup();
      resetWorker();
      reject(new DOMException('Calcul annulé', 'AbortError'));
    };
    w.postMessage({ type: 'generate', requestId, input: JSON.parse(JSON.stringify(input)) } satisfies WorkerRequest);
  });
  return { promise, cancel: () => cancelFn() };
}

/** Vérifie que le worker et le WebAssembly se chargent. */
export function pingSolver(timeoutMs = 20000): Promise<{ ready: boolean; message?: string }> {
  const requestId = `ping${++seq}`;
  const w = getWorker();
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ ready: false, message: 'Délai de chargement du solveur dépassé.' }), timeoutMs);
    const onMsg = (e: MessageEvent<WorkerResponse>) => {
      if (e.data.requestId !== requestId || e.data.type !== 'pong') return;
      clearTimeout(timer);
      w.removeEventListener('message', onMsg);
      resolve({ ready: e.data.ready, message: e.data.message });
    };
    w.addEventListener('message', onMsg);
    w.addEventListener('error', (e) => {
      clearTimeout(timer);
      resolve({ ready: false, message: e.message || 'Worker non chargé' });
    }, { once: true });
    w.postMessage({ type: 'ping', requestId } satisfies WorkerRequest);
  });
}
