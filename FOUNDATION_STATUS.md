# Stage 1 — Foundation & Infrastructure status

## Scaffolded in this starter

- npm workspace monorepo (`apps/api`, `apps/web`)
- NestJS 12 / Node.js TypeScript API shell
- React + TypeScript + Vite shell
- MySQL application and isolated audit MySQL services in local Compose
- Prisma ORM 7 schemas and separate Prisma configs for app and audit databases
- Redis service and BullMQ outbox queue foundation
- Socket.IO Redis adapter foundation
- S3-compatible MinIO service and S3 client foundation
- ClamAV service and connectivity check
- REST prefix `/api/v1`, request IDs, standard API error JSON
- OpenAPI 3.1 source document and development Swagger UI
- Python Telegram Bot service boundary

## Not yet complete (do not treat as production-ready)

- Dependency installation and committed npm lockfile
- First reviewed migrations and migration execution against both MySQL instances
- Outbox worker and delivery/retry implementation
- Full Socket.IO gateway/event contracts and Redis adapter integration tests
- S3 bucket provisioning, private/public bucket policies, presigned URL authorization
- ClamAV file streaming/scanning pipeline; image normalization and EXIF stripping
- Full OpenAPI endpoint documentation and production RBAC guard `apidocs.view`
- CI checks with successful dependency install/build/test run
- Production container hardening, secrets management, CDN/WAF and private networking
- Encrypted MySQL full backups, Binary Log archiving, PITR, dual backup storage and restore drills

## Validation limitation

The package registry was unreachable from the build environment during scaffold creation, so dependencies could not be installed and TypeScript compilation could not be run here. The source and configuration files are supplied, but the scaffold must pass `npm install`, Prisma generation, build, and integration checks in a network-enabled development environment before it is considered build-verified.
