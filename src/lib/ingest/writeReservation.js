// Reservations count attempted mutations, including uncertain failures, so concurrent
// workers and restarts cannot overspend the shared GitHub budget.
export function reservationDecision(history, cfg, now, nodeId) {
  const recent = history.filter((w) => w.at >= now - 86400000)
  if (recent.filter((w) => w.at >= now - 3600000).length >= cfg.limits.writesPerHour) return { ok: false, waitMs: 60000, reason: 'hour_limit' }
  if (recent.filter((w) => w.at >= now - 60000).length >= cfg.limits.writesPerMinute) return { ok: false, waitMs: 5000, reason: 'minute_limit' }
  if (recent.filter((w) => w.itemNodeId === nodeId).length >= cfg.limits.maxWritesPerItemPerDay) return { ok: false, waitMs: 3600000, reason: 'item_write_limit' }
  const last = recent.reduce((m, w) => Math.max(m, w.at), 0)
  const waitMs = last + cfg.limits.spacingMs - now
  if (waitMs > 0) return { ok: false, waitMs, reason: 'spacing' }
  return { ok: true, waitMs: 0, reason: null, history: [...recent, { at: now, itemNodeId: nodeId }] }
}
