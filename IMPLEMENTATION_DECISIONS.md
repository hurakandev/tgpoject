# CLUTCH.GG v2.0 — implementation decisions

This file records implementation-level choices that do not change product rules in the approved specification.

| Area | Choice | Why |
|---|---|---|
| Backend framework | NestJS 12 | Clear module boundaries, dependency injection, guards, WebSocket gateways, OpenAPI integration for the Modular Monolith |
| Node runtime | Node.js 22.12+ (22 LTS line) | Meets Prisma ORM 7 and NestJS 12 runtime requirements |
| API HTTP adapter | NestJS Express adapter | Conventional NestJS HTTP integration; can be revisited only if measured performance requires it |
| Package manager | npm workspaces | Available by default with Node.js; keeps monorepo setup straightforward |
| Frontend bundler | Vite | Small, standard React + TypeScript development/build setup |

The following remain requirements from the v2.0 specification and are not optional implementation preferences: MySQL 8.4 LTS, Prisma ORM 7, Redis 7+, BullMQ, Socket.IO Redis Adapter, S3-compatible object storage, ClamAV, separate Python Telegram Bot, REST API `/api/v1/`, and isolated `clutch_audit_ledger` database.
