export type AgentRole = 'user' | 'designer' | 'frontend' | 'backend';

export type MessageType =
  | 'request'    // Initial user request
  | 'plan'       // Agent announces their plan
  | 'feedback'   // Response to another agent's plan/work
  | 'blocker'    // Agent is blocked, needs input
  | 'artifact'   // Concrete deliverable
  | 'complete';  // Agent finished their work

export type AgentState = 'idle' | 'planning' | 'working' | 'blocked' | 'complete';

export interface Message {
  id: string;
  from: AgentRole;
  to?: AgentRole | 'all';  // Target agent or broadcast
  type: MessageType;
  content: string;
  timestamp: Date;
}

export interface Artifact {
  role: AgentRole;
  content: string;
}

export interface AgentStatus {
  role: AgentRole;
  state: AgentState;
  lastMessageId?: string;
}

export interface OrchestrationResult {
  messages: Message[];
  artifacts: Artifact[];
  duration: number;
  agentStatuses: AgentStatus[];
}

export type MessageHandler = (message: Message) => void;

export interface Subscription {
  id: string;
  agentRole: AgentRole;
  filter?: {
    types?: MessageType[];
    from?: AgentRole[];
    to?: (AgentRole | 'all')[];
  };
  handler: MessageHandler;
}
