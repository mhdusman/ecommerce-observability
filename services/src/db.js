const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient({
  log: process.env.PRISMA_LOG === "true" ? ["warn", "error"] : ["error"],
});
module.exports = prisma;
