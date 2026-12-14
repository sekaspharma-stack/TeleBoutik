/** @type {import('tailwindcss').Config} */
export default {
  // Mode sombre piloté par la classe `dark` posée sur <html> (voir src/lib/theme.ts).
  darkMode: 'class',
  // Les variantes hover: ne s'appliquent que sur les appareils qui survolent réellement (souris/trackpad).
  // Évite le « survol collant » sur tablette/smartphone : au toucher, le retour visuel passe par :active.
  future: { hoverOnlyWhenSupported: true },
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        primary: {
          50: '#effafa',
          100: '#d4f1f0',
          200: '#ade3e2',
          300: '#79cecf',
          400: '#3fb3b6',
          500: '#1f999c',
          600: '#0f7d82',
          700: '#0b6568',
          800: '#0c5154',
          900: '#0c4144',
          950: '#062a2c',
        },
        ink: {
          700: '#162c33',
          800: '#0f2127',
          900: '#0a181d',
          950: '#061115',
        },
        accent: {
          50: '#fffbeb',
          100: '#fef3c7',
          200: '#fde68a',
          300: '#fcd34d',
          400: '#fbbf24',
          500: '#f59e0b',
          600: '#d97706',
          700: '#b45309',
          800: '#92400e',
          900: '#78350f',
        },
        success: {
          50: '#ecfdf5',
          100: '#d1fae5',
          500: '#10b981',
          600: '#059669',
          700: '#047857',
        },
        warning: {
          50: '#fffbeb',
          100: '#fef3c7',
          500: '#f59e0b',
          600: '#d97706',
        },
        error: {
          50: '#fef2f2',
          100: '#fee2e2',
          500: '#ef4444',
          600: '#dc2626',
          700: '#b91c1c',
        },
      },
      fontFamily: {
        display: ['Plus Jakarta Sans', 'Manrope', 'system-ui', '-apple-system', 'sans-serif'],
        sans: ['Manrope', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
      boxShadow: {
        sm: '0 1px 2px 0 rgb(12 27 34 / 0.04)',
        DEFAULT: '0 1px 3px 0 rgb(12 27 34 / 0.06), 0 1px 2px -1px rgb(12 27 34 / 0.04)',
        md: '0 4px 12px -2px rgb(12 27 34 / 0.07), 0 2px 4px -2px rgb(12 27 34 / 0.04)',
        lg: '0 12px 24px -6px rgb(12 27 34 / 0.1), 0 4px 8px -4px rgb(12 27 34 / 0.05)',
        xl: '0 20px 40px -10px rgb(12 27 34 / 0.14), 0 8px 16px -8px rgb(12 27 34 / 0.06)',
        '2xl': '0 28px 60px -12px rgb(6 17 21 / 0.28)',
        ring: '0 0 0 3px rgb(15 125 130 / 0.18)',
      },
      transitionTimingFunction: {
        smooth: 'cubic-bezier(0.2, 0.7, 0.2, 1)',
      },
    },
  },
  plugins: [],
};
