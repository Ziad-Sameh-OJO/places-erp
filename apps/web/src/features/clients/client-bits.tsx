import type { ClientKind } from "@places/domain";
import { useTranslations } from "next-intl";
import { Chip } from "@/components/ui";
import { useMe } from "@/lib/me";

/** «عميل» / «مالك»; «الاتنين» shows both. A kind, not a status, so no colour (client, 17 Nov: the demo's red «عميل» read as an error). */
const KIND_CHIPS: Record<ClientKind, ("client" | "owner")[]> = { client: ["client"], owner: ["owner"], both: ["client", "owner"] };
export function KindChips({ kind }: { kind: ClientKind }) {
  const t = useTranslations("clients.kind");
  return <>{KIND_CHIPS[kind].map((k) => <Chip key={k}>{t(k)}</Chip>)}</>;
}

/**
 * Client 16/12 (Nancy): a part of the page on the file's side — «العملاء» for a client's file, «الملاك» for an owner's,
 * either for «الاتنين» (same keys on both; the API checks the same rule).
 */
export function useSide(kind: ClientKind) {
  const { part } = useMe();
  return (key: string) => (kind !== "owner" && part("clients", key)) || (kind !== "client" && part("owners", key));
}
