"use client";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/components/ui";

/**
 * client 2/12 «الفلوس تبقى مخفية وانت تظهرها براحتك»: every amount on the dashboards shows «••••» until the eye is
 * pressed. A screen mask only: the API still sends the numbers (privacy from whoever looks at the screen, not security).
 * Outside a dashboard (no provider) money shows as always.
 */
const Shown = createContext(true);
export const MoneyShown = Shown.Provider;
/** The money text as is, or «••••» while hidden. */
export function useMoneyMask() {
  const shown = useContext(Shown);
  return (text: string) => (shown ? text : "••••");
}

/** Remembered in this tab only: hidden again on every new sign-in (freshLanding forgets it with the landing). */
export const MONEY_SHOWN_KEY = "places.money";

/** The page's choice: hidden by default; read after mounting so the server's HTML (hidden) matches the first paint. */
export function useMoneyShown(): [boolean, (v: boolean) => void] {
  const [shown, setShown] = useState(false);
  useEffect(() => { try { setShown(sessionStorage.getItem(MONEY_SHOWN_KEY) === "1"); } catch { /* storage blocked: stays hidden */ } }, []);
  const set = (v: boolean) => {
    setShown(v);
    try { if (v) sessionStorage.setItem(MONEY_SHOWN_KEY, "1"); else sessionStorage.removeItem(MONEY_SHOWN_KEY); } catch { /* storage blocked: this page only */ }
  };
  return [shown, set];
}

/** The eye: «اظهر الفلوس» / «خبّي الفلوس»; `one` = the small one on a card, for that card only. */
export function MoneyEye({ shown, onChange, one = false }: { shown: boolean; onChange: (v: boolean) => void; one?: boolean }) {
  const t = useTranslations("dashboard.ahmed.eye");
  const label = t(one ? (shown ? "hideOne" : "showOne") : shown ? "hide" : "show");
  return (
    <button type="button" className={one ? "money-eye" : "btn ghost sm"} aria-pressed={shown} onClick={() => onChange(!shown)} title={label} aria-label={one ? label : undefined}>
      <Icon name="eye" />{!one && label}
    </button>
  );
}

/** A money card with its own small eye: the page's choice, or shown here alone. */
export function MoneyCell({ children }: { children: ReactNode }) {
  const page = useContext(Shown);
  const [own, setOwn] = useState(false);
  return <MoneyShown value={page || own}>{children}{!page && <MoneyEye shown={own} onChange={setOwn} one />}</MoneyShown>;
}
