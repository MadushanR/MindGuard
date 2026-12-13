import tokens from "../../../../docs/design/tokens.json";
import { createContext, useContext } from "react";
import { StyleSheet } from "react-native";

export type ThemeMode = "light" | "dark";

const lightColors = {
  ...tokens.colors,
  stage: "#e6e9df",
  "brand-mark": tokens.colors.card,
  "switch-thumb": tokens.colors.card,
  "orb-deep": "#2f8f74",
  "orb-mid": "#53b092",
  "orb-edge": "#7fd1b5",
  "orb-rim": "#d4f6e8",
  "orb-band": "#e9fff6",
  "art-overlay": "rgba(255,254,250,0.9)",
  "art-border": "#a6bc95",
  scrim: "rgba(26,48,39,0.35)",
};

// Neutral charcoal: teal is kept for Zen's orb, primary actions and selection only.
const darkColors: typeof lightColors = {
  paper: "#121416",
  card: "#1b1e21",
  ink: "#eceeef",
  muted: "#a3a9ae",
  teal: "#9fd8c1",
  "teal-dark": "#86c2aa",
  sage: "#25292d",
  line: "#2c3135",
  clay: "#e0a38a",
  focus: "#edb38c",
  "button-border": "#4b5157",
  "field-border": "#5c636a",
  "soft-card": "#202428",
  "nav-active": "#2a2f34",
  "danger-text": "#ffc1af",
  "danger-background": "#432c28",
  "danger-border": "#976b5d",
  "error-text": "#f5c3a9",
  "error-background": "#402d25",
  "error-border": "#916957",
  "form-error": "#f1a18a",
  "on-primary": "#10241c",
  stage: "#0d0f11",
  "brand-mark": "#10241c",
  "switch-thumb": "#121416",
  "orb-deep": "#226f5a",
  "orb-mid": "#3f9a7d",
  "orb-edge": "#6cc3a5",
  "orb-rim": "#bdeedb",
  "orb-band": "#d9f8ec",
  "art-overlay": "rgba(27,30,33,0.95)",
  "art-border": "#50575d",
  scrim: "rgba(0,0,0,0.55)",
};

export const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    flexWrap: "wrap",
  },
  spread: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  stack: { gap: 12 },
});

function createSharedStyles(colors: typeof lightColors) {
  return StyleSheet.create({
    ...styles,
    card: {
      padding: 20,
      borderRadius: 24,
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.line,
      gap: 12,
    },
    soft: { backgroundColor: colors["soft-card"] },
    title: {
      color: colors.ink,
      fontSize: 31,
      fontWeight: "500",
      lineHeight: 38,
      letterSpacing: -0.7,
    },
    heading: {
      color: colors.ink,
      fontSize: 19,
      fontWeight: "600",
      lineHeight: 27,
    },
    body: { color: colors.ink, fontSize: 14, lineHeight: 23 },
    muted: { color: colors.muted, fontSize: 13, lineHeight: 21 },
    caption: { color: colors.muted, fontSize: 11, lineHeight: 18 },
    eyebrow: {
      color: colors.teal,
      fontSize: 10,
      lineHeight: 17,
      fontWeight: "600",
      letterSpacing: 1.7,
    },
    field: {
      minHeight: 49,
      borderWidth: 1,
      borderColor: colors["field-border"],
      borderRadius: 12,
      padding: 13,
      fontSize: 14,
      lineHeight: 21,
      color: colors.ink,
      backgroundColor: colors.card,
    },
    pill: {
      borderRadius: 20,
      backgroundColor: colors.sage,
      paddingVertical: 6,
      paddingHorizontal: 12,
    },
    divider: { height: 1, backgroundColor: colors.line, marginVertical: 8 },
  });
}

export const themes = {
  light: {
    colors: lightColors,
    emotionColors: tokens.emotionColors,
    styles: createSharedStyles(lightColors),
  },
  dark: {
    colors: darkColors,
    emotionColors: {
      calm: { chart: "#a0bc8a", labelBackground: "#354936", labelText: "#d2e8c5" },
      tense: { chart: "#d4a58b", labelBackground: "#4e382f", labelText: "#f6cab3" },
      low: { chart: "#aab7d6", labelBackground: "#343c53", labelText: "#d2dcfa" },
      hopeful: { chart: "#d6c48c", labelBackground: "#483f2d", labelText: "#f1dfaa" },
    },
    styles: createSharedStyles(darkColors),
  },
};

export function createThemedStyles<T>(
  create: (theme: (typeof themes)[ThemeMode]) => T,
) {
  return {
    light: create(themes.light),
    dark: create(themes.dark),
  };
}

export const ThemeContext = createContext<{
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
}>({
  mode: "light",
  setMode: () => {},
});

export function useTheme() {
  const { mode, setMode } = useContext(ThemeContext);
  return { ...themes[mode], mode, setMode };
}
