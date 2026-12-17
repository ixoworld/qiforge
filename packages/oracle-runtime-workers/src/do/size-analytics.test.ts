import { describe, expect, it, vi } from 'vitest';
import {
  DO_SIZE_GROWTH_BYTES,
  DO_SIZE_INTERVAL_MS,
  DoSizeReporter,
  doSizePoint,
  type DoSizeStorage,
} from './size-analytics';
import type { OpsAnalyticsDataset } from '../channels/ops-analytics';

const OBJECT_ID =
  '7f3a9c2be4d1058f6a7b8c9d0e1f2a3b4c5d6e7f8091a2b3c4d5e6f708192a3b';
const MB = 1024 * 1024;
const HOUR = 60 * 60_000;

type Point = Parameters<OpsAnalyticsDataset['writeDataPoint']>[0];

function recordingDataset() {
  const points: Point[] = [];
  const dataset: OpsAnalyticsDataset = {
    writeDataPoint: (point) => {
      points.push(point);
    },
  };
  return { dataset, points };
}

/** `ctx.storage` with a size the test moves and a count of its reads. */
function sizedStorage(initial: number) {
  const state = { bytes: initial, reads: 0 };
  const storage: DoSizeStorage = {
    sql: {
      get databaseSize() {
        state.reads += 1;
        return state.bytes;
      },
    },
  };
  return { storage, state };
}

function clock(start = 1_765_000_000_000) {
  const time = { now: start };
  return { time, now: () => time.now };
}

describe('doSizePoint', () => {
  it('has the v1 layout exactly', () => {
    expect(doSizePoint('UserOracleDO', OBJECT_ID, 123_456)).toEqual({
      indexes: ['UserOracleDO'],
      blobs: ['size', 'UserOracleDO', OBJECT_ID, 'v1'],
      doubles: [123_456, 1],
    });
  });
});

