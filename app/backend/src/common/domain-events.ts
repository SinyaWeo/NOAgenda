import { Global, Injectable, Module } from '@nestjs/common';
import { currentUser, inBackground } from './request-context';

export interface NodeTexts {
  title?: string | null;
  description?: string | null;
}

/** Something that happened to a task, project or comment. Subscribers (e.g. webhook delivery) react to it. */
export interface DomainEvent {
  /** 'task.created' | 'task.updated' | 'task.deleted' | 'project.created' | ... | 'comment.created' */
  name: string;
  /** When it happened, filled in by `emit`. */
  at?: Date;
  /** What is sent to subscribers. */
  data: Record<string, unknown>;
  /** The task or project the event is about (for a comment: the task it belongs to). */
  nodeId: number;
  /** The project it belongs to (the project itself for project events), or null for a personal task. Omit to look it up. */
  projectId?: number | null;
  /** The project it was in before this change, when it may have left it: its history keeps the move too. */
  fromProjectId?: number;
  /** A user who always may hear about it: the project's owner, or a personal task's creator. */
  owner?: number | null;
  /** Who did it (the signed-in user), when known. Recorded in the activity log. */
  actorId?: number | null;
  /** The API token it was done with (an agent or a script), filled in by `emit`; null: by the person in the app. */
  apiTokenName?: string | null;
  /** That token's id, filled in by `emit` too. */
  apiTokenId?: number | null;
  /**
   * What undoing it needs beyond `changes` (ids rather than names, texts `changes` shortens). Only the activity
   * log keeps it, for TokenUndoService; never sent anywhere.
   */
  undo?: Record<string, unknown>;
  /**
   * An update's title and description in full, before and as this write left them (`data` is read back afterwards, so
   * it may already be someone else's). Only for the version history; never sent anywhere.
   */
  texts?: { before: NodeTexts; after: NodeTexts };
  /** What changed: `{ field: { from, to } }` for an update, or a few facts (e.g. `descendants`) for a delete. */
  changes?: Record<string, unknown>;
  /** The node's title or name, for events whose `data` is not the node itself. */
  title?: string | null;
  /** Only for the activity log: webhooks never receive it. */
  auditOnly?: boolean;
}

type Handler = (event: DomainEvent) => void | Promise<void>;

/**
 * A minimal in-process event bus. It lets the node layer announce changes without depending on
 * whoever listens (which would be a circular module import). Handlers must not throw: a failing
 * subscriber never affects the action that raised the event.
 */
@Injectable()
export class DomainEvents {
  private readonly handlers: Handler[] = [];

  on(handler: Handler): void {
    this.handlers.push(handler);
  }

  emit(raised: DomainEvent): void {
    const user = currentUser();
    const event = {
      ...raised,
      at: raised.at ?? new Date(),
      apiTokenName: raised.apiTokenName ?? user?.apiTokenName ?? null,
      apiTokenId: raised.apiTokenId ?? user?.apiTokenId ?? null,
    };
    for (const handler of this.handlers) {
      try {
        inBackground(Promise.resolve(handler(event)).catch(() => undefined));
      } catch {
        // ignore: see above
      }
    }
  }
}

@Global()
@Module({ providers: [DomainEvents], exports: [DomainEvents] })
export class EventsModule {}
