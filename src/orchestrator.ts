import { Agent } from './agent.js';
import { MessageBoard } from './message-board.js';
import { OrchestrationResult, AgentRole, Message } from './types.js';

export interface OrchestratorConfig {
  timeout: number;  // Max time in ms
  verbose: boolean;
}

const DEFAULT_CONFIG: OrchestratorConfig = {
  timeout: 60000,  // 1 minute default
  verbose: true,
};

export class Orchestrator {
  private agents: Agent[];
  private board: MessageBoard;
  private config: OrchestratorConfig;

  constructor(agents: Agent[], config: Partial<OrchestratorConfig> = {}) {
    this.agents = agents;
    this.board = new MessageBoard();
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  async run(featureRequest: string): Promise<OrchestrationResult> {
    const startTime = Date.now();

    this.log(`\n${'='.repeat(60)}`);
    this.log(`MULTI-AGENT FEATURE BUILDER`);
    this.log(`${'='.repeat(60)}`);
    this.log(`\nFeature Request: ${featureRequest}\n`);

    // Initialize all agents with the shared message board
    for (const agent of this.agents) {
      agent.initialize(this.board);
    }

    // Subscribe to message events for logging
    this.board.on('message', (message: Message) => {
      this.logMessage(message);
    });

    // Post the initial user request
    this.board.publish('user', 'request', featureRequest);

    this.log(`\n--- STARTING PARALLEL EXECUTION ---\n`);
    this.log(`Agents: ${this.agents.map((a) => a.role).join(', ')}\n`);

    // Run all agents in parallel
    const agentPromises = this.agents.map((agent) =>
      this.runAgentWithTimeout(agent)
    );

    // Wait for all agents to complete
    await Promise.all(agentPromises);

    const duration = Date.now() - startTime;

    this.log(`\n--- ALL AGENTS COMPLETE ---`);
    this.log(`Duration: ${(duration / 1000).toFixed(1)}s\n`);

    return {
      messages: this.board.getAllMessages(),
      artifacts: this.board.getArtifacts(),
      duration,
      agentStatuses: this.agents.map((a) => ({
        role: a.role,
        state: a.getState(),
      })),
    };
  }

  private async runAgentWithTimeout(agent: Agent): Promise<void> {
    const timeoutPromise = new Promise<void>((_, reject) => {
      setTimeout(
        () => reject(new Error(`Agent ${agent.role} timed out`)),
        this.config.timeout
      );
    });

    try {
      await Promise.race([agent.run(), timeoutPromise]);
    } catch (error) {
      this.log(`[${agent.role.toUpperCase()}] ERROR: ${error}`);
    }
  }

  private logMessage(message: Message): void {
    if (!this.config.verbose) return;

    const target = message.to && message.to !== 'all' ? ` → ${message.to.toUpperCase()}` : '';
    const typeEmoji = this.getTypeEmoji(message.type);

    console.log(
      `${typeEmoji} [${message.from.toUpperCase()}${target}] ${message.type.toUpperCase()}`
    );

    // Truncate long messages for display
    const preview = message.content.length > 200
      ? message.content.slice(0, 200) + '...'
      : message.content;

    if (preview) {
      console.log(`   ${preview.split('\n')[0]}`);
    }
    console.log('');
  }

  private getTypeEmoji(type: string): string {
    const emojis: Record<string, string> = {
      request: '📋',
      plan: '📝',
      feedback: '💬',
      blocker: '🚧',
      artifact: '📦',
      complete: '✅',
    };
    return emojis[type] || '•';
  }

  private log(message: string): void {
    if (this.config.verbose) {
      console.log(message);
    }
  }
}
