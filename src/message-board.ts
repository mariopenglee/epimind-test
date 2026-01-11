import { EventEmitter } from 'events';
import {
  Message,
  AgentRole,
  MessageType,
  Artifact,
  Subscription,
  MessageHandler,
} from './types.js';

export class MessageBoard extends EventEmitter {
  private messages: Message[] = [];
  private subscriptions: Map<string, Subscription> = new Map();
  private idCounter = 0;
  private subIdCounter = 0;

  /**
   * Publish a message to the board.
   * Notifies all subscribers whose filters match.
   */
  publish(
    from: AgentRole,
    type: MessageType,
    content: string,
    to?: AgentRole | 'all'
  ): Message {
    const message: Message = {
      id: `msg_${++this.idCounter}`,
      from,
      to: to || 'all',
      type,
      content,
      timestamp: new Date(),
    };

    this.messages.push(message);
    this.notifySubscribers(message);
    this.emit('message', message);

    return message;
  }

  /**
   * Subscribe to messages with optional filtering.
   * Returns subscription ID for unsubscribing.
   */
  subscribe(
    agentRole: AgentRole,
    handler: MessageHandler,
    filter?: Subscription['filter']
  ): string {
    const id = `sub_${++this.subIdCounter}`;
    this.subscriptions.set(id, { id, agentRole, handler, filter });
    return id;
  }

  /**
   * Unsubscribe from messages.
   */
  unsubscribe(subscriptionId: string): void {
    this.subscriptions.delete(subscriptionId);
  }

  /**
   * Get messages for a specific agent since a given message ID.
   * Only returns messages targeted to this agent or broadcast.
   */
  getMessagesFor(agentRole: AgentRole, sinceId?: string): Message[] {
    let startIdx = 0;
    if (sinceId) {
      const idx = this.messages.findIndex((m) => m.id === sinceId);
      if (idx !== -1) startIdx = idx + 1;
    }

    return this.messages.slice(startIdx).filter((m) => {
      // Agent shouldn't receive their own messages
      if (m.from === agentRole) return false;
      // Check if targeted to this agent or broadcast
      return m.to === 'all' || m.to === agentRole;
    });
  }

  /**
   * Get all messages (for logging/debugging).
   */
  getAllMessages(): Message[] {
    return [...this.messages];
  }

  /**
   * Get all artifacts from the board.
   */
  getArtifacts(): Artifact[] {
    return this.messages
      .filter((m) => m.type === 'artifact')
      .map((m) => ({ role: m.from, content: m.content }));
  }

  /**
   * Format messages for LLM context (only relevant messages for an agent).
   */
  formatForAgent(agentRole: AgentRole, sinceId?: string): string {
    const messages = this.getMessagesFor(agentRole, sinceId);
    if (messages.length === 0) return '';

    return messages
      .map((m) => {
        const target = m.to && m.to !== 'all' ? ` → ${m.to.toUpperCase()}` : '';
        const typeTag = `[${m.type.toUpperCase()}]`;
        return `[${m.from.toUpperCase()}${target}] ${typeTag}: ${m.content}`;
      })
      .join('\n\n');
  }

  /**
   * Check if all agents of given roles have completed.
   */
  haveAllCompleted(roles: AgentRole[]): boolean {
    const completedRoles = new Set(
      this.messages.filter((m) => m.type === 'complete').map((m) => m.from)
    );
    return roles.every((role) => completedRoles.has(role));
  }

  /**
   * Get pending blockers (blockers without a response).
   */
  getPendingBlockers(): Message[] {
    const blockers = this.messages.filter((m) => m.type === 'blocker');
    // A blocker is resolved if there's a feedback message after it from the target
    return blockers.filter((blocker) => {
      const blockerIdx = this.messages.indexOf(blocker);
      const hasResponse = this.messages
        .slice(blockerIdx + 1)
        .some(
          (m) =>
            m.type === 'feedback' &&
            (m.to === blocker.from || m.to === 'all') &&
            m.from !== blocker.from
        );
      return !hasResponse;
    });
  }

  private notifySubscribers(message: Message): void {
    for (const sub of this.subscriptions.values()) {
      // Don't notify agents of their own messages
      if (sub.agentRole === message.from) continue;

      // Check if message is targeted to this agent
      if (message.to !== 'all' && message.to !== sub.agentRole) continue;

      // Apply filters if present
      if (sub.filter) {
        if (sub.filter.types && !sub.filter.types.includes(message.type)) continue;
        if (sub.filter.from && !sub.filter.from.includes(message.from)) continue;
      }

      // Notify the subscriber
      sub.handler(message);
    }
  }

  clear(): void {
    this.messages = [];
    this.subscriptions.clear();
    this.idCounter = 0;
    this.subIdCounter = 0;
  }
}
