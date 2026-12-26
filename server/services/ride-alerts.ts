import { randomUUID } from 'node:crypto';
import { connection, type mongo } from 'mongoose';
import { generateVAPIDKeys, type VapidKeys } from 'web-push';
import { TEST_DELAY_SECONDS, type RideStatus } from '../../common/ride-alerts';
import { createLogger } from '../logger';
import {
  closeAppleConnection, deliverRide, digest, seal, supportsNative, unseal,
  type Delivery, type RideTarget
} from './ride-delivery';
import { inspectRide, testNotice, type RideWatch } from './ride-watch';
import updates from './trip-updates.service';

type Mode = 'watch' | 'test';
type Enrollment = 'enrolled' | 'limited' | 'linked' | 'full';
const capacity = { watch: 128, test: 24 };
const networkCapacity = { watch: 24, test: 8 };
type Job = {
  _id: string;
  mode: Mode;
  slot: number;
  network?: string;
  targetTag: string;
  encrypted?: string;
  dueAt?: Date;
  expiresAt: Date;
  lease?: string;
  failures: number;
  watch?: RideWatch;
  test?: RideStatus['test'];
};
type Store = { jobs: mongo.Collection<Job>; keys: VapidKeys };
const log = createLogger('Ride alerts');
const SECOND = 1_000;
const CHECK = 15 * SECOND;
const LEASE = 45 * SECOND;
const ids = (device: string) => [device + ':watch', device + ':test'];

async function openStore(): Promise<Store> {
  const db = connection.db;
  if (!db) throw Error('Waiting for database');
  const jobs = db.collection<Job>('rideAlerts');
  await jobs.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await jobs.createIndex({ dueAt: 1 }, { sparse: true });
  await jobs.createIndex({ targetTag: 1, mode: 1 }, { unique: true });
  await jobs.createIndex({ mode: 1, slot: 1 }, { unique: true });
  const credentials = db.collection<{ _id: string; encrypted: string }>('ridePushConfig');
  const id = 'web-push-v1';
  let saved = await credentials.findOne({ _id: id });
  if (!saved) {
    // Two overlapping deployments must agree on the same application key.
    saved = await credentials.findOneAndUpdate({ _id: id },
      { $setOnInsert: { encrypted: seal(id, generateVAPIDKeys()) } },
      { upsert: true, returnDocument: 'after' });
  }
  if (!saved) throw Error('Push configuration unavailable');
  return { jobs, keys: unseal<VapidKeys>(id, saved.encrypted) };
}

export class RideAlerts {
  private store?: Promise<Store>;
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  private stopped = false;
  private active = false;

  constructor(
    private readonly open = openStore,
    private readonly send = deliverRide
  ) {}

  private ready(): Promise<Store> {
    return this.store ??= this.open().catch(error => {
      this.store = undefined;
      throw error;
    });
  }

  async config() {
    const { keys } = await this.ready();
    return { vapidKey: keys.publicKey, native: supportsNative(), testDelaySeconds: TEST_DELAY_SECONDS };
  }

  async status(device: string): Promise<RideStatus> {
    const { jobs } = await this.ready();
    const records = await jobs.find({ _id: { $in: ids(device) }, expiresAt: { $gt: new Date() } },
      { projection: { watch: 1, test: 1 } }).toArray();
    const status: RideStatus = {};
    for (const { watch, test } of records) {
      if (test) status.test = test;
      if (watch) {
        const { destination, direction, notified, limit, restoringAt, ...publicWatch } = watch;
        status.watch = publicWatch;
      }
    }
    return status;
  }

  async enroll(device: string, target: RideTarget, watch?: RideWatch, network?: string): Promise<Enrollment> {
    const { jobs } = await this.ready();
    const now = Date.now();
    const mode = watch ? 'watch' : 'test';
    const _id = device + ':' + mode;
    const targetTag = digest(target.kind === 'web' ? target.endpoint : target.token);
    const dueAt = new Date(now + (watch ? CHECK : TEST_DELAY_SECONDS * SECOND));
    const expiresAt = new Date(watch?.expiresAt ?? dueAt.getTime() + 60 * SECOND);
    const job: Job = {
      _id, targetTag, mode, network, slot: 0, encrypted: seal(_id, target), failures: 0, dueAt, expiresAt,
      ...(watch ? { watch } : { test: {
        state: 'queued', dueAt: dueAt.getTime(), expiresAt: expiresAt.getTime()
      } })
    };
    // A bounded set of unique slots enforces capacity during rolling deploys.
    // TTL cleanup lags, so release expired slots before allocating a new one.
    await jobs.deleteMany({ mode, expiresAt: { $lte: new Date(now) } });
    const size = capacity[mode];
    for (let attempt = 0; attempt < 3; attempt++) {
      const used = await jobs.find({ mode }, { projection: { _id: 1, slot: 1, network: 1 } }).toArray();
      const current = used.find(entry => entry._id === _id);
      if (current && !watch) return 'limited';
      if (!current && used.length >= size) return 'full';
      if (!current && network && used.filter(item => item.network === network).length >= networkCapacity[mode])
        return 'limited';
      const taken = new Set(used.map(entry => entry.slot));
      job.slot = current?.slot ?? parseInt(targetTag.slice(0, 4), 16) % size;
      if (!current) while (taken.has(job.slot)) job.slot = (job.slot + 1) % size;
      try {
        if (watch) await jobs.replaceOne({ _id }, job, { upsert: true });
        else await jobs.insertOne(job);
        return 'enrolled';
      } catch (error) {
        const conflict = error as { code?: number; keyPattern?: { slot?: number } };
        if (conflict.code !== 11000) throw error;
        if (!conflict.keyPattern?.slot) return watch ? 'linked' : 'limited';
      }
    }
    return 'full';
  }

