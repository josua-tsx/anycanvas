import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import type { TailwindWorkerRequest, TailwindWorkerResponse } from './tailwind-worker.js';

export const DEFAULT_TAILWIND_WORKERS = 2;
export const MAX_PENDING_JOBS = 512;
export const DEFAULT_TAILWIND_COMPILE_TIMEOUT_MS = 10_000;

export type PoolCompileResult =
  | { eligible: true; css: string; hash: string }
  | { eligible: false; reason: 'compile_error' };

export interface TailwindCompileJob {
  styleInput: string;
  styleKey: string;
  candidates: string[];
}

export interface TailwindWorkerPoolOptions {
  workerCount?: number;
  maxPendingJobs?: number;
  compileTimeoutMs?: number;
  workerScriptUrl?: URL;
}

export interface TailwindWorkerPoolDeps extends TailwindWorkerPoolOptions {
  inProcessCompile: (job: TailwindCompileJob) => Promise<PoolCompileResult>;
  inProcessPrewarm: () => Promise<void>;
}

interface PendingJob {
  id: number;
  job: TailwindCompileJob;
  resolve: (result: PoolCompileResult) => void;
}

interface WorkerSlot {
  worker: Worker;
  hasBeenOnline: boolean;
  terminated: boolean;
  activeJob: {
    id: number;
    job: TailwindCompileJob;
    resolve: (result: PoolCompileResult) => void;
    timer: ReturnType<typeof setTimeout>;
  } | null;
  pendingPrewarmResolvers: Map<number, () => void>;
  knownStyleKeys: Set<string>;
}

const COMPILE_ERROR_RESULT: PoolCompileResult = { eligible: false, reason: 'compile_error' };
const MAX_TRACKED_STYLE_KEYS = 32;

function resolveDefaultWorkerScriptUrl(): URL | null {
  const jsUrl = new URL('./tailwind-worker.js', import.meta.url);
  try {
    if (existsSync(fileURLToPath(jsUrl))) {
      return jsUrl;
    }
  } catch {
    // ignore URL conversion errors
  }

  const tsUrl = new URL('./tailwind-worker.ts', import.meta.url);
  try {
    if (existsSync(fileURLToPath(tsUrl))) {
      return tsUrl;
    }
  } catch {
    // ignore URL conversion errors
  }

  return null;
}

function recordStyleKey(slot: WorkerSlot, styleKey: string): void {
  if (slot.knownStyleKeys.has(styleKey)) {
    slot.knownStyleKeys.delete(styleKey);
  }
  slot.knownStyleKeys.add(styleKey);
  while (slot.knownStyleKeys.size > MAX_TRACKED_STYLE_KEYS) {
    const oldest = slot.knownStyleKeys.values().next().value;
    if (oldest === undefined) {
      break;
    }
    slot.knownStyleKeys.delete(oldest);
  }
}

export class TailwindWorkerPool {
  private workerCount: number;
  private maxPendingJobs: number;
  private compileTimeoutMs: number;
  private customWorkerScriptUrl: URL | undefined;
  private readonly inProcessCompile: (job: TailwindCompileJob) => Promise<PoolCompileResult>;
  private readonly inProcessPrewarm: () => Promise<void>;

  private readonly workers: WorkerSlot[] = [];
  private readonly pendingQueue: PendingJob[] = [];
  private nextMessageId = 1;
  private workerUnavailable = false;
  private shuttingDown = false;

  constructor(deps: TailwindWorkerPoolDeps) {
    this.workerCount = deps.workerCount ?? DEFAULT_TAILWIND_WORKERS;
    this.maxPendingJobs = deps.maxPendingJobs ?? MAX_PENDING_JOBS;
    this.compileTimeoutMs = deps.compileTimeoutMs ?? DEFAULT_TAILWIND_COMPILE_TIMEOUT_MS;
    this.customWorkerScriptUrl = deps.workerScriptUrl;
    this.inProcessCompile = deps.inProcessCompile;
    this.inProcessPrewarm = deps.inProcessPrewarm;
  }

  getLiveWorkerCount(): number {
    return this.workers.filter((slot) => !slot.terminated).length;
  }

  configure(options: TailwindWorkerPoolOptions): void {
    const nextWorkerCount = options.workerCount ?? this.workerCount;
    const nextMaxPending = options.maxPendingJobs ?? this.maxPendingJobs;
    const nextTimeout = options.compileTimeoutMs ?? this.compileTimeoutMs;
    const nextScriptUrl =
      'workerScriptUrl' in options ? options.workerScriptUrl : this.customWorkerScriptUrl;

    const needsRestart =
      nextWorkerCount !== this.workerCount ||
      nextScriptUrl?.href !== this.customWorkerScriptUrl?.href;

    this.workerCount = nextWorkerCount;
    this.maxPendingJobs = nextMaxPending;
    this.compileTimeoutMs = nextTimeout;
    this.customWorkerScriptUrl = nextScriptUrl;
    this.workerUnavailable = false;

    if (needsRestart) {
      void this.shutdown();
    }
  }

