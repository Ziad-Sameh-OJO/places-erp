"use client";
import type { ReactNode } from "react";
import { useMe } from "@/lib/me";
import AuthLayout from "@/app/(auth)/layout";
import { FirstPassword } from "@/app/(auth)/first-password";

/**
 * Client 17/12: an account still on the company's default password sees only «make your password» (the API refuses
 * everything else until then), on the sign-in page's look. Then the system opens as usual.
 */
export function OwnPasswordGate({ children }: { children: ReactNode }) {
  const { me } = useMe();
  if (me?.ownPasswordFirst) return <AuthLayout><FirstPassword name={me.name} email={me.email} /></AuthLayout>;
  return <>{children}</>;
}
