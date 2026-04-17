export interface SensorReading {
  temp: number | null;
  hum: number | null;
  bpm: number | null;
  lat: number | null;
  lon: number | null;
  ax: number | null;
  ay: number | null;
  az: number | null;
  receivedAt: string;
  raw: string;
}

export interface BridgeStatus {
  started: boolean;
  connected: boolean;
  reconnecting: boolean;
  reconnectAttempt: number;
  reconnectInMs: number | null;
  serialPort: string;
  baudRate: number;
  lastMessageAt: string | null;
  lastError: string | null;
}

export type BridgeEvent =
  | {
      kind: "status";
      at: string;
      status: BridgeStatus;
    }
  | {
      kind: "reading";
      at: string;
      reading: SensorReading;
    }
  | {
      kind: "log";
      at: string;
      message: string;
    };
