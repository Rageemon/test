import { serialBridge } from "@/lib/serial-bridge";
import { sensorPersistence } from "@/lib/sensor-persistence";
import type { BridgeEvent } from "@/lib/sensor-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  await sensorPersistence.start();
  serialBridge.start();

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let isClosed = false;

      const send = (event: BridgeEvent) => {
        if (isClosed) {
          return;
        }

        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };

      send({
        kind: "status",
        at: new Date().toISOString(),
        status: serialBridge.getStatus(),
      });

      const latestReading = serialBridge.getLatestReading();
      if (latestReading) {
        send({
          kind: "reading",
          at: new Date().toISOString(),
          reading: latestReading,
        });
      }

      const unsubscribe = serialBridge.subscribe(send);

      const heartbeat = setInterval(() => {
        if (isClosed) {
          return;
        }

        controller.enqueue(encoder.encode(": keep-alive\n\n"));
      }, 15000);

      const close = () => {
        if (isClosed) {
          return;
        }

        isClosed = true;
        clearInterval(heartbeat);
        unsubscribe();
        controller.close();
      };

      request.signal.addEventListener("abort", close);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
