"use client";

import { useEffect, useState } from "react";
import { Alert, Loading } from "@/components/ui/primitives";
import { api, ApiError, post, useMutation } from "@/lib/api";
import {
  DataForm,
  str,
  type FormField,
  type FormValues,
} from "@/platform/ui/form";

type Step = "loading" | "sign-in" | "enroll" | "verify" | "unavailable";
type Enrollment = { totpURI: string; backupCodes: string[] };
type Status = { enrolled: boolean; verified: boolean };

const mfa = "/auth/two-factor";

export function PacktischSignIn() {
  const [step, setStep] = useState<Step>("loading");
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [de, setDe] = useState(true);
  const mutation = useMutation();

  function continueAuthorization() {
    window.location.replace(
      `/api/packtisch-auth/oauth2/authorize${window.location.search}`,
    );
  }

  async function loadStatus() {
    try {
      const status = await api<Status>("/packtisch-auth/mfa");
      if (status.verified) continueAuthorization();
      else setStep(status.enrolled ? "verify" : "enroll");
    } catch (error) {
      setStep(
        error instanceof ApiError && error.status === 401
          ? "sign-in"
          : "unavailable",
      );
    }
  }

  useEffect(() => {
    setDe(navigator.language.startsWith("de"));
    void loadStatus();
  }, []);

  const labels = {
    heading: de ? "Beim Packtisch anmelden" : "Sign in to Packtisch",
    verifying: de ? "Anmeldung wird geprüft" : "Checking sign-in",
    password: de ? "Passwort" : "Password",
    code: de ? "Code aus der Authenticator-App" : "Authenticator code",
  };
  if (step === "loading") return <Loading label={labels.verifying} />;

  function submit(
    fields: FormField[],
    label: string,
    handler: (values: FormValues) => Promise<void>,
  ) {
    return (
      <DataForm
        fields={fields}
        submitLabel={label}
        pending={mutation.pending}
        error={mutation.error}
        onSubmit={async (values) => {
          await mutation.run(() => handler(values));
        }}
      />
    );
  }

  const password: FormField = {
    name: "password",
    label: labels.password,
    required: true,
    type: "password",
  };
  const verify = submit(
    [{ name: "code", label: labels.code, required: true }],
    de ? "Anmeldung bestätigen" : "Confirm sign-in",
    async (values) => {
      await post(`${mfa}/verify-totp`, { code: str(values, "code") });
      setEnrollment(null);
      continueAuthorization();
    },
  );

  return (
    <main className="picker">
      <h1>{labels.heading}</h1>
      {step === "unavailable" && (
        <Alert kind="error">
          {de
            ? "Die Anmeldung ist für dieses Konto oder diese Installation nicht verfügbar."
            : "Sign-in is unavailable for this account or installation."}
        </Alert>
      )}
      {step === "sign-in" &&
        submit(
          [
            { name: "email", label: "Email", type: "email", required: true },
            password,
          ],
          de ? "Anmelden" : "Sign in",
          async (values) => {
            const response = await post<{ twoFactorRedirect?: boolean }>(
              "/auth/sign-in/email",
              {
                email: str(values, "email"),
                password: str(values, "password"),
              },
            );
            if (response.twoFactorRedirect) setStep("verify");
            else await loadStatus();
          },
        )}
      {step === "enroll" && !enrollment && (
        <>
          <p>
            {de
              ? "Richte mit deinem Orbit-Passwort einen zweiten Faktor ein."
              : "Use your Orbit password to set up a second factor."}
          </p>
          {submit(
            [password],
            de ? "Zweiten Faktor einrichten" : "Set up a second factor",
            async (values) => {
              const result = await post<Enrollment>(`${mfa}/enable`, {
                password: str(values, "password"),
              });
              setEnrollment(result);
            },
          )}
        </>
      )}
      {enrollment && (
        <>
          <p>
            {de
              ? "Öffne den Einrichtungsschlüssel in deiner Authenticator-App und bewahre die Wiederherstellungscodes sicher auf."
              : "Open the setup key in your authenticator and save the recovery codes securely."}
          </p>
          <p>{new URL(enrollment.totpURI).searchParams.get("secret")}</p>
          <ul>
            {enrollment.backupCodes.map((code) => (
              <li key={code}>{code}</li>
            ))}
          </ul>
        </>
      )}
      {(step === "verify" || enrollment) && verify}
    </main>
  );
}
