import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  console.log('Starting database seed...');

  const packageDefinitions = [
    {
      name: 'Basic Coins Pack',
      description: '1000 in-game coins',
      price: 0.99,
      props_id: 'coins_1000',
      count: 1000,
      package_type: 'currency'
    },
    {
      name: 'Premium Coins Pack',
      description: '5000 in-game coins',
      price: 4.99,
      props_id: 'coins_5000',
      count: 5000,
      package_type: 'currency'
    },
    {
      name: 'Ultimate Coins Pack',
      description: '10000 in-game coins',
      price: 9.99,
      props_id: 'coins_10000',
      count: 10000,
      package_type: 'currency'
    }
  ];

  const packages = [];
  for (const data of packageDefinitions) {
    const existing = await prisma.package.findFirst({ where: { props_id: data.props_id } });
    packages.push(existing || await prisma.package.create({ data }));
  }

  const vipDefinitions = [
    {
      name: 'VIP - 1 Month',
      price: 9.99,
      duration: 30,
      benefits: 'Priority access, exclusive skins, monthly bonus coins'
    },
    {
      name: 'VIP - 3 Months',
      price: 24.99,
      duration: 90,
      benefits: 'Priority access, exclusive skins, 3x monthly bonus coins'
    },
    {
      name: 'VIP - 1 Year',
      price: 79.99,
      duration: 365,
      benefits: 'All VIP benefits plus 5x monthly bonus coins and exclusive events'
    }
  ];

  const vipPackages = [];
  for (const data of vipDefinitions) {
    const existing = await prisma.vIPPackage.findFirst({ where: { name: data.name } });
    vipPackages.push(existing || await prisma.vIPPackage.create({ data }));
  }

  const users = await prisma.user.findMany({ select: { id: true } });
  if (users.length > 0) {
    await prisma.userBalance.createMany({
      data: users.map((user) => ({ user_id: user.id })),
      skipDuplicates: true
    });
  }

  console.log(`Created ${packages.length} packages`);
  console.log(`Created ${vipPackages.length} VIP packages`);
  console.log('Database seed completed!');
}

main()
  .catch((e) => {
    console.error('Error seeding database:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
