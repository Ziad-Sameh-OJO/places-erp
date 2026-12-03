import { AsyncLocalStorage } from "node:async_hooks";
import { Logger } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";

interface Later { items: string[]; run: (items: string[]) => Promise<unknown> }

/**
 * Where the current request comes from, so every audit record gets its device and IP (M-09 2.1 step 5)
 * without each service passing them down. Empty outside a request (worker jobs, the seed).
 */
export const requestContext = new AsyncLocalStorage<{ ip: string | undefined; userAgent: string | undefined; later?: Map<string, Later> }>();

/**
 * Collects `item` under `key` and runs `run` once with all of them after the response went out — i.e. after the
 * request's transactions committed or rolled back, so `run` must re-read what is really there. False outside a request.
 */
export function afterResponse(key: string, item: string, run: (items: string[]) => Promise<unknown>): boolean {
  const later = requestContext.getStore()?.later;
  if (!later) return false;
  const l = later.get(key);
  if (l) l.items.push(item);
  else later.set(key, { items: [item], run });
  return true;
}

export function requestContextMiddleware(req: Request, res: Response, next: NextFunction) {
  const later = new Map<string, Later>();
  res.on("finish", () => { for (const l of later.values()) void l.run(l.items).catch((e: unknown) => new Logger("afterResponse").error(e)); });
  requestContext.run({ ip: req.ip, userAgent: req.get("user-agent")?.slice(0, 400), later }, next);
}
