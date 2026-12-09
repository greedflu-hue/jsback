// Solves the one chicken-and-egg gap in the self-register + admin-approve
// flow: the first admin has nobody to approve them. Sets role='admin' for
// an email directly against this app's own DB — bypassing UsersController
// entirely (which requires an existing admin's JWT, the thing we don't
// have yet). Run once per environment; ordinary role changes afterward
// should go through PATCH /users/:email/role instead.
//
// Only sets role here — the account still needs to exist and be active in
// the sibling auth/ service too. Its own `seed --admin` command (ported
// from jsw-kol-backend/auth's seed.py) creates the same default email
// below — run that first, then this with no args, and the two line up.
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';

const DEFAULT_EMAIL = 'admin@dashboard.local';

async function main() {
  const email = process.argv[2] ?? DEFAULT_EMAIL;

  const adapter = new PrismaPg({
    connectionString: process.env.DATABASE_URL!,
  });
  const prisma = new PrismaClient({ adapter });

  const user = await prisma.user.upsert({
    where: { email },
    update: { role: 'admin' },
    create: { email, fullName: email, role: 'admin' },
  });

  console.log(`${user.email} is now role=admin (id ${user.id}) in this app's DB.`);
  await prisma.$disconnect();
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
