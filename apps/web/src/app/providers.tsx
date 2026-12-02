"use client";
import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ConfirmProvider, ToastProvider } from "@/components/ui";

/** One QueryClient per browser tab (not per render), shared by every feature; one toast and one «متأكد؟» for the whole app. */
export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } }));
  return <QueryClientProvider client={client}><ToastProvider><ConfirmProvider>{children}</ConfirmProvider></ToastProvider></QueryClientProvider>;
}
