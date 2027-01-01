import { isRecord } from '../json/index.ts';
import type { Store } from '../store/index.ts';

export function reviewDecision(
  store: Store,
  itemId: number,
): string | undefined {
  const event = store
    .events({
      itemId,
    })
    .findLast((entry) =>
      [
        'item.moved',
        'review.decision',
      ].includes(entry.type),
    );
  const data = isRecord(event?.data) ? event.data : {};
  return typeof data.decision === 'string' ? data.decision : undefined;
}

export function reviewStartedAt(
  store: Store,
  itemId: number,
): string | undefined {
  const event = store
    .events({
      itemId,
    })
    .findLast((entry) => {
      const data = isRecord(entry.data) ? entry.data : {};
      return entry.type === 'item.moved' && data.to === 'review';
    });
  return event?.createdAt;
}

export function age(from: string | undefined, now: Date): string {
  const minutes = Math.floor((now.getTime() - Date.parse(from ?? '')) / 60_000);
  if (!(minutes >= 1)) {
    return 'now';
  }
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}
