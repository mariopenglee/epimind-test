import { generateText } from 'ai';
import { openai } from '@ai-sdk/openai';
import { AgentRole, AgentState, Message, MessageType } from './types.js';
import { MessageBoard } from './message-board.js';

export interface AgentConfig {
  role: AgentRole;
  systemPrompt: string;
  model?: string;
}

interface LLMResponse {
  type: MessageType;
  content: string;
  targetAgent?: AgentRole;
}

export abstract class Agent {
  readonly role: AgentRole;
  protected systemPrompt: string;
  protected model: string;
  protected board!: MessageBoard;
  protected state: AgentState = 'idle';
  protected lastProcessedMessageId?: string;
  protected messageQueue: Message[] = [];
  protected subscriptionId?: string;

  constructor(config: AgentConfig) {
    this.role = config.role;
    this.systemPrompt = config.systemPrompt;
    this.model = config.model || 'gpt-4o-mini';
  }

  getState(): AgentState {
    return this.state;
  }

  /**
   * Initialize the agent with a message board and start listening.
   */
  initialize(board: MessageBoard): void {
    this.board = board;
    this.state = 'idle';
    this.messageQueue = [];

    // Subscribe to relevant messages
    this.subscriptionId = board.subscribe(
      this.role,
      (message) => this.onMessage(message),
      { types: ['request', 'plan', 'feedback', 'blocker', 'artifact'] }
    );
  }

  /**
   * Called when a new message arrives.
   */
  protected onMessage(message: Message): void {
    this.messageQueue.push(message);
  }

  /**
   * Main agent loop - runs until complete.
   */
  async run(): Promise<void> {
    // Phase 1: Planning
    this.state = 'planning';
    await this.doPlanningPhase();

    // Phase 2: Working (may loop if blockers arise)
    this.state = 'working';
    await this.doWorkingPhase();

    // Phase 3: Complete
    this.state = 'complete';
    this.board.publish(this.role, 'complete', `${this.role} has completed their work.`);

    // Cleanup
    if (this.subscriptionId) {
      this.board.unsubscribe(this.subscriptionId);
    }
  }

  /**
   * Planning phase: Read the request and announce plan.
   */
  protected async doPlanningPhase(): Promise<void> {
    // Get initial context (the user request)
    const context = this.board.formatForAgent(this.role);

    const prompt = `
You are starting work on a feature. Here is what you know so far:

${context}

---

Create your PLAN for how you will approach this feature from your perspective as ${this.role}.

Your plan should be:
1. Concise (3-5 bullet points)
2. Specific to your domain (${this.getDomainDescription()})
3. Identify any dependencies on other agents (designer, frontend, backend)

Format your response as a brief plan. Do NOT produce any code or artifacts yet.`;

    const response = await this.callLLM(prompt);
    this.board.publish(this.role, 'plan', response);

    // Wait a moment to let other agents' plans come in
    await this.waitForMessages(2000);
  }

