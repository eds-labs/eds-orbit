"use client";

import { useEffect, useMemo, useState } from "react";
import qrcode from "qrcode-generator";
import styles from "./packtisch-sign-in.module.css";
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
    [
      {
        name: "code",
        label: labels.code,
        required: true,
        maxLength: 6,
        pattern: "[0-9]{6}",
        inputMode: "numeric",
        autoComplete: "one-time-code",
      },
    ],
    de ? "Anmeldung bestätigen" : "Confirm sign-in",
    async (values) => {
      await post(`${mfa}/verify-totp`, { code: str(values, "code") });
      setEnrollment(null);
      continueAuthorization();
    },
  );

  return (
    <main className={`picker ${styles.page}`}>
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
      {enrollment && <AuthenticatorSetup enrollment={enrollment} de={de} />}
      {(step === "verify" || enrollment) && verify}
    </main>
  );
}

function AuthenticatorSetup({
  enrollment,
  de,
}: {
  enrollment: Enrollment;
  de: boolean;
}) {
  const { size, path, secret } = useMemo(() => {
    const url = new URL(enrollment.totpURI);
    const qr = qrcode(0, "M");
    qr.addData(enrollment.totpURI);
    qr.make();
    const count = qr.getModuleCount();
    const modules: string[] = [];
    for (let row = 0; row < count; row++) {
      for (let column = 0; column < count; column++) {
        if (qr.isDark(row, column))
          modules.push(`M${column + 4} ${row + 4}h1v1h-1z`);
      }
    }
    return {
      size: count + 8,
      path: modules.join(""),
      secret: url.searchParams.get("secret"),
    };
  }, [enrollment.totpURI]);
  return (
    <section
      className={styles.setup}
      aria-labelledby="packtisch-mfa-enrollment"
    >
      <h2 id="packtisch-mfa-enrollment">
        {de ? "Authenticator-App einrichten" : "Set up an authenticator app"}
      </h2>
      <p>
        {de
          ? "Scanne den QR-Code und gib danach den sechsstelligen Code aus der App ein."
          : "Scan the QR code, then enter the six-digit code from your app."}
      </p>
      <svg
        className={styles.qr}
        role="img"
        aria-label={
          de ? "QR-Code für den Authenticator" : "Authenticator setup QR code"
        }
        viewBox={`0 0 ${size} ${size}`}
        shapeRendering="crispEdges"
      >
        <rect width={size} height={size} fill="white" />
        <path d={path} fill="black" />
      </svg>
      <details>
        <summary>
          {de
            ? "Einrichtungsschlüssel für manuelle Eingabe"
            : "Enter setup key manually"}
        </summary>
        <code>{secret}</code>
      </details>
      <details>
        <summary>
          {de ? "Wiederherstellungscodes sichern" : "Save recovery codes"}
        </summary>
        <p>
          {de
            ? "Bewahre diese Einmalcodes getrennt und sicher auf."
            : "Keep these one-time codes somewhere safe."}
        </p>
        <ul>
          {enrollment.backupCodes.map((code) => (
            <li key={code}>
              <code>{code}</code>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
