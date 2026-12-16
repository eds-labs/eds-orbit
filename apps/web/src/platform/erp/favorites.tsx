"use client";

import { useDashboardWidget } from "@/platform/dashboard/widget-context";
import Link from "next/link";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Ellipsis,
  Pencil,
  Star,
  X,
} from "lucide-react";
import { useId, useRef, useState } from "react";
import {
  Alert,
  Button,
  Field,
  FieldLabel,
  Input,
  Modal,
  useUiLocale,
} from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import {
  useErpFavorites,
  type ErpFavorite,
  type ErpFavoriteTarget,
} from "./favorites-state";
import styles from "./favorites.module.css";
import { ErpViewLink } from "./view-link";

export {
  ErpFavoritesProvider,
  useErpFavorites,
  type ErpFavoriteTarget,
} from "./favorites-state";

const labels = {
  en: {
    title: "Quick access",
    list: "Personal favorites",
    empty: "Use the star beside an ERP view to pin it here.",
    loading: "Loading favorites…",
    loadError: "Favorites could not be loaded.",
    saveError: "The favorite change could not be saved. Try again.",
    conflict:
      "Favorites changed elsewhere. Review the current list and try again.",
    unavailable: "Not available",
    unknown: "Favorite",
    retry: "Try again",
    navigation: "Open ERP navigation",
    add: "Add to favorites",
    unpin: "Remove from favorites",
    options: (name: string) => `Actions for ${name}`,
    toggle: (name: string, pinned: boolean) =>
      pinned ? `Remove ${name} from favorites` : `Add ${name} to favorites`,
    rename: "Rename",
    remove: "Remove",
    up: "Move up",
    down: "Move down",
    renameTitle: "Rename favorite",
    renameHint: "Leave the name blank to restore the usual name.",
    name: "Personal name",
    save: "Save",
    cancel: "Cancel",
  },
  de: {
    title: "Schnellzugriff",
    list: "Persönliche Favoriten",
    empty: "Hefte eine ERP-Ansicht über den Stern neben ihrem Namen an.",
    loading: "Favoriten werden geladen …",
    loadError: "Favoriten konnten nicht geladen werden.",
    saveError:
      "Die Änderung am Favoriten konnte nicht gespeichert werden. Versuche es erneut.",
    conflict:
      "Die Favoriten wurden an anderer Stelle geändert. Prüfe die aktuelle Liste und versuche es erneut.",
    unavailable: "Nicht verfügbar",
    unknown: "Favorit",
    retry: "Erneut versuchen",
    navigation: "ERP-Navigation öffnen",
    add: "Zu Favoriten hinzufügen",
    unpin: "Aus Favoriten entfernen",
    options: (name: string) => `Aktionen für ${name}`,
    toggle: (name: string, pinned: boolean) =>
      pinned
        ? `${name} aus Favoriten entfernen`
        : `${name} zu Favoriten hinzufügen`,
    rename: "Umbenennen",
    remove: "Entfernen",
    up: "Nach oben verschieben",
    down: "Nach unten verschieben",
    renameTitle: "Favorit umbenennen",
    renameHint:
      "Lasse den Namen leer, um den ursprünglichen Namen wiederherzustellen.",
    name: "Persönlicher Name",
    save: "Speichern",
    cancel: "Abbrechen",
  },
};

export function ErpFavoriteStar({
  targetId,
  className,
}: {
  targetId: string;
  className?: string;
}) {
  const favorites = useErpFavorites();
  const text = labels[useUiLocale()];
  const target = favorites?.targets.get(targetId);
  if (!favorites || !target || !favorites.availableTargetIds.has(targetId))
    return null;
  const pinned = favorites.items.find((item) => item.targetId === targetId);
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={cn(styles.star, className)}
      aria-label={text.toggle(target.label, Boolean(pinned))}
      title={pinned ? text.unpin : text.add}
      aria-pressed={Boolean(pinned)}
      aria-disabled={favorites.saving}
      onClick={() =>
        void favorites.mutate(
          pinned
            ? { action: "remove", id: pinned.id }
            : { action: "add", targetId },
        )
      }
    >
      <Star aria-hidden="true" />
    </Button>
  );
}

