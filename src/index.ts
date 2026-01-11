import { Orchestrator } from './orchestrator.js';
import { DesignerAgent, FrontendAgent, BackendAgent } from './agents/index.js';

async function main() {
  const featureRequest = process.argv[2] ||
    'Build a user profile page where users can view and edit their name, email, and avatar. Include a save button with loading state.';

  // Create the three specialized agents
  const agents = [
    new DesignerAgent(),
    new FrontendAgent(),
    new BackendAgent(),
  ];

  // Create orchestrator with parallel execution
  const orchestrator = new Orchestrator(agents, {
    timeout: 120000,  // 2 minutes
    verbose: true,
  });

  // Run the collaborative session
  const result = await orchestrator.run(featureRequest);

  // Output final artifacts
  console.log('\n' + '='.repeat(60));
  console.log('FINAL ARTIFACTS');
  console.log('='.repeat(60));

  if (result.artifacts.length === 0) {
    console.log('\nNo artifacts were generated.');
  } else {
    for (const artifact of result.artifacts) {
      console.log(`\n--- ${artifact.role.toUpperCase()} ARTIFACT ---\n`);
      console.log(artifact.content);
    }
  }

  console.log('\n' + '='.repeat(60));
  console.log('SESSION SUMMARY');
  console.log('='.repeat(60));
  console.log(`Duration: ${(result.duration / 1000).toFixed(1)}s`);
  console.log(`Total messages: ${result.messages.length}`);
  console.log(`Total artifacts: ${result.artifacts.length}`);
  console.log(`Agent statuses:`);
  for (const status of result.agentStatuses) {
    console.log(`  - ${status.role}: ${status.state}`);
  }
  console.log('='.repeat(60) + '\n');
}

main().catch(console.error);
