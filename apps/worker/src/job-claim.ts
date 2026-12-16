/** Call under the same scoped lock as the worker's final status write. */
export function isCurrentJobClaim(
  current: Record<string, unknown>,
  claim: Record<string, unknown>,
  now = Date.now(),
) {
  return (
    current.status === "running" &&
    current.attempts === claim.attempts &&
    current.worker === claim.worker &&
    typeof current.leaseUntil === "string" &&
    current.leaseUntil === claim.leaseUntil &&
    Date.parse(current.leaseUntil) > now
  );
}
