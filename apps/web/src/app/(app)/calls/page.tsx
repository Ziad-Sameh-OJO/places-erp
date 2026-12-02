"use client";
import { Suspense } from "react";
import { CallsPage } from "@/features/calls/calls-page";

/** «الكولز» (client 2/12): the salespeople's calls; their TLs and Operations see them too. */
export default function Calls() {
  return <Suspense><CallsPage /></Suspense>;
}
