import { darkTheme, lightTheme } from "./themes";

/** Syncs resolved theme attributes and semantic CSS custom properties to <html> */
export const applyThemeToDocument = (resolvedMode: "light" | "dark"): void => {
  const root = document.documentElement;
  const activeTheme = resolvedMode === "dark" ? darkTheme : lightTheme;

  root.dataset.theme = resolvedMode;
  root.style.colorScheme = resolvedMode;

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
  root.style.setProperty("--status-error", activeTheme.status.error.solid);
  root.style.setProperty("--ripple-color", activeTheme.interaction.rippleColor);
};
