import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from "@nestjs/common";
import type { ZodError } from "zod";

/** One error shape for the whole API; internal details are logged, never sent to the browser. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly log = new Logger("HTTP");

  catch(err: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse();
    if (isZodError(err)) return res.status(HttpStatus.BAD_REQUEST).json({ error: "validation", issues: err.issues });
    if (err instanceof HttpException) return res.status(err.getStatus()).json({ error: err.message });
    // the request and the whole stack: a bare `error(err)` prints only «TypeError: …» with no place to start from
    const req = host.switchToHttp().getRequest<{ method?: string; originalUrl?: string }>();
    this.log.error(`${req.method ?? ""} ${req.originalUrl ?? ""} · ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
    return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ error: "internal" });
  }
}

/** By name, not instanceof: the API (CommonJS) and @places/contracts (ESM) load two copies of zod's classes. */
const isZodError = (e: unknown): e is ZodError => e instanceof Error && e.name === "ZodError" && "issues" in e;
