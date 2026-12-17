"use client";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { api } from "@/lib/api";
import { Field } from "@/components/ui";
import { AuthForm, str } from "./form";

/**
 * Client 17/12: the first sign-in on the company's default password. He just signed in with it, so only his own
 * password is asked (twice); the default one can't be kept. Then the system opens on the page he asked for.
 */
export function FirstPassword({ name, email }: { name: string; email: string }) {
  const t = useTranslations("auth.first");
  const tAuth = useTranslations("auth");
  const qc = useQueryClient();
  return (
    <>
      <h1>{t("title")}</h1>
      <p className="hint">{t("hint", { name })}</p>
      <p className="hint" dir="ltr">{email}</p>
      <AuthForm onSubmit={async (f) => {
        if (str(f, "pw") !== str(f, "pw2")) throw new Error(t("mismatch"));
        await api.post("/auth/password/first", { next: str(f, "pw") });
        await qc.invalidateQueries();
      }}>
        <Field label={t("password")} req><input name="pw" type="password" autoComplete="new-password" required minLength={10} autoFocus /></Field>
        <Field label={t("confirm")} req><input name="pw2" type="password" autoComplete="new-password" required /></Field>
        <p className="hint">{tAuth("pwHint")}</p>
        <button className="btn">{t("save")}</button>
        <button type="button" className="btn ghost" onClick={async () => { await api.post("/auth/logout", {}).catch(() => {}); window.location.href = "/login"; }}>{t("signOut")}</button>
      </AuthForm>
    </>
  );
}