  async clear(device: string) {
    const { jobs } = await this.ready();
    await jobs.deleteMany({ _id: { $in: ids(device) } });
  }

  start() {
    if (this.active) return;
    this.active = true;
    this.stopped = false;
    const poll = async () => {
      try { await this.tick(); }
      catch { log.warn('Unable to check queued ride alerts. Retrying.'); }
      if (!this.active) return;
      this.timer = setTimeout(poll, 2 * SECOND);
      this.timer.unref();
    };
    void poll();
  }

  async stop() {
    this.active = false;
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running?.catch(() => {});
    closeAppleConnection();
  }

  /** Cheap indexed reads when idle. Claim only as many as can be processed
   * concurrently, so the last job in a backlog still gets a full lease. */
  tick(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    return this.running ??= this.inspectQueue().finally(() => { this.running = undefined; });
  }

  private async inspectQueue() {
    const store = await this.ready();
    const now = new Date();
    // A new instance has no live snapshot until the first successful poll.
    const pending = await store.jobs.find({
      dueAt: { $lte: now }, expiresAt: { $gt: now },
      ...(!updates.getLastFetched() && { mode: 'test' as const })
    }, { projection: { _id: 1 }, sort: { dueAt: 1 }, limit: 48 }).toArray();
    for (let i = 0; i < pending.length && !this.stopped; i += 6) {
      const results = await Promise.allSettled(pending.slice(i, i + 6).map(({ _id }) => this.claim(store, _id)));
      const failures = results.filter(result => result.status === 'rejected').length;
      if (failures) log.warn('Ride checks deferred until lease expiry', failures);
    }
  }

  private async claim({ jobs, keys }: Store, _id: string) {
    const lease = randomUUID();
    const start = Date.now();
    const job = await jobs.findOneAndUpdate({
      _id, dueAt: { $lte: new Date(start) }, expiresAt: { $gt: new Date(start) }
    }, { $set: { lease, dueAt: new Date(start + LEASE) } }, { returnDocument: 'after' });
    if (!job?.encrypted) return;

    const { notice, watch } = job.watch ? inspectRide(job.watch, start) :
      { notice: testNotice, watch: undefined };
    if (watch) {
      job.watch = watch;
      job.expiresAt = new Date(watch.expiresAt);
    }
    let delay = CHECK;
    let finished = false;
    if (notice) {
      // A stop, replacement or a second worker reclaiming an expired lease
      // invalidates this claim. Never hold the lease across a retry delay.
      const owned = { _id, lease, dueAt: { $gt: new Date() }, expiresAt: { $gt: new Date() } };
      // Record the in-flight send before crossing the network. Even if we
      // restart after delivery but before the receipt, a restored trip will
      // still get a correction after two distinct observations.
      const current = watch
        ? await jobs.findOneAndUpdate(owned, { $set: { watch: { ...watch, notified: 'uncertain' } } },
          { projection: { _id: 1 } })
        : await jobs.findOne(owned, { projection: { _id: 1 } });
      const ttl = Math.floor((job.expiresAt.getTime() - Date.now()) / SECOND);
      if (!current || ttl < 1) return;
      let result: Delivery;
      let attempted = false;
      try {
        const target = unseal<RideTarget>(_id, job.encrypted);
        const topic = digest(_id + (watch?.occurrenceId ?? 'test')).slice(0, 32);
        attempted = true;
        result = await this.send(target, notice, topic, ttl, keys);
      } catch {
        result = attempted ? 'uncertain' : 'failed';
      }
      if (result === 'invalid' || result === 'failed') {
        log.warn('Ride push rejected by provider. Removing registration.');
        finished = true;
      } else if (result === 'retry' || result === 'uncertain' || typeof result === 'object') {
        if (watch && result === 'uncertain') watch.notified = 'uncertain';
        job.failures++;
        const backoff = Math.min(60, 5 * 2 ** Math.min(job.failures - 1, 4)) * SECOND;
        delay = Math.max(backoff, typeof result === 'object' ? result.retryAfterMs : 0);
        finished = (!!job.test && job.failures >= 4) || Date.now() + delay >= job.expiresAt.getTime();
      } else {
        job.failures = 0;
        if (watch) {
          watch.notified = watch.state === 'cancelled' ? 'cancelled' : 'listed';
          delete watch.restoringAt;
          watch.delivery = 'accepted';
        }
      }
      if (job.test) {
        if (result === 'accepted') {
          job.test.state = 'accepted';
          finished = true;
        } else if (finished) job.test.state = 'failed';
      }
      if (watch && result !== 'accepted') watch.delivery = finished ? 'failed' : 'retrying';
    } else if (watch && watch.state === watch.notified) {
      job.failures = 0;
      if (watch.delivery === 'retrying') delete watch.delivery;
    }
    delete job.lease;
    if (finished) {
      delete job.encrypted;
      delete job.dueAt;
    } else job.dueAt = new Date(Date.now() + delay);
    await jobs.replaceOne({ _id, lease }, job);
  }
}

export const rideAlerts = new RideAlerts();
