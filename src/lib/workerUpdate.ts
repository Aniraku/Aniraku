// Messages between the app and its service worker around a deployment;
// public/sw-recovery.js is the other end. The worker is stamped with the
// build it ships with, and a page is told to load again only when it is
// running an older one.

export const WORKER_BUILD_REQUEST = 'aniraku:sw-build-request'; // worker → page
export const WORKER_BUILD = 'aniraku:sw-build'; // worker → page
export const PAGE_BUILD = 'aniraku:page-build'; // page → worker

/** `report`: say which build this page runs. `reload`: this page is behind. */
export type WorkerMessageReaction = 'report' | 'reload' | null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * What a page running `pageBuild` does with a message from its worker.
 *
 * A page answers the request and acts on the verdict, but never answers the
 * verdict: the worker sends a verdict in reply to a report, so answering it
 * would echo between the two for as long as the page stayed open.
 */
export function reactToWorker(
  data: unknown,
  pageBuild: string,
): WorkerMessageReaction {
  if (!isRecord(data)) return null;
  if (data.type === WORKER_BUILD_REQUEST) return 'report';
  if (data.type !== WORKER_BUILD) return null;
  // Only a worker that knows which build it ships with can say this.
  return typeof data.build === 'string' && data.build !== pageBuild
    ? 'reload'
    : null;
}
