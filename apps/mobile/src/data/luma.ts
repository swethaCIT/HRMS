/* ════════════════════════════════════════════════════════
   Luma design tokens — implements the "Luma HRMS Design System"
   reference sheet (Primary Colors / Tonal Scales / Light-Dark
   Surfaces / Contrast table / Buttons / Status / Gradients /
   Shadows / Radius / Chart Palette panels).

   Extends the existing `T` object in managerData.ts (indigo
   header/primary, used by Home & Profile) rather than replacing
   it, so the redesigned screens stay visually continuous with
   the already-shipped baseline:
   - `T.header` / `T.primary` (#1E1B4B / #4F46E5, Indigo) stay as
     the header background and secondary accent on Home/Profile.
   - Blue 600 is the PRIMARY action color on the screens this
     token layer targets (buttons, active tabs/pills, filled CTAs).
   - Violet is reserved for analytics/progress accents, per the
     reference sheet's "Analytical" chart-palette role.
   ════════════════════════════════════════════════════════ */

export const zinc = {
  50: '#FAFAFA', 100: '#F4F4F5', 200: '#E4E4E7', 300: '#D4D4D8', 400: '#A1A1AA',
  500: '#71717A', 600: '#52525B', 700: '#3F3F46', 800: '#27272A', 900: '#18181B',
};

export const blue = {
  50: '#EFF6FF', 100: '#DBEAFE', 200: '#BFDBFE', 300: '#93C5FD', 400: '#60A5FA',
  500: '#2563EB', 600: '#1D4ED8', 700: '#1E40AF', 800: '#1E3A8A', 900: '#172554',
};

export const indigo = {
  50: '#EEF2FF', 100: '#E0E7FF', 200: '#C7D2FE', 300: '#A5B4FC', 400: '#818CF8',
  500: '#4F46E5', 600: '#4338CA', 700: '#3730A3', 800: '#312E81', 900: '#1E1B4B',
};

export const violet = {
  50: '#F5F3FF', 100: '#EDE9FE', 200: '#DDD6FE', 300: '#C4B5FD', 400: '#A78BFA',
  500: '#7C3AED', 600: '#6D28D9', 700: '#5B21B6', 800: '#4C1D95', 900: '#2E1065',
};

export const green = {
  50: '#F0FDF4', 100: '#DCFCE7', 200: '#BBF7D0', 500: '#22C55E', 600: '#16A34A', 700: '#15803D', 800: '#166534',
};
export const amber = {
  50: '#FFFBEB', 100: '#FEF3C7', 200: '#FDE68A', 500: '#F59E0B', 600: '#D97706', 700: '#B45309', 800: '#92400E',
};
export const red = {
  50: '#FEF2F2', 100: '#FEE2E2', 200: '#FECACA', 500: '#EF4444', 600: '#DC2626', 700: '#B91C1C', 800: '#991B1B',
};

/**
 * Chart / data-viz palette, in role order per the reference sheet's
 * "Chart Palette" panel: Primary, Secondary, Analytical, Positive,
 * Warning, Negative, Neutral. Never assign chart colors ad hoc —
 * always pull from this array in order.
 */
export const chartPalette = [blue[500], indigo[500], violet[500], green[600], amber[600], red[600], zinc[500]];

/** Semantic layer — screens should import THIS, not the raw scales above. */
export const L = {
  // Brand
  primary: blue[500],         // filled button backgrounds (white text on this passes AA)
  primaryPressed: blue[600],
  primaryDisabled: blue[300],
  /** Text/icon-on-white use of the primary hue. The reference sheet's contrast
   *  table calls for Blue 600 (6.09:1), not Blue 500, for blue TEXT on a white
   *  surface — Blue 500 is for filled button backgrounds only. */
  primaryText: blue[600],
  secondary: indigo[500],     // = existing T.primary — header bg, kept for continuity with Home/Profile
  secondaryDark: indigo[900], // = existing T.header
  chart: violet[500],         // analytics / progress rings & bars ("Analytical" role)

  // Surfaces — reference sheet: Light Mode Page Background #F4F4F5 (Zinc 100)
  page: zinc[100],
  card: '#FFFFFF',
  elevated: '#FFFFFF',
  border: zinc[200],          // reference sheet: Border #E4E4E7
  borderSubtle: zinc[100],

  // Text
  ink: zinc[900],
  sub: zinc[600],
  faint: zinc[500],
  disabled: zinc[400],

  /* Semantic status — reference sheet's Contrast Accessibility (AA) table:
     Green 700 (4.81:1), Amber 800 (5.21:1), Red 700 (5.49:1) are the
     text-safe shades on white; the 500/600 shades are for icons/fills. */
  success: { fg: green[700], bg: green[100], border: green[200], solid: green[600] },
  warning: { fg: amber[800], bg: amber[100], border: amber[200], solid: amber[600] },
  error:   { fg: red[700],   bg: red[100],   border: red[200],   solid: red[600] },
  info:    { fg: blue[700],  bg: blue[100],  border: blue[200],  solid: blue[600] },

  /* Gradients — the reference sheet shows two distinct gradient roles, not one:
     "Primary Gradient" (Blue → deeper Blue) for standard headers/nav, and a
     separate "Analytical Gradient" (Indigo → Violet) reserved for
     analytics-flavoured surfaces. Screens should pick the one matching their
     role rather than defaulting to a Blue→Indigo→Violet wash everywhere. */
  gradientPrimary: [blue[500], blue[700]] as [string, string],
  gradientAnalytical: [indigo[500], violet[600]] as [string, string],

  // Glass control overlay (used ONLY on header controls over a gradient, never main content cards)
  glassBg: 'rgba(255,255,255,0.14)',
  glassBorder: 'rgba(255,255,255,0.28)',

  // Spacing (4px rhythm)
  space: { xs: 4, sm: 8, md: 12, base: 16, lg: 20, xl: 24, xxl: 32 },

  // Radius — reference sheet: Small 8 / Medium 12 / Large 16 / Extra Large 20
  radius: { sm: 8, md: 12, lg: 16, xl: 20 },

  /* Shadows — reference sheet's Shadows panel: zinc-900-tinted, three steps.
     Subtle  0 1px 3px  rgba(24,24,27,.04)
     Medium  0 4px 12px rgba(24,24,27,.06)
     Large   0 10px 24px rgba(24,24,27,.10) */
  shadowSubtle: { shadowColor: zinc[900], shadowOpacity: 0.04, shadowRadius: 3,  shadowOffset: { width: 0, height: 1 },  elevation: 1 },
  shadowMedium: { shadowColor: zinc[900], shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 4 },  elevation: 3 },
  shadowLarge:  { shadowColor: zinc[900], shadowOpacity: 0.10, shadowRadius: 24, shadowOffset: { width: 0, height: 10 }, elevation: 6 },
};
