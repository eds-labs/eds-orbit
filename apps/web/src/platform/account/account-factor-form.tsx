"use client";

import { useState } from "react";
import { Button } from "@/components/ui/primitives";
import { post } from "@/lib/api";
import { DataForm, str } from "@/platform/ui/form";

export function verifyAccountFactor(code: string, recovery: boolean) {
  return post(
    recovery
      ? "/auth/two-factor/verify-backup-code"
      : "/auth/two-factor/verify-totp",
    { code },
  );
}

export function AccountFactorForm({
  locale,
  pending,
  error,
  verify,
}: {
  locale: "de" | "en";
  pending: boolean;
  error?: string | null;
  verify: (code: string, recovery: boolean) => Promise<void>;
}) {
  const [recovery, setRecovery] = useState(false);
  const localize = (de: string, en: string) => (locale === "de" ? de : en);
  return (
    <>
      <DataForm
        key={String(recovery)}
        fields={[
          {
            name: "code",
            label: recovery
              ? localize("Wiederherstellungscode", "Recovery code")
              : localize(
                  "Code aus der Authenticator-App",
                  "Authenticator code",
                ),
            required: true,
          },
        ]}
        pending={pending}
        error={error}
        submitLabel={localize("Anmeldung bestätigen", "Verify sign-in")}
        onSubmit={(values) => verify(str(values, "code"), recovery)}
      />
      <Button
        variant="ghost"
        disabled={pending}
        onClick={() => setRecovery(!recovery)}
      >
        {recovery
          ? localize(
              "Authenticator-Code verwenden",
              "Use an authenticator code",
            )
          : localize("Wiederherstellungscode verwenden", "Use a recovery code")}
      </Button>
    </>
  );
}
