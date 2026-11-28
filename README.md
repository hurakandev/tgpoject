# API application

NestJS 12 ESM service implementing the CLUTCH.GG modular monolith API shell.

- Global route prefix: `/api/v1`
- Health: `/health/live`, `/health/ready`
- Development Swagger UI: `/api/docs`
- Primary and audit Prisma clients are generated separately from `prisma/app` and `prisma/audit`.

Before running the API, install dependencies and run `npm run prisma:generate` from this workspace. Both the application and isolated audit MySQL instances must be running. The readiness route also checks Redis, the configured S3 bucket, and ClamAV.
