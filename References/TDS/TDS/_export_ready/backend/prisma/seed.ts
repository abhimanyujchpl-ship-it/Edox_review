import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaClient, CompanyRole, UploadSourceType, UploadStatus } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const email = "admin@demo.local";
  const password = "Admin@12345";
  const passwordHash = await bcrypt.hash(password, 12);

  // Create or update user
  const user = await prisma.user.upsert({
    where: { email },
    update: {},
    create: { email, name: "Demo Admin", passwordHash }
  });

  // Create workspace
  const workspace = await prisma.workspace.upsert({
    where: { name: "Demo Workspace" },
    update: {},
    create: { name: "Demo Workspace" }
  });

  // Create company under workspace
  const company = await prisma.company.upsert({
    where: { workspaceId_name: { workspaceId: workspace.id, name: "Demo Company Pvt Ltd" } },
    update: {},
    create: { 
      workspaceId: workspace.id,
      name: "Demo Company Pvt Ltd"
    }
  });

  // Create membership
  await prisma.companyMembership.upsert({
    where: { userId_workspaceId_companyId: { userId: user.id, workspaceId: workspace.id, companyId: company.id } },
    update: {},
    create: { 
      userId: user.id, 
      workspaceId: workspace.id,
      companyId: company.id, 
      role: CompanyRole.ADMIN 
    }
  });

  // Seed a placeholder upload batch so UI has something to show if needed
  try {
    await prisma.uploadBatch.create({
      data: {
        companyId: company.id,
        userId: user.id,
        sourceType: UploadSourceType.BOOKS,
        filename: "seed",
        status: UploadStatus.COMPLETED,
        rowsTotal: 0,
        rowsInserted: 0
      }
    });
  } catch (e) {
    // Ignore if already exists
  }

  console.log("✅ Seed completed successfully!");
  console.log(`   User: ${email}`);
  console.log(`   Password: ${password}`);
  console.log(`   Workspace: ${workspace.name}`);
  console.log(`   Company: ${company.name}`);
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });

