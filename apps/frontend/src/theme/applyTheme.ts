import { darkTheme, lightTheme } from "./themes";

/** Syncs resolved theme attributes and semantic CSS custom properties to <html> */
export const applyThemeToDocument = (resolvedMode: "light" | "dark"): void => {
  const root = document.documentElement;
  const activeTheme = resolvedMode === "dark" ? darkTheme : lightTheme;

  root.dataset.theme = resolvedMode;
  root.style.colorScheme = resolvedMode;

  root.style.setProperty("--font-sans", activeTheme.typography.fontSans);

  root.style.setProperty("--bg-canvas", activeTheme.background.canvas);
  root.style.setProperty("--bg-surface", activeTheme.background.surface);
  root.style.setProperty(
    "--bg-surface-variant",
    activeTheme.background.surfaceVariant,
  );
  root.style.setProperty(
    "--bg-surface-raised",
    activeTheme.background.surfaceRaised,
  );
  root.style.setProperty(
    "--bg-overlay",
    resolvedMode === "dark"
      ? "rgba(17, 24, 39, 0.92)"
      : "rgba(255, 255, 255, 0.92)",
  );

  root.style.setProperty("--text-primary", activeTheme.text.primary);
  root.style.setProperty("--text-secondary", activeTheme.text.secondary);
  root.style.setProperty("--text-disabled", activeTheme.text.disabled);
  root.style.setProperty("--text-muted", activeTheme.text.muted);

  root.style.setProperty("--border-default", activeTheme.border.default);
  root.style.setProperty("--border-loading", activeTheme.border.loading);

  root.style.setProperty("--brand-primary", activeTheme.brand.primary);
  root.style.setProperty(
    "--brand-primary-muted",
    activeTheme.brand.primaryMuted,
  );
  root.style.setProperty("--brand-on-primary", activeTheme.brand.onPrimary);

  root.style.setProperty("--status-success", activeTheme.status.success.solid);
  root.style.setProperty(
    "--status-success-surface",
    activeTheme.status.success.surface,
  );
  root.style.setProperty(
    "--status-success-border",
    activeTheme.status.success.border,
  );
  root.style.setProperty(
    "--status-success-text",
    activeTheme.status.success.text,
  );
  root.style.setProperty("--status-error", activeTheme.status.error.solid);
  root.style.setProperty(
    "--status-error-surface",
    activeTheme.status.error.surface,
  );
  root.style.setProperty(
    "--status-error-border",
    activeTheme.status.error.border,
  );
  root.style.setProperty("--status-error-text", activeTheme.status.error.text);

  root.style.setProperty(
    "--btn-primary-start",
    activeTheme.components.button.primary.gradientStart,
  );
  root.style.setProperty(
    "--btn-primary-end",
    activeTheme.components.button.primary.gradientEnd,
  );
  root.style.setProperty(
    "--btn-primary-text",
    activeTheme.components.button.primary.text,
  );
  root.style.setProperty(
    "--btn-destructive-start",
    activeTheme.components.button.destructive.gradientStart,
  );
  root.style.setProperty(
    "--btn-destructive-end",
    activeTheme.components.button.destructive.gradientEnd,
  );
  root.style.setProperty(
    "--btn-disabled-bg",
    activeTheme.components.button.disabled.background,
  );
  root.style.setProperty(
    "--btn-disabled-text",
    activeTheme.components.button.disabled.text,
  );
  root.style.setProperty(
    "--loader-active",
    activeTheme.components.loader.active,
  );
  root.style.setProperty(
    "--loader-disabled",
    activeTheme.components.loader.disabled,
  );

  root.style.setProperty(
    "--toast-success-bg",
    activeTheme.components.toast.success.background,
  );
  root.style.setProperty(
    "--toast-success-border",
    activeTheme.components.toast.success.border,
  );
  root.style.setProperty(
    "--toast-error-bg",
    activeTheme.components.toast.error.background,
  );
  root.style.setProperty(
    "--toast-error-border",
    activeTheme.components.toast.error.border,
  );

  root.style.setProperty(
    "--skeleton-base",
    activeTheme.components.skeleton.base,
  );
  root.style.setProperty(
    "--skeleton-shimmer",
    activeTheme.components.skeleton.shimmer,
  );

  root.style.setProperty("--ripple-color", activeTheme.interaction.rippleColor);
};