export function ErpFavoritesMutationError() {
  const favorites = useErpFavorites();
  const text = labels[useUiLocale()];
  if (!favorites?.mutationError) return null;
  return (
    <Alert kind="error">
      {favorites.mutationError === "conflict" ? text.conflict : text.saveError}
    </Alert>
  );
}

function FavoriteRow({
  item,
  target,
  index,
  current,
  dashboard,
  focusAfterRemove,
}: {
  item: ErpFavorite;
  target?: ErpFavoriteTarget;
  index: number;
  current: boolean;
  dashboard: boolean;
  focusAfterRemove: (id: string) => void;
}) {
  const favorites = useErpFavorites()!;
  const text = labels[useUiLocale()];
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [rename, setRename] = useState(false);
  const [formError, setFormError] = useState(false);
  const [name, setName] = useState("");
  const optionsButton = useRef<HTMLButtonElement>(null);
  const optionsId = useId();
  const fieldId = useId();
  const originId = useId();
  const label = item.label ?? target?.label ?? text.unknown;
  const available =
    item.available && target && favorites.availableTargetIds.has(item.targetId);
  const stop = favorites.saving;

  function closeOptions() {
    setOptionsOpen(false);
    optionsButton.current?.focus();
  }

  function closeRename() {
    setRename(false);
    requestAnimationFrame(() => optionsButton.current?.focus());
  }

  async function move(direction: 1 | -1) {
    const ids = favorites.items.map(({ id }) => id);
    const next = index + direction;
    if (stop || next < 0 || next >= ids.length) return;
    [ids[index], ids[next]] = [ids[next]!, ids[index]!];
    if (await favorites.mutate({ action: "reorder", ids })) {
      requestAnimationFrame(() => {
        if (document.activeElement === document.body)
          optionsButton.current?.focus();
      });
    }
  }

  return (
    <li className={styles.item} data-favorite-id={item.id}>
      <div className={styles.row}>
        {available ? (
          <ErpViewLink
            href={target.href}
            className={styles.open}
            aria-current={current ? "page" : undefined}
            aria-label={label}
            aria-describedby={dashboard ? originId : undefined}
            prefetch={false}
          >
            <Star size={16} aria-hidden="true" />
            <span>
              <strong>{label}</strong>
              {dashboard && <small id={originId}>{target.origin}</small>}
            </span>
          </ErpViewLink>
        ) : (
          <span className={cn(styles.open, styles.unavailable)}>
            <Star size={16} aria-hidden="true" />
            <span>
              <strong>{label}</strong>
              <small>{text.unavailable}</small>
            </span>
          </span>
        )}
        <Button
          ref={optionsButton}
          size="icon"
          variant="ghost"
          type="button"
          aria-label={text.options(label)}
          title={text.options(label)}
          aria-expanded={optionsOpen}
          aria-controls={optionsId}
          onClick={() => setOptionsOpen(!optionsOpen)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && optionsOpen) {
              event.preventDefault();
              event.stopPropagation();
              closeOptions();
            }
          }}
        >
          <Ellipsis aria-hidden="true" />
        </Button>
      </div>
      <div
        id={optionsId}
        hidden={!optionsOpen}
        className={styles.options}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            closeOptions();
          }
        }}
      >
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={stop}
          onClick={() => {
            setOptionsOpen(false);
            setName(item.label ?? "");
            setFormError(false);
            setRename(true);
          }}
        >
          <Pencil aria-hidden="true" /> {text.rename}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-disabled={stop || index === 0}
          onClick={() => void move(-1)}
        >
          <ArrowUp aria-hidden="true" /> {text.up}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-disabled={stop || index === favorites.items.length - 1}
          onClick={() => void move(1)}
        >
          <ArrowDown aria-hidden="true" /> {text.down}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-disabled={stop}
          onClick={async () => {
            if (stop) return;
            const neighbor =
              favorites.items[index + 1] ?? favorites.items[index - 1];
            if (await favorites.mutate({ action: "remove", id: item.id }))
              focusAfterRemove(neighbor?.id ?? "");
          }}
        >
          <X aria-hidden="true" /> {text.remove}
        </Button>
      </div>
      {rename && (
        <Modal
          title={text.renameTitle}
          description={text.renameHint}
          onClose={() => {
            if (!stop) closeRename();
          }}
        >
          <form
            className={styles.rename}
            onSubmit={async (event) => {
              event.preventDefault();
              if (stop) return;
              setFormError(false);
              if (
                await favorites.mutate({
                  action: "rename",
                  id: item.id,
                  label: name.trim() || null,
                })
              )
                closeRename();
              else setFormError(true);
            }}
          >
            <Field>
              <FieldLabel htmlFor={fieldId}>{text.name}</FieldLabel>
              <Input
                id={fieldId}
                value={name}
                placeholder={target?.label}
                maxLength={100}
                readOnly={stop}
                autoFocus
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            {formError && <ErpFavoritesMutationError />}
            <div className="settings-actions">
              <Button type="submit" disabled={stop}>
                {text.save}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={stop}
                onClick={closeRename}
              >
                {text.cancel}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </li>
  );
}

