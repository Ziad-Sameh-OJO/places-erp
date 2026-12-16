import { SetMetadata } from "@nestjs/common";
import type { Action, ModuleKey } from "@places/domain";

export const REQUIRES = "requires";
/**
 * Every business endpoint declares what it needs, e.g. @Requires("leads", "create"). No declaration = denied. A list of
 * modules opens it with any of them (client 14/12: the clients & owners page is «العملاء» or «الملاك»); the service
 * then narrows the data to what each permission covers, inside the query.
 */
export const Requires = (module: ModuleKey | readonly ModuleKey[], action: Action) => SetMetadata(REQUIRES, { module, action });
/** For what belongs to the person themself (my notifications, my password): a session is enough. Still explicit. */
export const SignedIn = () => SetMetadata(REQUIRES, "signed-in");

export const PART = "part";
/**
 * Client 16/12 (Nancy): the endpoint behind one part of a page (a tab, a section, a button) also needs that part open
 * for the person, on top of @Requires. Several keys = any of them (one endpoint behind two buttons).
 */
export const Part = (module: ModuleKey, ...keys: [string, ...string[]]) => SetMetadata(PART, { module, keys });
