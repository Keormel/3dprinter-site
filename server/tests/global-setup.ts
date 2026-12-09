import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

/** Applies migrations to the dedicated test database before the suite runs. */
export default function setup(): void {
  const env = parseEnv(readFileSync('.env.test', 'utf8')) as Record<string, string>;
  execSync('npx prisma migrate deploy', { stdio: 'pipe', env: { ...process.env, ...env } });
}
