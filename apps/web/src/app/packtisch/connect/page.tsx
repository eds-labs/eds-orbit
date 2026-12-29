import type { Metadata } from "next";
import { PacktischSignIn } from "@/platform/connect/packtisch-sign-in";

export const metadata: Metadata = {
  title: "Orbit Packtisch",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default function PacktischConnectPage() {
  return <PacktischSignIn />;
}
