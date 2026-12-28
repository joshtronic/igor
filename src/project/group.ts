import type { Project, Store } from '../store/index.ts';

export function groupOf(store: Store, project: Project): Project[] {
  const lead = project.leadId ?? project.id;
  return store.projects().filter((p) => p.id === lead || p.leadId === lead);
}
