import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#090c11',
        surface: {
          DEFAULT: '#0f141c',
          elevated: '#141b25',
          hover: '#192230',
        },
        border: {
          DEFAULT: '#222d3d',
          subtle: '#1a2330',
          strong: '#334155',
        },
        ink: {
          DEFAULT: '#e6edf5',
          secondary: '#9aa8ba',
          muted: '#6c7a8d',
        },
        accent: {
          DEFAULT: '#38bdf8',
          hover: '#7dd3fc',
          muted: '#0c2d42',
        },
        status: {
          healthy: '#22c55e',
          degraded: '#f59e0b',
          down: '#ef4444',
          unknown: '#64748b',
          paused: '#94a3b8',
        },
        severity: {
          critical: '#ef4444',
          high: '#f97316',
          medium: '#eab308',
          low: '#38bdf8',
          info: '#94a3b8',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      fontSize: {
        '2xs': ['0.6875rem', { lineHeight: '1rem' }],
      },
    },
  },
  plugins: [],
};

export default config;
