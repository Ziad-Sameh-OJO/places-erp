import { SetMetadata } from "@nestjs/common";
export const IS_PUBLIC = "isPublic";
/** Marks an endpoint that works without signing in (login, activation, forgot password). Everything else is closed by default. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const BEFORE_OWN_PASSWORD = "beforeOwnPassword";
/**
 * Client 17/12: an account still on the company's default password reaches only these (who am I, make my password,
 * sign out) until it makes its own. Everything else answers 403.
 */
export const BeforeOwnPassword = () => SetMetadata(BEFORE_OWN_PASSWORD, true);
