import { redirect } from "next/navigation";

/** Client 14/12 (Nancy): «Contracts & collection» is cancelled; its old links land on the home page. */
export default function ContractsPage() {
  redirect("/");
}
