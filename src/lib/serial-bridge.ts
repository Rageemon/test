import { EventEmitter } from "node:events";

import { ReadlineParser } from "@serialport/parser-readline";
import { SerialPort } from "serialport";

import type { BridgeEvent, BridgeStatus, SensorReading } from "@/lib/sensor-types";

const DEFAULT_SERIAL_PORT = process.env.SERIAL_PORT ?? "COM5";
const parsedBaudRate = Number.parseInt(process.env.BAUD_RATE ?? "115200", 10);
const DEFAULT_BAUD_RATE = Number.isFinite(parsedBaudRate) ? parsedBaudRate : 115200;
const RECONNECT_DELAY_MS = Number.parseInt(process.env.SERIAL_RECONNECT_MS ?? "4000", 10);

type BridgeListener = (event: BridgeEvent) => void;

class SerialBridge {
  private readonly events = new EventEmitter();

  private started = false;

  private serialPortPath = DEFAULT_SERIAL_PORT;

  private baudRate = DEFAULT_BAUD_RATE;

  private port: SerialPort | null = null;

  private reconnectTimer: NodeJS.Timeout | null = null;

  private reconnectAttempt = 0;

  private latestReading: SensorReading | null = null;

  private status: BridgeStatus = {
    started: false,
    connected: false,
    reconnecting: false,
    reconnectAttempt: 0,
    reconnectInMs: null,
    serialPort: DEFAULT_SERIAL_PORT,
    baudRate: DEFAULT_BAUD_RATE,
    lastMessageAt: null,
    lastError: null,
  };

  public start(): void {
    if (this.started) {
      return;
    }

    this.started = true;
    this.status.started = true;
    this.status.serialPort = this.serialPortPath;
    this.status.baudRate = this.baudRate;

    this.connect();
  }

  public getStatus(): BridgeStatus {
    return { ...this.status };
  }

  public getLatestReading(): SensorReading | null {
    return this.latestReading ? { ...this.latestReading } : null;
  }

  public subscribe(listener: BridgeListener): () => void {
    this.events.on("event", listener);

    return () => {
      this.events.off("event", listener);
    };
  }

  private connect(): void {
    if (!this.started || this.port) {
      return;
    }

    try {
      const nextPort = new SerialPort({
        path: this.serialPortPath,
        baudRate: this.baudRate,
        autoOpen: true,
      });

      const parser = nextPort.pipe(new ReadlineParser({ delimiter: "\n" }));

      this.port = nextPort;
      this.setStatus({
        reconnecting: false,
        reconnectInMs: null,
      });

      nextPort.on("open", () => {
        this.reconnectAttempt = 0;
        this.setStatus({
          connected: true,
          reconnecting: false,
          reconnectAttempt: this.reconnectAttempt,
          reconnectInMs: null,
          lastError: null,
        });
        this.emit({
          kind: "log",
          at: new Date().toISOString(),
          message: `Connected to ${this.serialPortPath} at ${this.baudRate} baud`,
        });
      });

      parser.on("data", (rawLine: string) => {
        const line = rawLine.trim();
        if (!line) {
          return;
        }

        const nowIso = new Date().toISOString();
        this.setStatus({ lastMessageAt: nowIso });

        if (!line.startsWith("{")) {
          this.emit({
            kind: "log",
            at: nowIso,
            message: line,
          });
          return;
        }

        try {
          const parsed = JSON.parse(line) as Record<string, unknown>;
          const reading: SensorReading = {
            temp: toNumber(parsed.temp),
            hum: toNumber(parsed.hum),
            bpm: toNumber(parsed.bpm),
            lat: toNumber(parsed.lat),
            lon: toNumber(parsed.lon),
            ax: toNumber(parsed.ax),
            ay: toNumber(parsed.ay),
            az: toNumber(parsed.az),
            receivedAt: nowIso,
            raw: line,
          };

          this.latestReading = reading;
          this.emit({
            kind: "reading",
            at: nowIso,
            reading,
          });
        } catch {
          this.emit({
            kind: "log",
            at: nowIso,
            message: line,
          });
        }
      });

      nextPort.on("error", (error: Error) => {
        this.setStatus({
          connected: false,
          lastError: error.message,
        });
        this.emit({
          kind: "log",
          at: new Date().toISOString(),
          message: `Serial error: ${error.message}`,
        });
        this.scheduleReconnect();
      });

      nextPort.on("close", () => {
        this.setStatus({ connected: false });
        this.emit({
          kind: "log",
          at: new Date().toISOString(),
          message: "Serial port closed",
        });
        this.scheduleReconnect();
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unknown serial initialization error";
      this.setStatus({
        connected: false,
        lastError: message,
      });
      this.emit({
        kind: "log",
        at: new Date().toISOString(),
        message: `Unable to open ${this.serialPortPath}: ${message}`,
      });
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (!this.started || this.reconnectTimer) {
      return;
    }

    if (this.port) {
      const currentPort = this.port;
      currentPort.removeAllListeners();
      try {
        if (currentPort.isOpen) {
          currentPort.close();
        }
      } catch {
        // If close fails, reconnect still proceeds with a fresh port instance.
      }
      this.port = null;
    }

    this.reconnectAttempt += 1;
    this.setStatus({
      reconnecting: true,
      reconnectAttempt: this.reconnectAttempt,
      reconnectInMs: RECONNECT_DELAY_MS,
    });

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, RECONNECT_DELAY_MS);
  }

  private setStatus(patch: Partial<BridgeStatus>): void {
    this.status = {
      ...this.status,
      ...patch,
    };

    this.emit({
      kind: "status",
      at: new Date().toISOString(),
      status: this.getStatus(),
    });
  }

  private emit(event: BridgeEvent): void {
    this.events.emit("event", event);
  }
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string" && value.trim() !== "") {
    const converted = Number.parseFloat(value);
    if (Number.isFinite(converted)) {
      return converted;
    }
  }

  return null;
}

declare global {
  var __smartAnimalTrackerBridge: SerialBridge | undefined;
}

const bridge = globalThis.__smartAnimalTrackerBridge ?? new SerialBridge();
if (!globalThis.__smartAnimalTrackerBridge) {
  globalThis.__smartAnimalTrackerBridge = bridge;
}

export const serialBridge = bridge;
