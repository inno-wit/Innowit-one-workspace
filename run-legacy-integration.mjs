import { execSync } from 'child_process';

const env = {
  ...process.env,
  DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/innowit_one_phase5_test?schema=public',
  NODE_ENV: 'test',
  JWT_SECRET: 'test-secret-key-for-testing-only-must-be-32-chars-long-enough'
};

try {
  console.log('Running legacy integration test on test database...');
  const output = execSync('npx tsx server/tests/integration.ts', { 
    env,
    cwd: 'C:\\Users\\thee-keem\\Projects\\Innowit-one-workspace',
    stdio: 'inherit',
    timeout: 300000
  });
  console.log('Legacy integration test completed');
} catch (e) {
  console.error('Legacy integration test failed:', e.message);
  if (e.stdout) console.log('STDOUT:', e.stdout.toString());
  if (e.stderr) console.log('STDERR:', e.stderr.toString());
  process.exit(1);
}