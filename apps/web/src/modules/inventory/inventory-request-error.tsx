import { Alert, Button } from "@/components/ui/primitives";
import { ApiError } from "@/lib/api";
import type { Locale } from "@/lib/i18n";

export function restrictedInventoryError(error: Error | null) {
  return error instanceof ApiError && [401, 403, 404].includes(error.status);
}

export function InventoryRequestError({
  error,
  retry,
  locale,
}: {
  error: Error;
  retry: () => void;
  locale: Locale;
}) {
  const de = locale === "de";
  return (
    <Alert kind="error">
      <p>
        {restrictedInventoryError(error)
          ? de
            ? "Der Inhalt ist für dieses Projekt oder deine Rolle nicht verfügbar."
            : "This content is unavailable for this project or role."
          : de
            ? "Die Daten konnten nicht geladen werden."
            : "The data could not be loaded."}
      </p>
      <Button type="button" size="sm" variant="outline" onClick={() => retry()}>
        {de ? "Erneut versuchen" : "Try again"}
      </Button>
    </Alert>
  );
}