describe('DoSizeReporter', () => {
  it('writes the first point of the instance with the database size', () => {
    const { dataset, points } = recordingDataset();
    const { storage } = sizedStorage(42 * MB);
    const reporter = new DoSizeReporter(
      dataset,
      'YoTrackingDO',
      { toString: () => OBJECT_ID },
      storage,
    );
    expect(reporter.report()).toBe(true);
    expect(points).toEqual([
      {
        indexes: ['YoTrackingDO'],
        blobs: ['size', 'YoTrackingDO', OBJECT_ID, 'v1'],
        doubles: [42 * MB, 1],
      },
    ]);
  });

  it('carries nothing but the class name and the object id', () => {
    const { dataset, points } = recordingDataset();
    const { storage } = sizedStorage(5 * MB);
    new DoSizeReporter(dataset, 'UserOracleDO', OBJECT_ID, storage).report();
    expect(points).toHaveLength(1);
    const strings = [
      ...(points[0]?.indexes ?? []),
      ...(points[0]?.blobs ?? []),
    ];
    expect(strings).toEqual([
      'UserOracleDO',
      'size',
      'UserOracleDO',
      OBJECT_ID,
      'v1',
    ]);
  });

  it('turns itself off for an object id or class name that is not one (never a DID)', () => {
    const { dataset, points } = recordingDataset();
    const { storage, state } = sizedStorage(5 * MB);
    for (const [className, id] of [
      ['UserOracleDO', 'did:ixo:ixo1abc'],
      ['UserOracleDO', OBJECT_ID.toUpperCase()],
      ['UserOracleDO', OBJECT_ID.slice(1)],
      ['did:ixo:ixo1abc', OBJECT_ID],
      ['', OBJECT_ID],
    ] as const) {
      expect(new DoSizeReporter(dataset, className, id, storage).report()).toBe(
        false,
      );
    }
    expect(points).toEqual([]);
    expect(state.reads).toBe(0);
  });

  it('writes at most one point an hour while the size holds', () => {
    const { dataset, points } = recordingDataset();
    const { storage } = sizedStorage(10 * MB);
    const { time, now } = clock();
    const reporter = new DoSizeReporter(
      dataset,
      'UserOracleDO',
      OBJECT_ID,
      storage,
      now,
    );
    expect(reporter.report()).toBe(true);
    time.now += DO_SIZE_INTERVAL_MS - 1;
    expect(reporter.report()).toBe(false);
    time.now += 1;
    expect(reporter.report()).toBe(true);
    // The hour counts from the last point, not from the first.
    time.now += HOUR - 1;
    expect(reporter.report()).toBe(false);
    expect(points).toHaveLength(2);
  });

  it('writes again within the hour once the size grew by 100 MB', () => {
    const { dataset, points } = recordingDataset();
    const { storage, state } = sizedStorage(500 * MB);
    const { time, now } = clock();
    const reporter = new DoSizeReporter(
      dataset,
      'UserOracleDO',
      OBJECT_ID,
      storage,
      now,
    );
    expect(reporter.report()).toBe(true);
    time.now += 60_000;
    state.bytes = 500 * MB + DO_SIZE_GROWTH_BYTES - 1;
    expect(reporter.report()).toBe(false);
    state.bytes = 500 * MB + DO_SIZE_GROWTH_BYTES;
    expect(reporter.report()).toBe(true);
    // Growth counts from the last point too.
    state.bytes += DO_SIZE_GROWTH_BYTES - 1;
    expect(reporter.report()).toBe(false);
    // A smaller database (an evicted working copy) waits for the hour.
    state.bytes = 1 * MB;
    expect(reporter.report()).toBe(false);
    expect(points.map((point) => point.doubles?.[0])).toEqual([
      500 * MB,
      500 * MB + DO_SIZE_GROWTH_BYTES,
    ]);
    expect(DO_SIZE_GROWTH_BYTES).toBe(100 * MB);
    expect(DO_SIZE_INTERVAL_MS).toBe(HOUR);
  });

  it('reads and writes nothing, and logs nothing, without the binding', () => {
    const log = vi.spyOn(console, 'log');
    const warn = vi.spyOn(console, 'warn');
    const error = vi.spyOn(console, 'error');
    try {
      const { storage, state } = sizedStorage(5 * MB);
      const reporter = new DoSizeReporter(
        undefined,
        'UserOracleDO',
        OBJECT_ID,
        storage,
      );
      for (let i = 0; i < 3; i++) expect(reporter.report()).toBe(false);
      expect(state.reads).toBe(0);
      expect(log).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('never throws: a throwing dataset, storage without SQL, a broken id', () => {
    const throwing: OpsAnalyticsDataset = {
      writeDataPoint: vi.fn(() => {
        throw new Error('dataset down');
      }),
    };
    const { storage } = sizedStorage(5 * MB);
    const { time, now } = clock();
    const reporter = new DoSizeReporter(
      throwing,
      'UserOracleDO',
      OBJECT_ID,
      storage,
      now,
    );
    expect(() => reporter.report()).not.toThrow();
    expect(reporter.report()).toBe(false);
    // A failed write is not retried on every call, only when the next is due.
    expect(throwing.writeDataPoint).toHaveBeenCalledTimes(1);
    time.now += HOUR;
    expect(reporter.report()).toBe(false);
    expect(throwing.writeDataPoint).toHaveBeenCalledTimes(2);

    const { dataset, points } = recordingDataset();
    // A KV-backed class: reading `sql` throws.
    const kvBacked = {
      get sql(): DoSizeStorage['sql'] {
        throw new Error('SQL is not enabled for this Durable Object class');
      },
    };
    expect(
      new DoSizeReporter(dataset, 'KvDO', OBJECT_ID, kvBacked).report(),
    ).toBe(false);
    expect(
      new DoSizeReporter(dataset, 'NoStorageDO', OBJECT_ID, undefined).report(),
    ).toBe(false);
    const brokenId = {
      toString(): string {
        throw new Error('no id');
      },
    };
    expect(() =>
      new DoSizeReporter(dataset, 'UserOracleDO', brokenId, storage).report(),
    ).not.toThrow();
    for (const bytes of [Number.NaN, -1, Number.POSITIVE_INFINITY]) {
      const odd = { sql: { databaseSize: bytes } };
      expect(
        new DoSizeReporter(dataset, 'UserOracleDO', OBJECT_ID, odd).report(),
      ).toBe(false);
    }
    expect(points).toEqual([]);
  });
});
