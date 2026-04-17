"use client";

import { useEffect, useMemo, useState } from "react";

import { GeminiChatPanel } from "@/components/gemini-chat-panel";
import type { BridgeEvent, BridgeStatus, SensorReading } from "@/lib/sensor-types";

const MAX_FEED_ITEMS = 28;
const MAX_HISTORY_POINTS = 36;
const FRESH_DATA_WINDOW_MS = 10_000;

type FeedTone = "neutral" | "ok" | "warn";

interface FeedItem {
  id: string;
  at: string;
  text: string;
  tone: FeedTone;
}

interface TrendPoint {
  at: string;
  temp: number | null;
  hum: number | null;
  bpm: number | null;
  motion: number | null;
}

const INITIAL_STATUS: BridgeStatus = {
  started: false,
  connected: false,
  reconnecting: false,
  reconnectAttempt: 0,
  reconnectInMs: null,
  serialPort: "COM5",
  baudRate: 115200,
  lastMessageAt: null,
  lastError: null,
};

export default function Home() {
  const [status, setStatus] = useState<BridgeStatus>(INITIAL_STATUS);
  const [reading, setReading] = useState<SensorReading | null>(null);
  const [streamConnected, setStreamConnected] = useState(false);
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [history, setHistory] = useState<TrendPoint[]>([]);
  const [isDataFresh, setIsDataFresh] = useState(false);

  const motionMagnitude = useMemo(
    () => vectorMagnitude(reading?.ax, reading?.ay, reading?.az),
    [reading?.ax, reading?.ay, reading?.az],
  );

  const orderedHistory = useMemo(() => [...history].reverse(), [history]);

  const tempTrend = useMemo(
    () => buildTrendPoints(orderedHistory.map((point) => point.temp), 320, 80),
    [orderedHistory],
  );
  const humidityTrend = useMemo(
    () => buildTrendPoints(orderedHistory.map((point) => point.hum), 320, 80),
    [orderedHistory],
  );
  const bpmTrend = useMemo(
    () => buildTrendPoints(orderedHistory.map((point) => point.bpm), 320, 80),
    [orderedHistory],
  );

  useEffect(() => {
    const evaluateFreshness = () => {
      if (!status.lastMessageAt) {
        setIsDataFresh(false);
        return;
      }

      const ageMs = Date.now() - new Date(status.lastMessageAt).getTime();
      setIsDataFresh(ageMs <= FRESH_DATA_WINDOW_MS);
    };

    evaluateFreshness();

    const timer = setInterval(evaluateFreshness, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [status.lastMessageAt]);

  useEffect(() => {
    let isActive = true;

    const loadSnapshot = async () => {
      try {
        const response = await fetch("/api/sensor", { cache: "no-store" });
        if (!response.ok) {
          throw new Error(`Snapshot request failed (HTTP ${response.status})`);
        }

        const snapshot = (await response.json()) as {
          status: BridgeStatus;
          reading: SensorReading | null;
        };

        if (!isActive) {
          return;
        }

        setStatus(snapshot.status);
        setReading(snapshot.reading);

        if (snapshot.reading) {
          setHistory([readingToTrendPoint(snapshot.reading)]);
        }
      } catch (error) {
        if (!isActive) {
          return;
        }

        const message =
          error instanceof Error
            ? error.message
            : "Failed to load initial sensor snapshot";

        setFeed((current) =>
          [
            makeFeedItem(
              "warn",
              `Bootstrap error: ${message}`,
              new Date().toISOString(),
            ),
            ...current,
          ].slice(0, MAX_FEED_ITEMS),
        );
      }
    };

    void loadSnapshot();

    return () => {
      isActive = false;
    };
  }, []);

  useEffect(() => {
    const source = new EventSource("/api/sensor/stream");

    const appendFeed = (tone: FeedTone, text: string, at: string) => {
      setFeed((current) => [makeFeedItem(tone, text, at), ...current].slice(0, MAX_FEED_ITEMS));
    };

    source.onopen = () => {
      setStreamConnected(true);
      appendFeed("ok", "Live stream connected", new Date().toISOString());
    };

    source.onerror = () => {
      setStreamConnected(false);
      appendFeed(
        "warn",
        "Live stream disconnected, waiting for reconnection",
        new Date().toISOString(),
      );
    };

    source.onmessage = (messageEvent) => {
      try {
        const payload = JSON.parse(messageEvent.data) as BridgeEvent;

        if (payload.kind === "status") {
          setStatus(payload.status);
          return;
        }

        if (payload.kind === "log") {
          const tone: FeedTone = /error|closed|unable/i.test(payload.message)
            ? "warn"
            : "neutral";

          appendFeed(tone, payload.message, payload.at);
          return;
        }

        setReading(payload.reading);
        setHistory((current) =>
          [readingToTrendPoint(payload.reading), ...current].slice(0, MAX_HISTORY_POINTS),
        );
        appendFeed(
          "ok",
          `Reading: ${formatValue(payload.reading.temp, 1)} C | ${formatValue(payload.reading.hum, 1)} % | ${formatValue(payload.reading.bpm, 0)} BPM`,
          payload.at,
        );
      } catch {
        appendFeed("warn", "Dropped malformed stream packet", new Date().toISOString());
      }
    };

    return () => {
      source.close();
      setStreamConnected(false);
    };
  }, []);

  const accelerationAxes = [
    { label: "AX", value: reading?.ax, color: "from-cyan-400 to-cyan-200" },
    { label: "AY", value: reading?.ay, color: "from-emerald-400 to-emerald-200" },
    { label: "AZ", value: reading?.az, color: "from-amber-400 to-amber-200" },
  ] as const;

  return (
    <div className="tracker-shell">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 px-4 py-6 sm:gap-6 sm:px-8 lg:py-10">
        <header className="relative overflow-hidden rounded-3xl border border-cyan-300/25 bg-slate-950/70 p-6 shadow-2xl shadow-cyan-950/60 backdrop-blur-xl sm:p-8">
          <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-cyan-400/20 blur-3xl" />
          <div className="pointer-events-none absolute -left-14 -bottom-14 h-44 w-44 rounded-full bg-emerald-400/20 blur-3xl" />

          <p className="text-xs uppercase tracking-[0.35em] text-cyan-200/80">
            Smart telemetry deck
          </p>
          <h1 className="mt-3 text-3xl font-semibold text-white sm:text-4xl lg:text-5xl">
            Animal Tracker Live Feed
          </h1>
          <p className="mt-4 max-w-3xl text-sm text-slate-300 sm:text-base">
            Real-time ESP32 serial intake with motion, vitals, and geo telemetry visualized as
            a live operations dashboard.
          </p>

          <div className="mt-6 flex flex-wrap gap-3 text-xs font-medium sm:text-sm">
            <StatusPill
              label="Serial link"
              value={status.connected ? "Connected" : "Disconnected"}
              tone={status.connected ? "ok" : "warn"}
            />
            <StatusPill
              label="Stream"
              value={streamConnected ? "Live" : "Offline"}
              tone={streamConnected ? "ok" : "warn"}
            />
            <StatusPill
              label="Data freshness"
              value={isDataFresh ? "Fresh" : "Stale"}
              tone={isDataFresh ? "ok" : "warn"}
            />
            <StatusPill
              label="Port"
              value={`${status.serialPort} @ ${status.baudRate}`}
              tone="neutral"
            />
          </div>

          <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1 text-xs text-slate-300 sm:text-sm">
            <span>Last packet: {formatClock(status.lastMessageAt)}</span>
            <span>
              Reconnect: {status.reconnecting ? `attempt ${status.reconnectAttempt}` : "stable"}
            </span>
            <span>Error: {status.lastError ?? "none"}</span>
          </div>
        </header>

        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <MetricTile
            label="Temperature"
            value={formatValue(reading?.temp, 1)}
            unit="C"
            hint="Body thermal signal"
            color="text-cyan-100"
          />
          <MetricTile
            label="Humidity"
            value={formatValue(reading?.hum, 1)}
            unit="%"
            hint="Ambient moisture"
            color="text-emerald-100"
          />
          <MetricTile
            label="Heart Rate"
            value={formatValue(reading?.bpm, 0)}
            unit="BPM"
            hint="Pulse estimate"
            color="text-amber-100"
          />
          <MetricTile
            label="Motion Magnitude"
            value={formatValue(motionMagnitude, 2)}
            unit="g"
            hint="sqrt(ax^2 + ay^2 + az^2)"
            color="text-fuchsia-100"
          />
        </section>

        <section className="grid grid-cols-1 gap-4 lg:grid-cols-5">
          <div className="relative overflow-hidden rounded-2xl border border-slate-700/70 bg-slate-950/65 p-5 shadow-xl shadow-black/40 lg:col-span-3">
            <div className="hud-ring" />
            <p className="text-xs uppercase tracking-[0.32em] text-slate-400">Location lock</p>
            <h2 className="mt-2 text-xl font-medium text-white">GPS telemetry</h2>

            <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-cyan-400/20 bg-cyan-500/10 p-4">
                <p className="text-xs uppercase tracking-[0.2em] text-cyan-200/80">Latitude</p>
                <p className="mt-2 font-mono text-lg text-cyan-100">
                  {formatCoordinate(reading?.lat, "N", "S")}
                </p>
              </div>
              <div className="rounded-xl border border-emerald-400/20 bg-emerald-500/10 p-4">
                <p className="text-xs uppercase tracking-[0.2em] text-emerald-200/80">Longitude</p>
                <p className="mt-2 font-mono text-lg text-emerald-100">
                  {formatCoordinate(reading?.lon, "E", "W")}
                </p>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-2 text-xs text-slate-300">
              <div className="rounded-lg border border-slate-700/60 bg-slate-900/70 p-3">
                <p className="text-slate-500">Packet time</p>
                <p className="mt-1 font-mono">{formatClock(reading?.receivedAt ?? null)}</p>
              </div>
              <div className="rounded-lg border border-slate-700/60 bg-slate-900/70 p-3">
                <p className="text-slate-500">Raw payload</p>
                <p className="mt-1 truncate font-mono">{reading?.raw ?? "none"}</p>
              </div>
              <div className="rounded-lg border border-slate-700/60 bg-slate-900/70 p-3">
                <p className="text-slate-500">Status</p>
                <p className="mt-1">
                  <span
                    className={`signal-dot mr-2 inline-block h-2 w-2 rounded-full ${
                      status.connected ? "bg-emerald-300" : "bg-rose-300"
                    }`}
                  />
                  {status.connected ? "tracking" : "awaiting link"}
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-700/70 bg-slate-950/65 p-5 shadow-xl shadow-black/40 lg:col-span-2">
            <p className="text-xs uppercase tracking-[0.3em] text-slate-400">Inertial vector</p>
            <h2 className="mt-2 text-xl font-medium text-white">Acceleration axes</h2>

            <div className="mt-5 space-y-4">
              {accelerationAxes.map((axis) => (
                <div key={axis.label} className="space-y-1">
                  <div className="flex items-center justify-between text-xs text-slate-300">
                    <span>{axis.label}</span>
                    <span className="font-mono">{formatValue(axis.value, 3)} g</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-800">
                    <div
                      className={`h-2 rounded-full bg-gradient-to-r ${axis.color}`}
                      style={{ width: `${normalizeAxis(axis.value)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-5 rounded-xl border border-fuchsia-400/20 bg-fuchsia-500/10 p-4">
              <p className="text-xs uppercase tracking-[0.2em] text-fuchsia-200/80">Net force</p>
              <p className="mt-2 font-mono text-2xl text-fuchsia-100">
                {formatValue(motionMagnitude, 3)} g
              </p>
            </div>
          </div>
        </section>

        <section className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          <div className="rounded-2xl border border-slate-700/70 bg-slate-950/65 p-5 shadow-xl shadow-black/40 xl:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xl font-medium text-white">Signal trends</h2>
              <p className="text-xs uppercase tracking-[0.24em] text-slate-400">
                Last {history.length} samples
              </p>
            </div>

            <TrendRow
              label="Temperature"
              colorClass="text-cyan-300"
              stroke="#67e8f9"
              points={tempTrend}
              latest={formatValue(reading?.temp, 1)}
              unit="C"
            />
            <TrendRow
              label="Humidity"
              colorClass="text-emerald-300"
              stroke="#6ee7b7"
              points={humidityTrend}
              latest={formatValue(reading?.hum, 1)}
              unit="%"
            />
            <TrendRow
              label="Heart rate"
              colorClass="text-amber-300"
              stroke="#fcd34d"
              points={bpmTrend}
              latest={formatValue(reading?.bpm, 0)}
              unit="BPM"
            />
          </div>

          <div className="rounded-2xl border border-slate-700/70 bg-slate-950/65 p-5 shadow-xl shadow-black/40">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-medium text-white">Activity feed</h2>
              <span className="rounded-full border border-slate-600 px-2 py-1 text-[10px] uppercase tracking-[0.2em] text-slate-300">
                Live
              </span>
            </div>

            <div className="mt-4 max-h-[350px] space-y-2 overflow-auto pr-1">
              {feed.length > 0 ? (
                feed.map((item) => (
                  <div
                    key={item.id}
                    className={`rounded-xl border px-3 py-2 text-xs ${feedToneClass(item.tone)}`}
                  >
                    <div className="mb-1 flex items-center justify-between gap-3">
                      <span className="font-mono text-[11px] opacity-80">{formatClock(item.at)}</span>
                      <span className="uppercase tracking-[0.15em] opacity-70">{item.tone}</span>
                    </div>
                    <p className="leading-relaxed">{item.text}</p>
                  </div>
                ))
              ) : (
                <div className="rounded-xl border border-slate-700/80 bg-slate-900/70 p-4 text-sm text-slate-400">
                  Waiting for serial events from ESP32...
                </div>
              )}
            </div>
          </div>
        </section>

        <GeminiChatPanel />
      </div>
    </div>
  );
}

function StatusPill({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: FeedTone;
}) {
  return (
    <div className={`rounded-full border px-3 py-1.5 ${feedToneClass(tone)}`}>
      <span className="opacity-70">{label}:</span> {value}
    </div>
  );
}

function MetricTile({
  label,
  value,
  unit,
  hint,
  color,
}: {
  label: string;
  value: string;
  unit: string;
  hint: string;
  color: string;
}) {
  return (
    <article className="rounded-2xl border border-slate-700/70 bg-slate-950/65 p-5 shadow-xl shadow-black/40">
      <p className="text-xs uppercase tracking-[0.25em] text-slate-400">{label}</p>
      <p className={`mt-3 font-mono text-3xl ${color}`}>
        {value}
        <span className="ml-1 text-base text-slate-400">{unit}</span>
      </p>
      <p className="mt-2 text-xs text-slate-400">{hint}</p>
    </article>
  );
}

function TrendRow({
  label,
  stroke,
  points,
  latest,
  unit,
  colorClass,
}: {
  label: string;
  stroke: string;
  points: string;
  latest: string;
  unit: string;
  colorClass: string;
}) {
  return (
    <div className="mt-4 rounded-xl border border-slate-700/70 bg-slate-900/70 p-4">
      <div className="mb-2 flex items-center justify-between text-sm">
        <span className="text-slate-300">{label}</span>
        <span className={`font-mono ${colorClass}`}>
          {latest} {unit}
        </span>
      </div>
      <svg viewBox="0 0 320 82" className="h-[82px] w-full overflow-visible">
        <rect x="0" y="0" width="320" height="82" rx="8" fill="rgba(15, 23, 42, 0.45)" />
        {points ? (
          <polyline
            fill="none"
            stroke={stroke}
            strokeWidth="2.3"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={points}
          />
        ) : (
          <text x="10" y="45" fill="rgba(148, 163, 184, 0.7)" fontSize="11">
            waiting for data points
          </text>
        )}
      </svg>
    </div>
  );
}

function formatValue(value: number | null | undefined, digits: number): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "--";
  }

  return value.toFixed(digits);
}

function formatCoordinate(
  value: number | null | undefined,
  positiveLabel: string,
  negativeLabel: string,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "--";
  }

  const hemisphere = value >= 0 ? positiveLabel : negativeLabel;
  return `${Math.abs(value).toFixed(5)} deg ${hemisphere}`;
}

function formatClock(isoDate: string | null): string {
  if (!isoDate) {
    return "--";
  }

  const timestamp = new Date(isoDate);
  return timestamp.toLocaleTimeString();
}

function normalizeAxis(value: number | null | undefined): number {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 0;
  }

  const clamped = Math.max(-4, Math.min(4, value));
  return ((clamped + 4) / 8) * 100;
}

function vectorMagnitude(
  ax: number | null | undefined,
  ay: number | null | undefined,
  az: number | null | undefined,
): number | null {
  if (
    ax === null ||
    ay === null ||
    az === null ||
    ax === undefined ||
    ay === undefined ||
    az === undefined
  ) {
    return null;
  }

  if (!Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(az)) {
    return null;
  }

  return Math.sqrt(ax ** 2 + ay ** 2 + az ** 2);
}

function buildTrendPoints(
  values: Array<number | null>,
  width: number,
  height: number,
): string {
  const numericValues = values.filter(
    (value): value is number => value !== null && Number.isFinite(value),
  );

  if (numericValues.length < 2) {
    return "";
  }

  const min = Math.min(...numericValues);
  const max = Math.max(...numericValues);
  const spread = max - min || 1;
  const points: string[] = [];

  values.forEach((value, index) => {
    if (value === null || !Number.isFinite(value)) {
      return;
    }

    const x = (index / Math.max(values.length - 1, 1)) * width;
    const y = height - ((value - min) / spread) * height;
    points.push(`${x.toFixed(2)},${y.toFixed(2)}`);
  });

  return points.join(" ");
}

function readingToTrendPoint(reading: SensorReading): TrendPoint {
  return {
    at: reading.receivedAt,
    temp: reading.temp,
    hum: reading.hum,
    bpm: reading.bpm,
    motion: vectorMagnitude(reading.ax, reading.ay, reading.az),
  };
}

function makeFeedItem(tone: FeedTone, text: string, at: string): FeedItem {
  return {
    id: `${at}-${Math.random().toString(36).slice(2, 8)}`,
    at,
    text,
    tone,
  };
}

function feedToneClass(tone: FeedTone): string {
  if (tone === "ok") {
    return "border-emerald-400/30 bg-emerald-500/10 text-emerald-100";
  }

  if (tone === "warn") {
    return "border-rose-400/30 bg-rose-500/10 text-rose-100";
  }

  return "border-slate-600/70 bg-slate-800/50 text-slate-100";
}
