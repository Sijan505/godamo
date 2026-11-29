/**
 * Creates a company (tenant) with its owner login and a first godown, for a
 * fresh database. Asks for everything in the terminal; the password is hidden.
 *
 *   node --env-file=.env.production.local scripts/create-company.js
 *
 * The env file only needs DATABASE_URL (e.g. from `vercel env pull`).
 */
import bcrypt from 'bcrypt';
import readline from 'node:readline';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, UserRole } from '../src/generated/prisma/index.js';

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set. Run with --env-file=<file containing DATABASE_URL>.');
  process.exit(1);
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
const ask = (q) => new Promise((resolve) => rl.question(q, (a) => resolve(a.trim())));

/** Reads a line without echoing it. */
function askHidden(q) {
  return new Promise((resolve) => {
    const write = rl._writeToOutput;
    rl._writeToOutput = (s) => {
      if (s.startsWith(q)) write.call(rl, q);
      else if (!s.includes('\n') && !s.includes('\r')) write.call(rl, '*'.repeat(s.length));
      else write.call(rl, s);
    };
    rl.question(q, (a) => {
      rl._writeToOutput = write;
      process.stdout.write('\n');
      resolve(a);
    });
  });
}

async function askUntil(q, ok, message, hidden = false) {
  for (;;) {
    const a = hidden ? await askHidden(q) : await ask(q);
    if (ok(a)) return a;
    console.log(`  ${message}`);
  }
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

try {
  console.log('\nCreate a Godamo company and its owner login\n');
  const code = (await askUntil('Company code (used at login, 2-20 letters/digits, e.g. SHRESTHA): ', (a) => /^[A-Za-z0-9]{2,20}$/.test(a), 'Use 2-20 letters or digits.')).toUpperCase();
  if (await prisma.tenant.findUnique({ where: { code } })) throw new Error(`Company code ${code} is already taken.`);
  const name = await askUntil('Company name: ', (a) => a.length >= 2, 'Enter the company name.');
  const address = await ask('Company address (optional): ');
  const phone = await ask('Company phone (optional): ');
  const ownerName = await askUntil('Owner full name: ', (a) => a.length >= 2, 'Enter at least 2 characters.');
  const ownerPhone = await askUntil('Owner mobile (login, 10 digits starting 97/98): ', (a) => /^9[78]\d{8}$/.test(a), 'Must be 10 digits starting with 97 or 98.');
  let password;
  for (;;) {
    password = await askUntil('Owner password (8-72 characters): ', (a) => a.length >= 8 && a.length <= 72, 'Use 8 to 72 characters.', true);
    if ((await askHidden('Repeat password: ')) === password) break;
    console.log('  Passwords do not match, try again.');
  }
  const godown = (await ask('First godown name [Main Godown]: ')) || 'Main Godown';

  const passwordHash = await bcrypt.hash(password, 10);
  await prisma.$transaction(async (tx) => {
    const tenant = await tx.tenant.create({ data: { code, name, address: address || null, phone: phone || null } });
    await tx.user.create({ data: { tenantId: tenant.id, name: ownerName, phone: ownerPhone, passwordHash, role: UserRole.OWNER } });
    await tx.godown.create({ data: { tenantId: tenant.id, name: godown } });
  });
  console.log(`\nDone. Log in with company code ${code}, mobile ${ownerPhone} and your password.\n`);
} catch (e) {
  console.error(`\nFailed: ${e.message}\n`);
  process.exitCode = 1;
} finally {
  rl.close();
  await prisma.$disconnect();
}
