import { eventsDb } from '../../db/logs/client.ts'
import { events, type EventEntity, type EventOp } from '../../db/logs/events-schema.ts'

export function logEvent(entity: EventEntity, nodeId: string, op: EventOp, payload: Record<string, unknown> = {}) {
  eventsDb.insert(events).values({ ts: Date.now(), entity, nodeId, op, payload }).run()
}
