import { prisma } from "@/lib/prisma";
import { serialBridge } from "@/lib/serial-bridge";

const ROW_CAP = parseEnvInt("SENSOR_DB_ROW_CAP", 500);
const BATCH_MIN = parseEnvInt("SENSOR_DB_BATCH_MIN", 10);
const BATCH_MAX = Math.max(BATCH_MIN, parseEnvInt("SENSOR_DB_BATCH_MAX", 15));
const FLUSH_INTERVAL_MS = parseEnvInt("SENSOR_DB_FLUSH_INTERVAL_MS", 30_000);

type QueuedTelemetryRow = {
  queuedAtMs: number;
  capturedAt: Date;
  sourceReceivedAt: Date;
  temp: number | null;
  hum: number | null;
  bpm: number | null;
  lat: number | null;
  lon: number | null;
  ax: number | null;
  ay: number | null;
  az: number | null;
  rawPayload: string;
};

class SensorPersistence {
  private started = false;

  private queue: QueuedTelemetryRow[] = [];

  private flushInterval: NodeJS.Timeout | null = null;

  private unsubscribe: (() => void) | null = null;

  private flushPromise: Promise<void> | null = null;

  public async start(): Promise<void> {
    if (this.started) {
      return;
    }

    this.started = true;
    try {
      await prisma.$connect();
    } catch {
      // Keep the service alive: queued writes will retry on the next flush cycle.
    }

    this.unsubscribe = serialBridge.subscribe((event) => {
      if (event.kind !== "reading") {
        return;
      }

      this.queue.push({
        queuedAtMs: Date.now(),
        capturedAt: new Date(event.at),
        sourceReceivedAt: new Date(event.reading.receivedAt),
        temp: event.reading.temp,
        hum: event.reading.hum,
        bpm: event.reading.bpm,
        lat: event.reading.lat,
        lon: event.reading.lon,
        ax: event.reading.ax,
        ay: event.reading.ay,
        az: event.reading.az,
        rawPayload: event.reading.raw,
      });

      if (this.queue.length >= BATCH_MAX) {
        void this.flush("size-threshold");
      }
    });

    this.flushInterval = setInterval(() => {
      void this.flush("timer");
    }, FLUSH_INTERVAL_MS);
  }

  public getQueueSize(): number {
    return this.queue.length;
  }

  private async flush(reason: "size-threshold" | "timer"): Promise<void> {
    if (this.queue.length === 0) {
      return;
    }

    const oldestAge = Date.now() - this.queue[0].queuedAtMs;
    const flushBySize = this.queue.length >= BATCH_MIN;
    const flushByTime = reason === "timer" && oldestAge >= FLUSH_INTERVAL_MS;

    if (!flushBySize && !flushByTime) {
      return;
    }

    if (this.flushPromise) {
      return this.flushPromise;
    }

    const writeCount = Math.min(this.queue.length, BATCH_MAX);
    const batchRows = this.queue.splice(0, writeCount);

    const writeRows = batchRows.map((row) => ({
      capturedAt: row.capturedAt,
      sourceReceivedAt: row.sourceReceivedAt,
      temp: row.temp,
      hum: row.hum,
      bpm: row.bpm,
      lat: row.lat,
      lon: row.lon,
      ax: row.ax,
      ay: row.ay,
      az: row.az,
      rawPayload: row.rawPayload,
    }));

    this.flushPromise = prisma
      .$transaction(async (tx) => {
        await tx.telemetryReading.createMany({
          data: writeRows,
        });

        const rowCount = await tx.telemetryReading.count();
        if (rowCount <= ROW_CAP) {
          return;
        }

        const overflow = rowCount - ROW_CAP;
        const oldestRows = await tx.telemetryReading.findMany({
          select: { id: true },
          orderBy: { capturedAt: "asc" },
          take: overflow,
        });

        if (oldestRows.length === 0) {
          return;
        }

        await tx.telemetryReading.deleteMany({
          where: {
            id: {
              in: oldestRows.map((row) => row.id),
            },
          },
        });
      })
      .catch(() => {
        // Requeue the failed batch at the front so we can retry on next flush cycle.
        this.queue = [...batchRows, ...this.queue];
      })
      .finally(() => {
        this.flushPromise = null;
      });

    return this.flushPromise;
  }
}

function parseEnvInt(name: string, fallbackValue: number): number {
  const rawValue = process.env[name];
  if (!rawValue) {
    return fallbackValue;
  }

  const parsed = Number.parseInt(rawValue, 10);
  return Number.isFinite(parsed) ? parsed : fallbackValue;
}

declare global {
  var __smartAnimalTrackerPersistence: SensorPersistence | undefined;
}

const persistence = globalThis.__smartAnimalTrackerPersistence ?? new SensorPersistence();
if (!globalThis.__smartAnimalTrackerPersistence) {
  globalThis.__smartAnimalTrackerPersistence = persistence;
}

export const sensorPersistence = persistence;
