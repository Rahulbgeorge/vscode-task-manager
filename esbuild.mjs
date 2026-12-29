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

  const ctx = await esbuild.context({
    entryPoints: ['src/extension.ts'],
    bundle: true,
    format: 'cjs',
    minify: !isWatch,
    sourcemap: true,
    sourcesContent: false,
    platform: 'node',
    target: 'node20',
    outfile: 'dist/extension.js',
    external: ['vscode'],
    logLevel: 'info',
  });

  if (isWatch) {
    await ctx.watch();
  } else {
    await ctx.rebuild();
    await ctx.dispose();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
