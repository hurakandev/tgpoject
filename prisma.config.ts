import { defineConfig } from 'prisma/config';

// Prisma 7: строка подключения живёт в конфиге, а не в schema.prisma (ТЗ п. 2.1).
const url =
  process.env.DATABASE_URL ??
  `mysql://${process.env.DB_USER ?? 'clutch'}:${process.env.DB_PASSWORD ?? 'clutch'}@${
    process.env.DB_HOST ?? '127.0.0.1'
  }:${process.env.DB_PORT ?? '3306'}/${process.env.DB_NAME ?? 'clutch'}`;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url,
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL,
  },
});