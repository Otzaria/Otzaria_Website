/** A linked repository is a separate authorization boundary, even inside a public issue. */
export async function visibleQueueReference(node, { access, org }) {
  const repository = node?.repository
  if (!access || !repository?.name || repository.owner?.login?.toLowerCase() !== org.toLowerCase()) return false
  return access.canSee(repository.name)
}
