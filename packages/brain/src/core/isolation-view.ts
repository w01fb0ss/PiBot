// The command-isolation status as clients see it.
/**
 * Clients get only whether commands are isolated and why not. The execution layer also attaches a
 * failed sandbox probe (stage and a known stderr line) for diagnostics; the protocol's isolation
 * object is strict, so passing it through failed result validation of `conversations.yolo.get`,
 * `permissions.get` and approval cards whenever the sandbox could not start, which hid the YOLO
 * switch exactly when its "commands are not isolated" warning mattered.
 */
export function isolationView(status: { available: boolean; reason?: string }): {
  available: boolean;
  reason?: string;
} {
  return { available: status.available, ...(status.reason ? { reason: status.reason } : {}) };
}
