import * as esbuild from 'esbuild';
import * as fs from 'fs';
import * as path from 'path';

const isWatch = process.argv.includes('--watch');
const isTests = process.argv.includes('--tests');

async function main() {
  if (isTests) {
    const testDir = path.join(process.cwd(), 'test');
    const entries = fs
      .readdirSync(testDir)
      .filter((f) => f.endsWith('.test.ts'))
      .map((f) => path.join(testDir, f));

    fs.rmSync(path.join(process.cwd(), 'dist-test'), { recursive: true, force: true });

    await esbuild.build({
      entryPoints: entries,
      bundle: true,
      format: 'cjs',
      platform: 'node',
      target: 'node20',
      outdir: 'dist-test',
      external: ['vscode'],
      sourcemap: true,
    });
    return;
  }

  const commonOpts = {
    bundle: true,
    format: 'cjs',
    minify: !isWatch,
    sourcemap: true,
    sourcesContent: false,
    platform: 'node',
    target: 'node20',
    logLevel: 'info',
  };

  if (isWatch) {
    const ctx = await esbuild.context({
      ...commonOpts,
      entryPoints: ['src/extension.ts'],
      outfile: 'dist/extension.js',
      external: ['vscode'],
    });
    await ctx.watch();
  } else {
    await esbuild.build({
      ...commonOpts,
      entryPoints: ['src/extension.ts'],
      outfile: 'dist/extension.js',
      external: ['vscode'],
    });
    await esbuild.build({
      ...commonOpts,
      entryPoints: ['src/mcp/server.ts'],
      outfile: 'dist/mcp-server.js',
    });
    await esbuild.build({
      ...commonOpts,
      entryPoints: ['src/mcp/cliAsk.ts'],
      outfile: 'dist/cli-ask.js',
    });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
