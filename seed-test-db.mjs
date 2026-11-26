import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: 'postgresql://postgres:postgres@localhost:5432/innowit_one_phase5_test?schema=public'
    }
  }
});

async function seedTestDb() {
  try {
    console.log('Seeding test database with accounting profile...');
    
    // Find the test organization
    const org = await prisma.organization.findFirst({
      where: { kraPin: 'P051234567X' }
    });
    
    if (!org) {
      console.log('Organization not found, skipping accounting profile seed');
      return;
    }
    
    console.log('Found organization:', org.id);
    
    // Find accounts
    const accounts = await prisma.account.findMany({
      where: { organizationId: org.id }
    });
    
    const accountMap = new Map(accounts.map(a => [a.accountNumber, a.id]));
    console.log('Accounts found:', Array.from(accountMap.entries()));
    
    // Create OrganizationAccountingProfile with account mappings
    // Using correct field names from Prisma schema
    const profile = await prisma.organizationAccountingProfile.upsert({
      where: { organizationId: org.id },
      update: {
        arControlAccountId: accountMap.get('1100'),
        apControlAccountId: accountMap.get('2000'),
        vatOutputAccountId: accountMap.get('2200'),
        vatInputAccountId: accountMap.get('1400'),
        whtPayableAccountId: accountMap.get('2300'),
        defaultRevenueAccountId: accountMap.get('4000'),
        defaultExpenseAccountId: accountMap.get('6000'),
        defaultCashAccountId: accountMap.get('1000'),
        retainedEarningsAccountId: accountMap.get('3100'),
      },
      create: {
        organizationId: org.id,
        arControlAccountId: accountMap.get('1100'),
        apControlAccountId: accountMap.get('2000'),
        vatOutputAccountId: accountMap.get('2200'),
        vatInputAccountId: accountMap.get('1400'),
        whtPayableAccountId: accountMap.get('2300'),
        defaultRevenueAccountId: accountMap.get('4000'),
        defaultExpenseAccountId: accountMap.get('6000'),
        defaultCashAccountId: accountMap.get('1000'),
        retainedEarningsAccountId: accountMap.get('3100'),
      },
    });
    
    console.log('Created/updated OrganizationAccountingProfile:', profile.id);
    
  } catch (e) {
    console.error('Error seeding test DB:', e.message);
    throw e;
  } finally {
    await prisma.$disconnect();
  }
}

seedTestDb();