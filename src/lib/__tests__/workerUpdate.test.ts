import { describe, expect, it } from 'vitest';
import {
  PAGE_BUILD,
  WORKER_BUILD,
  WORKER_BUILD_REQUEST,
  reactToWorker,
} from '../workerUpdate';

describe('reactToWorker', () => {
  it('answers the worker asking which build this page is on', () => {
    expect(reactToWorker({ type: WORKER_BUILD_REQUEST }, 'new')).toBe('report');
  });

  it('loads again when told the worker in control is newer', () => {
    expect(reactToWorker({ type: WORKER_BUILD, build: 'new' }, 'old')).toBe(
      'reload',
    );
  });

  it('stays put when it already runs the build the worker ships with', () => {
    // This is the tab that was just opened on the new version.
    expect(
      reactToWorker({ type: WORKER_BUILD, build: 'new' }, 'new'),
    ).toBeNull();
  });

  it('does not answer a verdict, only the request', () => {
    // A verdict is sent in reply to a report; answering it would echo.
    expect(reactToWorker({ type: WORKER_BUILD, build: 'new' }, 'old')).not.toBe(
      'report',
    );
  });

  it('trusts a verdict only from a worker that knows its own build', () => {
    for (const data of [
      { type: WORKER_BUILD },
      { type: WORKER_BUILD, build: 7 },
      { type: WORKER_BUILD, build: null },
    ]) {
      expect(reactToWorker(data, 'old')).toBeNull();
    }
  });

  it('ignores everything that is not from the update handshake', () => {
    for (const data of [
      null,
      undefined,
      'text',
      42,
      [],
      {},
      { type: PAGE_BUILD },
      { type: 'npm:worker' },
    ]) {
      expect(reactToWorker(data, 'old')).toBeNull();
    }
  });
});
