import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PAGE_BUILD,
  WORKER_BUILD,
  WORKER_BUILD_REQUEST,
  reactToWorker,
} from '../workerUpdate';

// The worker half of the update handshake in public/sw-recovery.js, run
// against stand-ins for the service-worker globals. Its pages react with the
// app's own reactToWorker, so a page and the worker are checked together.
// The message names come from lib/workerUpdate: a rename on either side that
// the other misses fails here.

interface Message {
  type: string;
  build?: string;
}

/** A tab as the worker sees it, with the build of the page it is running. */
interface Tab {
  id: string;
  url: string;
  /** Build of the page it is running; null where no app script is running. */
  build: string | null;
  received: Message[];
  /** Times the page loaded itself again. */
  reloads: number;
  /** Times the worker navigated the tab. */
  navigations: number;
}

function loadWorker(build: string | undefined) {
  const listeners = new Map<string, ((event: unknown) => void)[]>();
  const clients: object[] = [];

  const self = {
    __ANIRAKU_BUILD: build,
    addEventListener(type: string, listener: (event: unknown) => void) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    clients: {
      claim: async () => undefined,
      matchAll: async () => clients,
    },
  };

  const run = new Function(
    'self',
    readFileSync(resolve(process.cwd(), 'public/sw-recovery.js'), 'utf8'),
  ) as (workerGlobal: typeof self) => void;
  run(self);

  const emit = (type: string, event: unknown) => {
    for (const listener of listeners.get(type) ?? []) listener(event);
  };

  const open = (url: string, build: string | null): Tab => {
    const tab: Tab = {
      id: `tab-${clients.length + 1}`,
      url,
      build,
      received: [],
      reloads: 0,
      navigations: 0,
    };
    const client = {
      id: tab.id,
      url,
      postMessage: (message: Message) => {
        tab.received.push(message);
        // What the app's own listener does with it.
        const reaction =
          tab.build === null ? null : reactToWorker(message, tab.build);
        if (reaction === 'report') {
          emit('message', {
            data: { type: PAGE_BUILD, build: tab.build },
            source: client,
          });
        } else if (reaction === 'reload') {
          tab.reloads += 1;
        }
      },
      navigate: vi.fn(async () => {
        tab.navigations += 1;
      }),
    };
    clients.push(client);
    return tab;
  };

  /** Activates the worker and lets its pages answer. */
  const activate = async () => {
    let finished: Promise<unknown> | undefined;
    emit('activate', {
      waitUntil: (work: Promise<unknown>) => (finished = work),
    });
    await vi.advanceTimersByTimeAsync(6000);
    await finished;
  };

  /** A page reporting its build without being asked. */
  const report = (tab: Tab, build: string) =>
    emit('message', {
      data: { type: PAGE_BUILD, build },
      source: clients[Number(tab.id.slice(4)) - 1],
    });

  return { open, activate, emit, report };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('worker activation', () => {
  it('leaves a tab alone when it already runs the new build', async () => {
    const worker = loadWorker('new');
    const tab = worker.open('https://aniraku.tech/', 'new');
    await worker.activate();
    expect(tab.received).toEqual([{ type: WORKER_BUILD_REQUEST }]);
    expect(tab.reloads).toBe(0);
    expect(tab.navigations).toBe(0);
  });

  it('has a tab on the previous build load again, exactly once', async () => {
    const worker = loadWorker('new');
    const tab = worker.open('https://aniraku.tech/watch/21', 'old');
    await worker.activate();
    // One request, one verdict, and nothing after it: the page does not
    // answer the verdict, so the two cannot echo.
    expect(tab.received).toEqual([
      { type: WORKER_BUILD_REQUEST },
      { type: WORKER_BUILD, build: 'new' },
    ]);
    expect(tab.reloads).toBe(1);
    // The page reloads itself; the worker leaves a running page alone.
    expect(tab.navigations).toBe(0);
  });

  it('navigates a tab whose page never answers', async () => {
    const worker = loadWorker('new');
    const blank = worker.open('https://aniraku.tech/', null);
    const running = worker.open('https://aniraku.tech/', 'new');
    await worker.activate();
    expect(blank.navigations).toBe(1);
    expect(running.navigations).toBe(0);
  });

  it('gives a page a moment to answer before navigating its tab', async () => {
    const worker = loadWorker('new');
    const blank = worker.open('https://aniraku.tech/', null);
    let finished: Promise<unknown> | undefined;
    worker.emit('activate', {
      waitUntil: (work: Promise<unknown>) => (finished = work),
    });
    await vi.advanceTimersByTimeAsync(4999);
    expect(blank.navigations).toBe(0);
    await vi.advanceTimersByTimeAsync(2);
    await finished;
    expect(blank.navigations).toBe(1);
  });

  it('checks every open tab, including ones it did not control before', async () => {
    const worker = loadWorker('new');
    const a = worker.open('https://aniraku.tech/', null);
    const b = worker.open('https://aniraku.tech/movies', null);
    await worker.activate();
    expect(a.navigations).toBe(1);
    expect(b.navigations).toBe(1);
  });
});

describe('pages reporting on their own', () => {
  it('answers a page that is behind, and only that one', () => {
    const worker = loadWorker('new');
    const behind = worker.open('https://aniraku.tech/', 'old');
    const current = worker.open('https://aniraku.tech/', 'new');
    worker.report(behind, 'old');
    worker.report(current, 'new');
    expect(behind.received).toEqual([{ type: WORKER_BUILD, build: 'new' }]);
    expect(behind.reloads).toBe(1);
    expect(current.received).toEqual([]);
    expect(current.reloads).toBe(0);
  });

  it('does not navigate a page that reports after the activation', async () => {
    const worker = loadWorker('new');
    await worker.activate();
    const returned = worker.open('https://aniraku.tech/', 'old');
    worker.report(returned, 'old');
    expect(returned.reloads).toBe(1);
    expect(returned.navigations).toBe(0);
  });

  it('never declares a page behind without a build of its own', () => {
    const worker = loadWorker(undefined);
    const tab = worker.open('https://aniraku.tech/', 'old');
    worker.report(tab, 'old');
    expect(tab.received).toEqual([]);
    expect(tab.reloads).toBe(0);
  });

  it('ignores other traffic', () => {
    const worker = loadWorker('new');
    const tab = worker.open('https://aniraku.tech/', 'old');
    worker.emit('message', {
      data: { type: 'some-other-library', build: 'old' },
      source: { id: tab.id, postMessage: () => undefined },
    });
    worker.emit('message', {
      data: { type: PAGE_BUILD, build: 'old' },
      // Not a page: no client id to answer to.
      source: { postMessage: () => undefined },
    });
    worker.emit('message', { data: null, source: tab });
    expect(tab.received).toEqual([]);
  });
});
