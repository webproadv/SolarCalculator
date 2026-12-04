import { SignIn } from "@clerk/nextjs";

import Logo from "../../Logo";

export const metadata = { title: "Accedi — 3G Trade" };

export default function SignInPage() {
  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", gap: 24, alignItems: "center", justifyContent: "center", padding: 24 }}>
      <Logo className="logo-login" />
      <SignIn />
    </div>
  );
}
