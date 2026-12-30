import { isRecord } from '../json/index.ts';
import { projectWarnings } from '../project/index.ts';
import type { Store } from '../store/index.ts';

export function warnProject(
  store: Store,
  itemId: number,
  repo: string,
  configDir?: string,
): void {
  const said = new Set(
    store
      .events({
        itemId,
      })
      .filter((event) => event.type === 'project.warned')
      .map((event) => (isRecord(event.data) ? event.data.warning : '')),
  );
  for (const warning of projectWarnings(repo, configDir)) {
    if (!said.has(warning)) {
      store.append({
        itemId,
        data: {
          warning,
        },
        type: 'project.warned',
      });
    }
  }
}
