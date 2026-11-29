# M-11 · العقود والتحصيل

Contracts, installments, renewal reminders 90/60/30, aging, receipts.

Client 29/11: a contract starts as a request (`REQUESTED`: rent or sale, its data, attachments) from the salesperson;
Operations (`contracts: import`) uploads the written PDF and it becomes `ACTIVE` with the table `requestPlan` makes.

Pattern: copy `modules/leads` — `contracts.controller.ts` (HTTP + @Requires), `contracts.service.ts` (use cases, transactions, audit), `contracts.repository.ts` (Prisma only). Rules go in `packages/domain`, schemas in `packages/contracts`.