export function ErpFavoritesList({
  variant = "tree",
  markCurrent = true,
}: {
  variant?: "tree" | "dashboard";
  markCurrent?: boolean;
}) {
  const favorites = useErpFavorites();
  const text = labels[useUiLocale()];
  const container = useRef<HTMLDivElement>(null);
  const dashboard = variant === "dashboard";
  if (!favorites?.enabled) return null;

  function focusAfterRemove(id: string) {
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return;
      const row = Array.from(
        container.current?.querySelectorAll<HTMLLIElement>(
          "[data-favorite-id]",
        ) ?? [],
      ).find((element) => element.dataset.favoriteId === id);
      (
        row?.querySelector<HTMLElement>("a, button") ?? container.current
      )?.focus();
    });
  }

  return (
    <div
      ref={container}
      tabIndex={-1}
      aria-busy={favorites.loading || favorites.saving}
    >
      {favorites.loading ? (
        <p className={styles.note} role="status">
          {text.loading}
        </p>
      ) : favorites.loadError ? (
        <div className={styles.status}>
          <Alert kind="error">{text.loadError}</Alert>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={favorites.refresh}
          >
            {text.retry}
          </Button>
        </div>
      ) : favorites.items.length ? (
        <ol
          className={cn(styles.list, dashboard && styles.cards)}
          aria-label={text.list}
          role="list"
        >
          {favorites.items.map((item, index) => (
            <FavoriteRow
              key={item.id}
              item={item}
              target={favorites.targets.get(item.targetId)}
              index={index}
              current={markCurrent && favorites.activeTargetId === item.targetId}
              dashboard={dashboard}
              focusAfterRemove={focusAfterRemove}
            />
          ))}
        </ol>
      ) : (
        <div className={styles.status}>
          <p className={styles.note}>{text.empty}</p>
          {dashboard &&
            (favorites.openNavigation ? (
              <Button
                type="button"
                variant="outline"
                onClick={favorites.openNavigation}
              >
                {text.navigation} <ArrowRight aria-hidden="true" />
              </Button>
            ) : (
              favorites.navigationHref && (
                <Button variant="outline" asChild>
                  <Link href={favorites.navigationHref}>
                    {text.navigation} <ArrowRight aria-hidden="true" />
                  </Link>
                </Button>
              )
            ))}
        </div>
      )}
    </div>
  );
}

export function ErpFavoritesWidget() {
  const favorites = useErpFavorites();
  const text = labels[useUiLocale()];
  const heading = useId();
  const config = useDashboardWidget()?.instance.config;
  if (!favorites?.enabled) return null;
  return (
    <section className="panel home-card" aria-labelledby={heading}>
      <div className="panel-head">
        <h2 id={heading}>{config?.title || text.title}</h2>
      </div>
      <div className="home-card-body">
        {config?.description && <p className="muted">{config.description}</p>}
        <ErpFavoritesList variant="dashboard" />
      </div>
    </section>
  );
}
