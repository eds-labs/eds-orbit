"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Button, Input } from "@/components/ui/primitives";
import { AccountFactorForm, verifyAccountFactor } from "@/platform/account/account-factor-form";
import { api, ApiError, post } from "@/lib/api";
import styles from "./customer-portal.module.css";
import { shippingText } from "@/platform/ui/customer-shipping-text";
type Item = {
  id: string;
  kind: string;
  title: string;
  version?: number;
  status?: string;
  message?: string;
  trackingNumber?: string;
  current?: boolean;
  acceptedAt?: string;
  canDecide: boolean;
  currency?: string;
  contentLanguage?: string;
  lines?: Array<{
    description: string;
    articleName?: string;
    salesDescription?: string | null;
    quantity: number | string;
    unit?: string;
    unitNet: string;
  }>;
  events?: Array<{ id: string; state: string; at: string }>;
};
type Overview = { company: string; items: Item[] };
export function CustomerPortal({ projectId }: { projectId: string }) {
  const [locale, setLocale] = useState<"de" | "en">("de"),
    [data, setData] = useState<Overview | null>(null),
    [error, setError] = useState(""),
    [login, setLogin] = useState(false),
    [signUp, setSignUp] = useState(false),
    [needsFactor, setNeedsFactor] = useState(false),
    [token, setToken] = useState(""),
    [busy, setBusy] = useState(false),
    [ready, setReady] = useState(false);
  const de = locale === "de",
    L = (a: string, b: string) => (de ? a : b),
    base = `/customer-portal/${projectId}`,
    serial = useRef(0);
  const refresh = useCallback(async () => {
    const seq = ++serial.current;
    try {
      const result = await api<Overview>(base);
      if (seq !== serial.current) return;
      setData(result);
      setError("");
      setLogin(false);
    } catch (e) {
      if (seq !== serial.current) return;
      setData(null);
      setError(e instanceof Error ? e.message : String(e));
      setLogin(String(e).includes("UNAUTHENTICATED"));
    } finally {
      if (seq === serial.current) setReady(true);
    }
  }, [base]);
  useEffect(() => {
    const invitation = new URLSearchParams(window.location.hash.slice(1)).get(
      "invite",
    );
    if (invitation) {
      setToken(invitation);
      window.history.replaceState(null, "", window.location.pathname);
    }
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 3000);
    const focus = () => void refresh();
    const visibility = () => {
      if (document.visibilityState === "hidden") {
        serial.current++;
        setData(null);
      } else void refresh();
    };
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      serial.current++;
      clearInterval(timer);
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [refresh]);
  const act = async (fn: () => Promise<unknown>, refreshAfter = true) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
      if (refreshAfter) await refresh();
    } catch (e) {
      const message =
        e instanceof ApiError && e.code === "OFFER_TEXT_PDF_UNSUPPORTED"
          ? L(
              "Der Anbieter muss die Artikeltexte dieses Angebots vor der Annahme überarbeiten.",
              "The seller needs to revise the item texts before this offer can be accepted.",
            )
          : e instanceof Error
            ? e.message
            : String(e);
      setError(message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className={styles.root}>
      <header className={styles.header}>
        <div>
          <p>EDS Orbit</p>
          <h1>{L("Kundenportal", "Customer portal")}</h1>
        </div>
        <label>
          {L("Sprache", "Language")}
          <select
            className="input"
            value={locale}
            onChange={(e) => setLocale(e.target.value as "de" | "en")}
          >
            <option value="de">Deutsch</option>
            <option value="en">English</option>
          </select>
        </label>
        {!login && ready && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() =>
              void act(async () => {
                setData(null);
                await post("/auth/sign-out", {});
              })
            }
          >
            {L("Abmelden", "Sign out")}
          </Button>
        )}
      </header>
      {!ready && (
        <p role="status">
          {L("Vorgänge werden geladen …", "Loading records …")}
        </p>
      )}
      {login && (
        <section className="panel">
          <h2>{L("Anmelden", "Sign in")}</h2>
          <p>
            {L(
              "Melde dich mit der E-Mail-Adresse deiner Einladung an.",
              "Sign in with the email address of your invitation.",
            )}
          </p>
          {needsFactor ? (
            <AccountFactorForm
              locale={locale}
              pending={busy}
              verify={(code, recovery) => act(async () => {
                await verifyAccountFactor(code, recovery);
                setNeedsFactor(false);
              })}
            />
          ) : <form
            className={styles.form}
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void act(async () => {
                const result = await post<{ twoFactorRedirect?: boolean }>(
                  signUp ? base + "/register" : "/auth/sign-in/email",
                  {
                    ...(signUp ? { name: f.get("name"), token } : {}),
                    email: f.get("email"),
                    password: f.get("password"),
                  },
                );
                if (!signUp && result.twoFactorRedirect) {
                  setNeedsFactor(true);
                  return;
                }
                if (signUp) setToken("");
                await refresh();
              }, false);
            }}
          >
            {signUp && (
              <label>
                {L("Dein Name", "Your name")}
                <Input name="name" autoComplete="name" required />
              </label>
            )}
            <label>
              E-Mail
              <Input
                name="email"
                type="email"
                autoComplete="username"
                required
              />
            </label>
            <label>
              {L("Passwort", "Password")}
              <Input
                name="password"
                type="password"
                autoComplete={signUp ? "new-password" : "current-password"}
                minLength={signUp ? 12 : undefined}
                required
              />
            </label>
            <Button disabled={busy} type="submit">
              {signUp
                ? L(
                    "Konto erstellen und Einladung annehmen",
                    "Create account and accept invitation",
                  )
                : L("Anmelden", "Sign in")}
            </Button>
            {token && (
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => setSignUp(!signUp)}
              >
                {signUp
                  ? L("Vorhandenes Konto verwenden", "Use existing account")
                  : L(
                      "Neues Kundenkonto erstellen",
                      "Create a customer account",
                    )}
              </Button>
            )}
          </form>}
        </section>
      )}
      {!login && token && (
        <section className="panel">
          <h2>{L("Einladung annehmen", "Accept invitation")}</h2>
          <p>
            {L(
              "Die Einladung verbindet dein Konto mit der eingeladenen Kundenfirma.",
              "The invitation connects your account with the invited customer company.",
            )}
          </p>
          <Button
            disabled={busy}
            onClick={() =>
              void act(async () => {
                await post(base + "/redeem", { token });
                setToken("");
              })
            }
          >
            {L("Einladung annehmen", "Accept invitation")}
          </Button>
        </section>
      )}
      {error && !login && (
        <Alert kind="error">
          {L(
            "Dieser Zugriff ist nicht verfügbar. Bitte prüfe deine Einladung oder frage deinen Ansprechpartner.",
            "This access is unavailable. Please check your invitation or contact your representative.",
          )}
        </Alert>
      )}
      {error && login && busy === false && (
        <p role="status">
          {L(
            "Bitte melde dich an, um deine Freigaben zu prüfen.",
            "Please sign in to check your access.",
          )}
        </p>
      )}
      {data && (
        <>
          <h2>{data.company}</h2>
          <p>
            {L(
              "Hier stehen deine freigegebenen Vorgänge.",
              "Your released records appear here.",
            )}
          </p>
          {!data.items.length && (
            <p>
              {L(
                "Zurzeit sind keine Vorgänge freigegeben.",
                "There are no released records at present.",
              )}
            </p>
          )}
          {data.items.map((item) => (
            <article className="panel" key={item.id} data-object-id={item.id}>
              <div className={styles.itemHead}>
                <div>
                  <p>{shippingText(item.kind, de)}</p>
                  <h3>
                    {item.title}
                    {item.version ? ` · V${item.version}` : ""}
                  </h3>
                </div>
                {item.status && (
                  <span className="badge">{shippingText(item.status, de)}</span>
                )}
              </div>
              {item.message && <p>{item.message}</p>}
              {item.trackingNumber && (
                <p>
                  {L("Sendungsnummer", "Tracking number")}:{" "}
                  {item.trackingNumber}
                </p>
              )}
              {item.kind === "document" && (
                <a
                  className="button button-outline"
                  href={`/api${base}/objects/${item.id}/file`}
                >
                  {L("Dokument herunterladen", "Download document")}
                </a>
              )}
              {item.lines && (
                <ul>
                  {item.lines.map((l, i) => (
                    <li key={i} lang={item.contentLanguage}>
                      {typeof l.quantity === "string" && de
                        ? l.quantity.replace(".", ",")
                        : l.quantity}
                      {l.unit ? ` ${l.unit}` : ""} ×{" "}
                      {l.articleName ?? l.description} · {l.unitNet}{" "}
                      {item.currency}
                      {l.articleName && l.salesDescription && (
                        <p
                          style={{
                            whiteSpace: "pre-line",
                            overflowWrap: "anywhere",
                          }}
                        >
                          {l.salesDescription}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {item.kind === "offer" &&
                (item.acceptedAt ? (
                  <p>
                    {L("Angenommen am", "Accepted on")}{" "}
                    {new Date(item.acceptedAt).toLocaleString(locale)}
                  </p>
                ) : !item.current ? (
                  <p>
                    {L(
                      "Diese Angebotsfassung steht nicht mehr zur Annahme bereit.",
                      "This offer version is no longer available for acceptance.",
                    )}
                  </p>
                ) : (
                  item.canDecide && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void act(() =>
                          post(`${base}/objects/${item.id}/accept`, {}),
                        );
                      }}
                      className={styles.form}
                    >
                      <label className={styles.check}>
                        <input type="checkbox" required />
                        {L(
                          `Ich nehme die Angebotsfassung V${item.version} an.`,
                          `I accept offer version V${item.version}.`,
                        )}
                      </label>
                      <Button type="submit" disabled={busy}>
                        {L("Angebot annehmen", "Accept offer")}
                      </Button>
                    </form>
                  )
                ))}
              {item.events && (
                <ol>
                  {item.events.map((e) => (
                    <li key={e.id}>
                      {shippingText(e.state, de)} ·{" "}
                      {new Date(e.at).toLocaleString(locale)}
                    </li>
                  ))}
                </ol>
              )}
            </article>
          ))}
        </>
      )}
    </main>
  );
}
