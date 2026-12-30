import { askUserAndWait } from './server';
import type { QuestionType } from '../types';

function parseFlag(args: string[], name: string): string | undefined {
  const idx = args.indexOf(`--${name}`);
  if (idx === -1 || idx + 1 >= args.length) return undefined;
  return args[idx + 1];
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const taskCode = parseFlag(args, 'task');
  const prompt = parseFlag(args, 'prompt');
  const type = (parseFlag(args, 'type') as QuestionType | undefined) ?? 'text';
  const optionsRaw = parseFlag(args, 'options');
  const contextSummary = parseFlag(args, 'context');
  const priority = (parseFlag(args, 'priority') as 'normal' | 'high' | 'urgent' | undefined) ?? 'high';

  if (!prompt) {
    console.error('Usage: node cli-ask.js --prompt "..." [--task AIR01] [--type text|single_choice|multi_choice|approval] [--options "A,B"] [--context "..."] [--priority high]');
    process.exit(1);
  }

  const options = optionsRaw
    ? optionsRaw.split(',').map((s) => s.trim()).filter(Boolean)
    : undefined;

  const result = await askUserAndWait({
    taskCode,
    prompt,
    type,
    options,
    contextSummary,
    priority,
    source: 'cli',
  });

  console.log(JSON.stringify(result, null, 2));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
