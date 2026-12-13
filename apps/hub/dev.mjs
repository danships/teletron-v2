import { execSync } from 'node:child_process';

execSync('pnpm exec tsc -b', { stdio: 'inherit' });
await import('./src/index.ts');
