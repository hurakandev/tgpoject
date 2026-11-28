import type { AuditLogEntry, BotButton, Db } from '../types';

export interface OutgoingBotMessage {
  text: string;
  buttons?: BotButton[][];
}

export interface AuditInput {
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  reason?: string;
  meta?: Record<string, unknown>;
}

export interface ServiceCtx {
  db: Db;
  now: () => number;
  changed: () => void;
  notify: (userId: string, kind: string, message: OutgoingBotMessage) => void;
  audit: (input: AuditInput) => AuditLogEntry;
}

export function makeAudit(ctx: ServiceCtx, input: AuditInput, id: string): AuditLogEntry {
  return {
    id,
    actorId: input.actorId,
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId,
    reason: input.reason ?? '',
    meta: input.meta ?? {},
    createdAt: ctx.now(),
  };
}
