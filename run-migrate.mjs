import { execSync } from 'child_process';

const env = {
  ...process.env,
  DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/innowit_one_phase5_test?schema=public'
};

try {
  console.log('Running prisma migrate deploy on test database...');
  const output = execSync('npx prisma migrate deploy', { 
    env,
    cwd: 'C:\\Users\\thee-keem\\Projects\\Innowit-one-workspace',
    stdio: 'inherit'
  });
  console.log('Migration completed');
} catch (e) {
  console.error('Migration failed:', e.message);
  process.exit(1);
}