  compile(job: TailwindCompileJob): Promise<PoolCompileResult> {
    if (this.workerCount <= 0 || this.workerUnavailable) {
      return this.runInProcessCompile(job);
    }

    return new Promise<PoolCompileResult>((resolve) => {
      const id = this.nextMessageId++;
      const idleSlot = this.pickIdleWorker(job.styleKey);
      if (idleSlot) {
        this.dispatchToWorker(idleSlot, { id, job, resolve });
        return;
      }

      if (this.workers.length < this.workerCount) {
        const spawned = this.spawnWorker();
        if (!spawned) {
          this.workerUnavailable = true;
          void this.runInProcessCompile(job).then(resolve);
          return;
        }
        this.dispatchToWorker(spawned, { id, job, resolve });
        return;
      }

      if (this.pendingQueue.length >= this.maxPendingJobs) {
        resolve(COMPILE_ERROR_RESULT);
        return;
      }

      this.pendingQueue.push({ id, job, resolve });
    });
  }

  prewarm(): Promise<void> {
    if (this.workerCount <= 0 || this.workerUnavailable) {
      return this.inProcessPrewarm().catch(() => undefined);
    }

    while (this.workers.length < this.workerCount) {
      const spawned = this.spawnWorker();
      if (!spawned) {
        this.workerUnavailable = true;
        return this.inProcessPrewarm().catch(() => undefined);
      }
    }

    const activeSlots = [...this.workers];
    if (activeSlots.length === 0) {
      return Promise.resolve();
    }

    const promises = activeSlots.map(
      (slot) =>
        new Promise<void>((resolve) => {
          if (slot.terminated) {
            resolve();
            return;
          }
          const id = this.nextMessageId++;
          slot.pendingPrewarmResolvers.set(id, resolve);
          try {
            const msg: TailwindWorkerRequest = { type: 'prewarm', id };
            slot.worker.postMessage(msg);
          } catch {
            slot.pendingPrewarmResolvers.delete(id);
            resolve();
          }
        }),
    );

    return Promise.all(promises)
      .then(() => undefined)
      .catch(() => undefined);
  }

  resetCaches(): void {
    for (const slot of this.workers) {
      if (slot.terminated) {
        continue;
      }
      slot.knownStyleKeys.clear();
      try {
        const msg: TailwindWorkerRequest = { type: 'reset', id: this.nextMessageId++ };
        slot.worker.postMessage(msg);
      } catch {
        // Ignore postMessage failures on exiting workers
      }
    }
  }

  async shutdown(): Promise<void> {
    if (this.shuttingDown) {
      return;
    }
    this.shuttingDown = true;
    try {
      const queued = this.pendingQueue.splice(0, this.pendingQueue.length);
      for (const item of queued) {
        item.resolve(COMPILE_ERROR_RESULT);
      }

      const activeSlots = this.workers.splice(0, this.workers.length);
      await Promise.allSettled(
        activeSlots.map((slot) => {
          slot.terminated = true;
          this.resolveSlotPrewarms(slot);
          if (slot.activeJob) {
            clearTimeout(slot.activeJob.timer);
            const active = slot.activeJob;
            slot.activeJob = null;
            active.resolve(COMPILE_ERROR_RESULT);
          }
          return slot.worker.terminate();
        }),
      );
    } finally {
      this.shuttingDown = false;
    }
  }

  private runInProcessCompile(job: TailwindCompileJob): Promise<PoolCompileResult> {
    return this.inProcessCompile(job).catch(() => COMPILE_ERROR_RESULT);
  }

  private pickIdleWorker(styleKey: string): WorkerSlot | null {
    let fallback: WorkerSlot | null = null;
    for (const slot of this.workers) {
      if (slot.terminated || slot.activeJob !== null) {
        continue;
      }
      if (slot.knownStyleKeys.has(styleKey)) {
        return slot;
      }
      if (!fallback) {
        fallback = slot;
      }
    }
    return fallback;
  }

