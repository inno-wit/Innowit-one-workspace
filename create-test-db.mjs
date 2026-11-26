import { PrismaClient } from '@prisma/client';

// Connect to postgres database to create test database
const prisma = new PrismaClient({
  datasources: {
    db: {
      url: 'postgresql://postgres:postgres@localhost:5432/postgres?schema=public'
    }
  }
});

async function createTestDb() {
  try {
    // Check if test database exists
    const result = await prisma.$queryRawUnsafe("SELECT 1 FROM pg_database WHERE datname = 'innowit_one_phase5_test'");
    if (result.length === 0) {
      console.log('Creating test database: innowit_one_phase5_test');
      await prisma.$executeRawUnsafe('CREATE DATABASE "innowit_one_phase5_test"');
      console.log('Test database created successfully');
    } else {
      console.log('Test database already exists');
    }
    
    // Verify we can connect to it
    await prisma.$disconnect();
    
    const testPrisma = new PrismaClient({
      datasources: {
        db: {
          url: 'postgresql://postgres:postgres@localhost:5432/innowit_one_phase5_test?schema=public'
        }
      }
    });
    
    const tables = await testPrisma.$queryRawUnsafe("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'");
    console.log('Tables in test DB:', tables.length);
    
    await testPrisma.$disconnect();
  } catch (e) {
    console.error('Error:', e.message);
  }
}

createTestDb();