  /**
   * Working phase: Produce artifacts, respond to blockers.
   */
  protected async doWorkingPhase(): Promise<void> {
    let iterations = 0;
    const maxIterations = 3;

    while (iterations < maxIterations) {
      iterations++;

      // Process any new messages
      const newMessages = this.consumeMessageQueue();
      const otherPlans = newMessages.filter((m) => m.type === 'plan');
      const blockers = newMessages.filter(
        (m) => m.type === 'blocker' && (m.to === this.role || m.to === 'all')
      );
      const feedback = newMessages.filter((m) => m.type === 'feedback');

      // Build context from new messages
      let context = '';
      if (otherPlans.length > 0) {
        context += 'OTHER AGENTS PLANS:\n';
        context += otherPlans.map((m) => `[${m.from.toUpperCase()}]: ${m.content}`).join('\n\n');
        context += '\n\n';
      }
      if (feedback.length > 0) {
        context += 'FEEDBACK RECEIVED:\n';
        context += feedback.map((m) => `[${m.from.toUpperCase()}]: ${m.content}`).join('\n\n');
        context += '\n\n';
      }
      if (blockers.length > 0) {
        context += 'BLOCKERS NEEDING YOUR INPUT:\n';
        context += blockers.map((m) => `[${m.from.toUpperCase()}]: ${m.content}`).join('\n\n');
        context += '\n\n';
      }

      // Generate work
      const prompt = this.buildWorkPrompt(context, iterations);
      const llmResponse = await this.callLLMStructured(prompt);

      // Handle the response
      if (llmResponse.type === 'blocker') {
        this.state = 'blocked';
        this.board.publish(
          this.role,
          'blocker',
          llmResponse.content,
          llmResponse.targetAgent || 'all'
        );
        // Wait for response
        await this.waitForMessages(3000);
        this.state = 'working';
      } else if (llmResponse.type === 'artifact') {
        this.board.publish(this.role, 'artifact', llmResponse.content);
      } else if (llmResponse.type === 'feedback') {
        this.board.publish(
          this.role,
          'feedback',
          llmResponse.content,
          llmResponse.targetAgent || 'all'
        );
      }

      // Check if we should continue
      if (llmResponse.type === 'complete') {
        break;
      }

      // Wait for any responses before next iteration
      await this.waitForMessages(1500);
    }
  }

  protected buildWorkPrompt(context: string, iteration: number): string {
    return `
You are ${this.role} working on a feature collaboratively.

${context ? `NEW MESSAGES:\n${context}` : 'No new messages from other agents.'}

---

Iteration ${iteration}: Based on your plan and any feedback, produce your contribution.

RESPONSE FORMAT - Choose ONE:

1. If you need information from another agent to proceed:
   <blocker target="designer|frontend|backend|all">
   Your question or what you're blocked on
   </blocker>

2. If you want to give feedback on another agent's plan/work:
   <feedback target="designer|frontend|backend|all">
   Your feedback or suggestions
   </feedback>

3. If you're ready to produce a concrete artifact (code, spec, schema):
   <artifact>
   Your artifact content
   </artifact>

4. If you have nothing more to contribute:
   <complete/>

Respond with exactly ONE of these formats.`;
  }

  protected async callLLM(prompt: string): Promise<string> {
    const { text } = await generateText({
      model: openai(this.model),
      system: this.systemPrompt,
      prompt,
    });
    return text.trim();
  }

  protected async callLLMStructured(prompt: string): Promise<LLMResponse> {
    const text = await this.callLLM(prompt);

    // Parse blocker
    const blockerMatch = text.match(/<blocker\s+target="(\w+)">([\s\S]*?)<\/blocker>/);
    if (blockerMatch) {
      return {
        type: 'blocker',
        targetAgent: blockerMatch[1] as AgentRole,
        content: blockerMatch[2].trim(),
      };
    }

    // Parse feedback
    const feedbackMatch = text.match(/<feedback\s+target="(\w+)">([\s\S]*?)<\/feedback>/);
    if (feedbackMatch) {
      return {
        type: 'feedback',
        targetAgent: feedbackMatch[1] as AgentRole,
        content: feedbackMatch[2].trim(),
      };
    }

    // Parse artifact
    const artifactMatch = text.match(/<artifact>([\s\S]*?)<\/artifact>/);
    if (artifactMatch) {
      return {
        type: 'artifact',
        content: artifactMatch[1].trim(),
      };
    }

    // Parse complete
    if (text.includes('<complete/>') || text.includes('<complete />')) {
      return {
        type: 'complete',
        content: '',
      };
    }

    // Default: treat as feedback
    return {
      type: 'feedback',
      content: text,
    };
  }

  protected consumeMessageQueue(): Message[] {
    const messages = [...this.messageQueue];
    this.messageQueue = [];
    return messages;
  }

  protected async waitForMessages(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  protected abstract getDomainDescription(): string;
}
