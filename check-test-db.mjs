import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient({
  datasources: {
    db: {
      url: 'postgresql://postgres:postgres@localhost:5432/innowit_one_phase5_test?schema=public'
    }
  }
});

async function checkDb() {
  try {
    const result = await prisma.$queryRawUnsafe('SELECT current_database() as db, current_user as usr, current_schema() as schema');
    console.log('Connected to:', result);
    const tables = await prisma.$queryRawUnsafe("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'");
    console.log('Tables count:', tables.length);
    tables.forEach(t => console.log('  -', t.table_name));
  } catch (e) {
    console.error('Error:', e.message);
  } finally {
    await prisma.$disconnect();
  }
}

checkDb();