  private spawnWorker(): WorkerSlot | null {
    const scriptUrl = this.customWorkerScriptUrl ?? resolveDefaultWorkerScriptUrl();
    if (!scriptUrl) {
      return null;
    }
    if (scriptUrl.protocol === 'file:') {
      try {
        if (!existsSync(fileURLToPath(scriptUrl))) {
          return null;
        }
      } catch {
        return null;
      }
    }

    let worker: Worker;
    try {
      worker = new Worker(scriptUrl);
      worker.unref();
    } catch {
      return null;
    }

    const slot: WorkerSlot = {
      worker,
      hasBeenOnline: false,
      terminated: false,
      activeJob: null,
      pendingPrewarmResolvers: new Map(),
      knownStyleKeys: new Set(),
    };

    worker.once('online', () => {
      slot.hasBeenOnline = true;
    });

    worker.on('message', (msg: TailwindWorkerResponse) => {
      if (slot.terminated) {
        return;
      }
      if (msg.type === 'prewarmed') {
        const resolve = slot.pendingPrewarmResolvers.get(msg.id);
        if (resolve) {
          slot.pendingPrewarmResolvers.delete(msg.id);
          resolve();
        }
        return;
      }
      if (msg.type === 'reset_done') {
        return;
      }
      if (msg.type === 'result' && slot.activeJob && slot.activeJob.id === msg.id) {
        const active = slot.activeJob;
        slot.activeJob = null;
        clearTimeout(active.timer);
        if (msg.ok) {
          recordStyleKey(slot, active.job.styleKey);
          active.resolve({ eligible: true, css: msg.css, hash: msg.hash });
        } else {
          active.resolve(COMPILE_ERROR_RESULT);
        }
        this.pumpQueue();
      }
    });

    worker.on('error', (err: NodeJS.ErrnoException) => {
      const code = typeof err?.code === 'string' ? err.code : '';
      const isLoadError =
        code === 'ERR_MODULE_NOT_FOUND' ||
        code === 'ENOENT' ||
        code === 'ERR_WORKER_PATH' ||
        code === 'ERR_UNKNOWN_FILE_EXTENSION';
      this.handleWorkerFailure(slot, !slot.hasBeenOnline || isLoadError);
    });

    worker.on('exit', () => {
      this.handleWorkerFailure(slot, !slot.hasBeenOnline);
    });

    this.workers.push(slot);
    return slot;
  }

  private handleWorkerFailure(slot: WorkerSlot, isStartupFailure: boolean): void {
    if (slot.terminated) {
      return;
    }
    slot.terminated = true;
    const idx = this.workers.indexOf(slot);
    if (idx !== -1) {
      this.workers.splice(idx, 1);
    }

    const active = slot.activeJob;
    slot.activeJob = null;
    if (active) {
      clearTimeout(active.timer);
    }

    if (isStartupFailure) {
      this.workerUnavailable = true;
      this.resolveSlotPrewarms(slot);
      if (active) {
        void this.runInProcessCompile(active.job).then(active.resolve);
      }
      const queued = this.pendingQueue.splice(0, this.pendingQueue.length);
      for (const item of queued) {
        void this.runInProcessCompile(item.job).then(item.resolve);
      }
      return;
    }

    this.resolveSlotPrewarms(slot);
    if (active) {
      active.resolve(COMPILE_ERROR_RESULT);
    }
    this.pumpQueue();
  }

  private resolveSlotPrewarms(slot: WorkerSlot): void {
    for (const resolve of slot.pendingPrewarmResolvers.values()) {
      resolve();
    }
    slot.pendingPrewarmResolvers.clear();
  }

  private dispatchToWorker(slot: WorkerSlot, item: PendingJob): void {
    const timer = setTimeout(() => {
      if (slot.terminated || slot.activeJob?.id !== item.id) {
        return;
      }
      slot.terminated = true;
      slot.activeJob = null;
      const idx = this.workers.indexOf(slot);
      if (idx !== -1) {
        this.workers.splice(idx, 1);
      }
      this.resolveSlotPrewarms(slot);
      item.resolve(COMPILE_ERROR_RESULT);
      void slot.worker.terminate().catch(() => undefined);
      this.pumpQueue();
    }, this.compileTimeoutMs);
    timer.unref?.();

    slot.activeJob = {
      id: item.id,
      job: item.job,
      resolve: item.resolve,
      timer,
    };

    try {
      const msg: TailwindWorkerRequest = {
        type: 'compile',
        id: item.id,
        styleInput: item.job.styleInput,
        styleKey: item.job.styleKey,
        candidates: item.job.candidates,
      };
      slot.worker.postMessage(msg);
    } catch {
      this.handleWorkerFailure(slot, !slot.hasBeenOnline);
    }
  }

  private pumpQueue(): void {
    while (this.pendingQueue.length > 0) {
      const next = this.pendingQueue[0]!;
      if (this.workerUnavailable || this.workerCount <= 0) {
        this.pendingQueue.shift();
        void this.runInProcessCompile(next.job).then(next.resolve);
        continue;
      }

      const idleSlot = this.pickIdleWorker(next.job.styleKey);
      if (idleSlot) {
        this.pendingQueue.shift();
        this.dispatchToWorker(idleSlot, next);
        continue;
      }

      if (this.workers.length < this.workerCount) {
        const spawned = this.spawnWorker();
        if (!spawned) {
          this.workerUnavailable = true;
          continue;
        }
        this.pendingQueue.shift();
        this.dispatchToWorker(spawned, next);
        continue;
      }

      break;
    }
  }
}
