/**
 * Durable Object size points (layout `v1`): each live object writes its own
 * SQLite size (`ctx.storage.sql.databaseSize`, the whole database the 10 GB
 * per-object cap is measured on) to Workers Analytics Engine, so a monitor
 * can alert on the largest single object instead of the namespace total.
 * Cloudflare keeps no per-object size anywhere central. Layout, naming and
 * queries: docs/operations.md#durable-object-size-points.
 *
 * Use it from any SQLite-backed Durable Object class, one reporter per live
 * instance:
 *
 *   private readonly sizeReporter = new DoSizeReporter(
 *     this.env.DO_SIZE_ANALYTICS, 'YoTrackingDO', this.ctx.id, this.ctx.storage);
 *   …
 *   this.sizeReporter.report(); // when ready, and after work that can grow storage
 *
 * Throttled in memory: at most one point an hour, unless the size grew by
 * `DO_SIZE_GROWTH_BYTES` or more since the last one. It reads
 * `databaseSize` and nothing else: no `get`, `put` or SQL of its own, no
 * alarms, and it never wakes an object: it only runs where the object
 * already is.
 *
 * Optional: without the binding nothing is read, written or logged. Never in
 * the way: nothing here throws, and `writeDataPoint` is not awaited.
 *
 * PRIVACY: the class name and the object id (a 64-hex hash Cloudflare made)
 * only; never a DID, user id, name or any personal value. A class name or
 * object id that does not look like one turns the reporter off.
 */
import type { OpsAnalyticsDataset } from '../channels/ops-analytics';

/** `blob1` of every size point. */
export const DO_SIZE_KIND = 'size';
/** `blob4`: the layout version. */
export const DO_SIZE_LAYOUT = 'v1';
/** At most one point per live instance this often… */
export const DO_SIZE_INTERVAL_MS = 60 * 60_000;
/** …unless the database grew by this much (100 MB) since the last point. */
export const DO_SIZE_GROWTH_BYTES = 100 * 1024 * 1024;

/** The part of `ctx.storage` the reporter reads. */
export interface DoSizeStorage {
  readonly sql: { readonly databaseSize: number };
}

/** A class name as written in `wrangler.jsonc` (`class_name`). */
const CLASS_NAME = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/;
/** `DurableObjectId.toString()`: 64 lowercase hex characters. */
const OBJECT_ID = /^[0-9a-f]{64}$/;

/** The data point of one size reading (layout in docs/operations.md). */
export function doSizePoint(
  className: string,
  objectId: string,
  databaseBytes: number,
) {
  return {
    indexes: [className], // index1: constant per class, never the object id
    blobs: [
      DO_SIZE_KIND, // blob1
      className, // blob2
      objectId, // blob3: ctx.id.toString()
      DO_SIZE_LAYOUT, // blob4
    ],
    doubles: [
      databaseBytes, // double1: ctx.storage.sql.databaseSize in bytes
      1, // double2
    ],
  };
}

/**
 * Writes one live Durable Object instance's size points. Make one per
 * instance (a class field) and call `report()` once the object is ready and
 * after work that can grow its storage; the throttle decides whether a point
 * goes out. Never throws, from the constructor either.
 */
export class DoSizeReporter {
  private readonly dataset: OpsAnalyticsDataset | undefined;
  private readonly className: string;
  private readonly objectId: string;
  private readonly storage: DoSizeStorage | undefined;
  private readonly now: () => number;
  private lastAt: number | undefined;
  private lastBytes = 0;

  /**
   * @param dataset   the `DO_SIZE_ANALYTICS` binding; undefined = off
   * @param className the class name as bound in wrangler (`UserOracleDO`)
   * @param objectId  `ctx.id` (or its `toString()`)
   * @param storage   `ctx.storage` of a SQLite-backed class
   * @param now       clock, for tests
   */
  constructor(
    dataset: OpsAnalyticsDataset | undefined,
    className: string,
    objectId: { toString(): string } | string,
    storage: DoSizeStorage | undefined,
    now: () => number = () => Date.now(),
  ) {
    let id = '';
    try {
      id = String(objectId);
    } catch {
      // Left empty: the reporter stays off.
    }
    const valid =
      typeof className === 'string' &&
      CLASS_NAME.test(className) &&
      OBJECT_ID.test(id);
    this.dataset = valid ? dataset : undefined;
    this.className = valid ? className : '';
    this.objectId = valid ? id : '';
    this.storage = storage;
    this.now = now;
  }

  /**
   * Writes a point when one is due: the first call of this instance, an
   * hour after the last point, or once the database grew by 100 MB since
   * it. Returns whether a point was written. Never throws, never waits.
   */
  report(): boolean {
    if (!this.dataset) return false;
    try {
      const bytes = this.storage?.sql.databaseSize;
      if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0)
        return false;
      const now = this.now();
      if (
        this.lastAt !== undefined &&
        now - this.lastAt < DO_SIZE_INTERVAL_MS &&
        bytes - this.lastBytes < DO_SIZE_GROWTH_BYTES
      )
        return false;
      // Counted as sent before the write: a dataset that throws is not
      // retried on every call, only when the next point is due.
      this.lastAt = now;
      this.lastBytes = bytes;
      this.dataset.writeDataPoint(
        doSizePoint(this.className, this.objectId, bytes),
      );
      return true;
    } catch {
      // A size point must never affect the work it rides on (a KV-backed
      // class has no `sql` and lands here too).
      return false;
    }
  }
}
