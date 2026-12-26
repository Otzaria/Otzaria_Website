/** קריאה-שינוי-כתיבה של רשומת פריט עם נעילה אופטימית (גרסה `v`), כדי ששני תהליכים לא ידרסו זה את זה. */
export async function mutateItem(store, projectKey, nodeId, fn, tries = 5) {
  for (let i = 0; i < tries; i++) {
    const cur = await store.getItem(projectKey, nodeId)
    const next = fn(cur)
    if (!next) return cur
    if (await store.putItem(next, { expectV: cur?.v ?? 0 })) return next
  }
  const e = new Error(`item record conflict: ${projectKey}:${nodeId}`); e.code = 'ITEM_CONFLICT'; throw e
}
