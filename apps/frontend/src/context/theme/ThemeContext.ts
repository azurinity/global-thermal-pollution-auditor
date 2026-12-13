import { createContext } from "react";
import type { Theme, ThemeMode } from "../../theme";

export interface ThemeContextValue {
  /** User-selected mode: 'system' (default), 'light', or 'dark' */
  mode: ThemeMode;
  /** Active resolved palette mode ('light' or 'dark') */
  resolvedMode: "light" | "dark";
  /** Active typed Theme object (useful for WebGL/Canvas layers & JS logic) */
  theme: Theme;
  /** Updates the theme mode and persists it */
  setMode: (mode: ThemeMode) => void;
}

export const ThemeContext = createContext<ThemeContextValue | null>(null);
