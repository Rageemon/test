import { serialBridge } from "@/lib/serial-bridge";
import { sensorPersistence } from "@/lib/sensor-persistence";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  await sensorPersistence.start();
  serialBridge.start();

  return Response.json({
    status: serialBridge.getStatus(),
    reading: serialBridge.getLatestReading(),
    dbQueueSize: sensorPersistence.getQueueSize(),
  });
}
