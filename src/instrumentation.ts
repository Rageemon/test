export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }

  const [{ sensorPersistence }, { serialBridge }] = await Promise.all([
    import("./lib/sensor-persistence"),
    import("./lib/serial-bridge"),
  ]);

  await sensorPersistence.start();
  serialBridge.start();
}
