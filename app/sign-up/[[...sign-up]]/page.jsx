import { SignUp } from "@clerk/nextjs";

import Logo from "../../Logo";

export const metadata = { title: "Registrati — 3G Trade" };

export default function SignUpPage() {
  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", gap: 24, alignItems: "center", justifyContent: "center", padding: 24 }}>
      <Logo className="logo-login" />
      <SignUp />
    </div>
  );
}
