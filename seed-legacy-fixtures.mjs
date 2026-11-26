import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: 'postgresql://postgres:postgres@localhost:5432/innowit_one_phase5_test?schema=public'
    }
  }
});

async function seedFixtures() {
  try {
    console.log('Seeding legacy integration test fixtures...');
    
    // Create the organization that legacy test expects
    const orgA = await prisma.organization.upsert({
      where: { kraPin: 'P051234567X' },
      update: { 
        legalName: 'Innowit Kenya Ltd', 
        tradeName: 'Innowit',
        vatNumber: 'VAT001'
      },
      create: { 
        legalName: 'Innowit Kenya Ltd', 
        tradeName: 'Innowit',
        kraPin: 'P051234567X',
        vatNumber: 'VAT001'
      },
    });
    console.log('Created orgA:', orgA.id);
    
    // Create HQ branch
    const branchA = await prisma.branch.upsert({
      where: { organizationId_branchCode: { organizationId: orgA.id, branchCode: '00' } },
      update: { name: 'Headquarters', isHq: true },
      create: { organizationId: orgA.id, branchCode: '00', name: 'Headquarters', isHq: true },
    });
    console.log('Created branchA:', branchA.id);
    
    // Create users with expected emails
    const passwordHash = await bcrypt.hash('DemoUser#2026', 12);
    
    const users = [
      { email: 'admin@innowit.ke', fullName: 'Admin User', role: 'ADMIN' },
      { email: 'finance@innowit.ke', fullName: 'Finance Manager', role: 'FINANCE_MANAGER' },
      { email: 'staff@innowit.ke', fullName: 'Staff User', role: 'EMPLOYEE' },
      { email: 'sales@innowit.ke', fullName: 'Sales Rep', role: 'SALES_REP' },
      { email: 'inventory@innowit.ke', fullName: 'Inventory Manager', role: 'INVENTORY_MANAGER' },
      { email: 'accountant@innowit.ke', fullName: 'Accountant', role: 'ACCOUNTANT' },
    ];
    
    for (const u of users) {
      await prisma.user.upsert({
        where: { email: u.email },
        update: { organizationId: orgA.id, branchId: branchA.id, fullName: u.fullName, role: u.role, isActive: true, passwordHash },
        create: { organizationId: orgA.id, branchId: branchA.id, email: u.email, passwordHash, fullName: u.fullName, role: u.role, isActive: true },
      });
      console.log('Created user:', u.email);
    }
    
    // Create GL accounts needed by tests
    const accounts = [
      { accountNumber: '1000', name: 'Cash', type: 'ASSET' },
      { accountNumber: '1100', name: 'Accounts Receivable', type: 'ASSET' },
      { accountNumber: '3000', name: 'Capital', type: 'EQUITY' },
      { accountNumber: '4000', name: 'Revenue', type: 'REVENUE' },
      { accountNumber: '2200', name: 'VAT Payable', type: 'LIABILITY' },
    ];
    
    for (const a of accounts) {
      await prisma.account.upsert({
        where: { organizationId_accountNumber: { organizationId: orgA.id, accountNumber: a.accountNumber } },
        update: { name: a.name, type: a.type },
        create: { organizationId: orgA.id, ...a },
      });
      console.log('Created account:', a.accountNumber);
    }
    
    // Create test customer and product
    const customer = await prisma.customer.upsert({
      where: { organizationId_customerCode: { organizationId: orgA.id, customerCode: 'AUD-CUST-001' } },
      update: { name: 'Audit Test Customer', branchId: branchA.id, creditLimit: 100000 },
      create: { organizationId: orgA.id, branchId: branchA.id, customerCode: 'AUD-CUST-001', name: 'Audit Test Customer', creditLimit: 100000 },
    });
    console.log('Created customer:', customer.id);
    
    const product = await prisma.product.upsert({
      where: { organizationId_sku: { organizationId: orgA.id, sku: 'AUD-SKU-001' } },
      update: { name: 'Audit Test Product', costPrice: 100, sellingPrice: 150 },
      create: { organizationId: orgA.id, sku: 'AUD-SKU-001', name: 'Audit Test Product', costPrice: 100, sellingPrice: 150, uom: 'PCS' },
    });
    console.log('Created product:', product.id);
    
    console.log('All legacy fixtures seeded successfully!');
    
  } catch (e) {
    console.error('Error seeding fixtures:', e.message);
    throw e;
  } finally {
    await prisma.$disconnect();
  }
}

seedFixtures();