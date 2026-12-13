import type { Theme } from "./types";

const FONT_SANS_STACK =
  '"Inter", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

export const lightTheme: Theme = {
  mode: "light",

  typography: {
    fontSans: FONT_SANS_STACK,
  },

  brand: {
    primary: "#2563EB",
    primaryMuted: "#2563EB29",
    onPrimary: "#FFFFFF",
  },

  status: {
    success: {
      solid: "#16A34A",
      surface: "#F0FDF4",
      border: "#10B981",
      text: "#16A34A",
    },
    error: {
      solid: "#DC2626",
      surface: "#FEE2E2",
      border: "#EF4444",
      text: "#FF5573",
    },
  },

  background: {
    canvas: "#F8F9FA",
    surface: "#F2F2F2",
    surfaceVariant: "#EEF0F4",
    surfaceRaised: "#FFFFFF",
  },

  text: {
    primary: "#0F172A",
    secondary: "#64748B",
    disabled: "#A2ACB9",
    muted: "#B2BAC5",
  },

  border: {
    default: "#E2E8F0",
    loading: "#60A5FA",
  },

  components: {
    button: {
      primary: {
        gradientStart: "#0085FF",
        gradientEnd: "#0047AB",
        text: "#FFFFFF",
      },
      destructive: {
        gradientStart: "#DC2626",
        gradientEnd: "#991B1B",
      },
      disabled: {
        background: "#E2E8F0",
        text: "#94A3B8",
      },
    },

    loader: {
      active: "#FFFFFF",
      disabled: "#94A3B8",
    },

    toast: {
      success: {
        background: "#ECFDF5",
        border: "#10B981",
      },
      error: {
        background: "#FEF2F2",
        border: "#EF4444",
      },
    },

    skeleton: {
      base: "#E2E8F0",
      shimmer: "#F1F5F9",
    },
  },

  interaction: {
    rippleColor: "rgba(0, 0, 0, 0.05)",
  },
};

export const darkTheme: Theme = {
  mode: "dark",

  typography: {
    fontSans: FONT_SANS_STACK,
  },

  brand: {
    primary: "#3B82F6",
    primaryMuted: "#3B82F64D",
    onPrimary: "#FFFFFF",
  },

  status: {
    success: {
      solid: "#4ADE80",
      surface: "#064E3B",
      border: "#34D399",
      text: "#4ADE80",
    },
    error: {
      solid: "#F87171",
      surface: "#7F1D1D",
      border: "#F87171",
      text: "#FDA4AF",
    },
  },

  background: {
    canvas: "#050505",
    surface: "#111827",
    surfaceVariant: "#1A1D22",
    surfaceRaised: "#22262E",
  },

  text: {
    primary: "#F9FAFB",
    secondary: "#9CA3AF",
    disabled: "#5E6269",
    muted: "#4E5258",
  },

  border: {
    default: "#1F2937",
    loading: "#3B82F6",
  },

  components: {
    button: {
      primary: {
        gradientStart: "#3B82F6",
        gradientEnd: "#1D4ED8",
        text: "#FFFFFF",
      },
      destructive: {
        gradientStart: "#DC2626",
        gradientEnd: "#991B1B",
      },
      disabled: {
        background: "#1E293B",
        text: "#475569",
      },
    },

    loader: {
      active: "#FFFFFF",
      disabled: "#475569",
    },

    toast: {
      success: {
        background: "#064E3B",
        border: "#34D399",
      },
      error: {
        background: "#450A0A",
        border: "#F87171",
      },
    },

    skeleton: {
      base: "#171E27",
      shimmer: "#374151",
    },
  },

  interaction: {
    rippleColor: "rgba(255, 255, 255, 0.3)",
  },
};
