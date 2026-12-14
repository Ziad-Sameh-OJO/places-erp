"use client";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Card, Note, useAction } from "@/components/ui";
import { useTranslations } from "next-intl";
import { chime, setSound, soundOn } from "@/lib/chime";

type State = "loading" | "unsupported" | "off-server" | "blocked" | "on" | "off";

/** The VAPID public key as the browser wants it (base64url → bytes). */
function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

const supported = () => typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/** This device's push subscription, if push was turned on here. */
export async function pushSubscription(): Promise<PushSubscription | null> {
  if (!supported()) return null;
  return (await (await navigator.serviceWorker.getRegistration("/sw.js"))?.pushManager.getSubscription()) ?? null;
}

/**
 * «حسابي» · M-14 (51): turn push notifications on for this phone / computer. Each device is turned on by itself;
 * the events and channels come from «قواعد الإشعارات».
 */
export function PushCard() {
  const t = useTranslations("notifications.push");
  const run = useAction();
  const key = useQuery({ queryKey: ["push-key"], queryFn: () => api.get<{ publicKey: string | null }>("/notifications/push/key"), staleTime: Infinity });
  const [state, setState] = useState<State>("loading");

  useEffect(() => {
    if (!supported()) return setState("unsupported");
    if (!key.data) return;
    if (!key.data.publicKey) return setState("off-server");
    if (Notification.permission === "denied") return setState("blocked");
    void navigator.serviceWorker.register("/sw.js")
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => setState(sub ? "on" : "off"));
  }, [key.data]);

  const turnOn = () => run(async () => {
    if ((await Notification.requestPermission()) !== "granted") { setState("blocked"); throw new Error(t("denied")); }
    const reg = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key.data!.publicKey!) });
    await api.post("/notifications/push/subscriptions", sub.toJSON());
    setState("on");
  }, t("turnedOn"));

  const turnOff = () => run(async () => {
    const sub = await pushSubscription();
    if (sub) {
      await api.del("/notifications/push/subscriptions", { endpoint: sub.endpoint });
      await sub.unsubscribe();
    }
    setState("off");
  }, t("turnedOff"));

  const test = () => run(async () => {
    const r = await api.post<{ devices: number; sent: number }>("/notifications/push/test");
    if (!r.sent) throw new Error(t("testFailed"));
  }, t("testSent"));

  return (
    <Card title={t("title")} icon="bell" sub={t("sub")} extra={<SoundToggle />}>
      {state === "unsupported" && <Note kind="warn">{t("unsupported")}</Note>}
      {state === "off-server" && <Note>{t("offServer")}</Note>}
      {state === "blocked" && <Note kind="warn">{t("blocked")}</Note>}
      {state === "off" && <button className="btn" onClick={() => void turnOn()}>{t("turnOn")}</button>}
      {state === "on" && (
        <div className="row">
          <button className="btn ghost sm" onClick={() => void test()}>{t("test")}</button>
          <button className="btn ghost sm" onClick={() => void turnOff()}>{t("turnOff")}</button>
        </div>
      )}
    </Card>
  );
}

/** client 14/12: the chime for a new notification while the system is open (on by default; per device). */
function SoundToggle() {
  const t = useTranslations("notifications.push");
  const [on, setOn] = useState(true);
  useEffect(() => setOn(soundOn()), []);
  return (
    <label className="tog"><input type="checkbox" checked={on} onChange={(e) => { setSound(e.target.checked); setOn(e.target.checked); if (e.target.checked) chime(); }} /><span>{t("sound")}</span></label>
  );
}

/**
 * client 14/12 «النوتيفيكيشن بتوصل على الموبايل ذات نفسه»: on the home page, until this device has notifications
 * on, a line that turns them on here (phone or laptop); on an iPhone it says to add the system to the Home Screen first.
 */
export function PushPrompt() {
  const t = useTranslations("notifications.push");
  const run = useAction();
  const key = useQuery({ queryKey: ["push-key"], queryFn: () => api.get<{ publicKey: string | null }>("/notifications/push/key"), staleTime: Infinity });
  const [state, setState] = useState<State | "hidden">("loading");
  useEffect(() => {
    if (window.localStorage.getItem("places.push-prompt") === "no") return setState("hidden");
    if (!supported()) return setState(/iPhone|iPad/.test(navigator.userAgent) ? "unsupported" : "hidden");
    if (!key.data?.publicKey || Notification.permission === "denied") return setState("hidden");
    void navigator.serviceWorker.register("/sw.js").then((reg) => reg.pushManager.getSubscription()).then((sub) => setState(sub ? "on" : "off"));
  }, [key.data]);
  if (state !== "off" && state !== "unsupported") return null;
  const later = () => { window.localStorage.setItem("places.push-prompt", "no"); setState("hidden"); };
  const turnOn = () => run(async () => {
    if ((await Notification.requestPermission()) !== "granted") { setState("hidden"); throw new Error(t("denied")); }
    const reg = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key.data!.publicKey!) });
    await api.post("/notifications/push/subscriptions", sub.toJSON());
    setState("on");
  }, t("turnedOn"));
  return (
    <Note>
      <span className="row" style={{ flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <span>{state === "unsupported" ? t("promptIphone") : t("prompt")}</span>
        {state === "off" && <button className="btn sm" onClick={() => void turnOn()}>{t("turnOn")}</button>}
        <button className="btn ghost sm" onClick={later}>{t("later")}</button>
      </span>
    </Note>
  );
}
