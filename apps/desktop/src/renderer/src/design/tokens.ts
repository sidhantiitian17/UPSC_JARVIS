/**
 * Design tokens from agents/project/DESIGN.md: Graphite (dark), Graphite in complete black, and Kaanch (light).
 * main.css must contain the same values (enforced by tokens.test.ts). `accentContrast` is the text colour
 * used ON the accent colour.
 */
export const tokens = {
  dark: {
    bg: '#1D1E21',
    surface: '#27292D',
    surface2: '#303338',
    text: '#ECEEF0',
    textMuted: '#A9AEB5',
    accent: '#F0A544',
    accentContrast: '#17181A',
    info: '#8AB9FF',
    success: '#6CC79A',
    warning: '#E8C25A',
    danger: '#FF9C94',
    line: '#3C3F45'
  },
  black: {
    bg: '#000000',
    surface: '#141517',
    surface2: '#1E2023',
    text: '#ECEEF0',
    textMuted: '#9A9FA6',
    accent: '#F0A544',
    accentContrast: '#17181A',
    info: '#8AB9FF',
    success: '#6CC79A',
    warning: '#E8C25A',
    danger: '#FF9C94',
    line: '#2C2E32'
  },
  light: {
    bg: '#DFE8EF',
    surface: '#F8FBFC',
    surface2: '#D3DEE6',
    text: '#10232E',
    textMuted: '#3D5361',
    accent: '#1A6447',
    accentContrast: '#FFFFFF',
    info: '#1D5591',
    success: '#17613F',
    warning: '#6F4A08',
    danger: '#A3262C',
    line: '#B9C8D2'
  }
} as const
