/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          'Segoe UI',
          'system-ui',
          '-apple-system',
          'BlinkMacSystemFont',
          'Roboto',
          'sans-serif',
        ],
        mono: ['Consolas', 'Monaco', 'Courier New', 'monospace'],
      },
      colors: {
        surface: {
          DEFAULT: '#f4f5f7',
          raised: '#ffffff',
          // Also the login screen's dark side panel (LoginForm.jsx) — do not
          // repoint these two at the new sidebar palette below, and do not
          // rename them; sidebar-only tokens live under `sidebar.*` instead.
          sidebar: '#1a1d23',
          'sidebar-hover': '#252a33',
          border: '#d8dce3',
          muted: '#6b7280',
          accent: '#2563eb',
        },
        sidebar: {
          bg: '#11161D',
          text: '#F4F6F8',
          'text-muted': '#8B95A3',
          'text-section': '#66717F',
          border: 'rgba(255,255,255,0.06)',
          hover: 'rgba(255,255,255,0.04)',
          active: 'rgba(37,99,235,0.10)',
        },
      },
      borderRadius: {
        sm: '2px',
        DEFAULT: '4px',
        md: '4px',
        lg: '6px',
      },
      boxShadow: {
        panel: '0 1px 0 rgba(0,0,0,0.06)',
      },
      // Motion for the public landing page only. Every use is paired with motion-reduce:animate-none.
      keyframes: {
        drift: { '0%, 100%': { transform: 'translate3d(0,0,0) scale(1)' }, '50%': { transform: 'translate3d(4%,-5%,0) scale(1.1)' } },
        floaty: { '0%, 100%': { transform: 'translateY(0)' }, '50%': { transform: 'translateY(-8px)' } },
        popin: { '0%': { opacity: '0', transform: 'translateY(10px) scale(0.96)' }, '100%': { opacity: '1', transform: 'translateY(0) scale(1)' } },
        glow: { '0%, 100%': { boxShadow: '0 0 0 0 rgba(251,191,36,0.45)' }, '60%': { boxShadow: '0 0 0 10px rgba(251,191,36,0)' } },
        bars: { '0%': { transform: 'scaleX(0.15)' }, '60%, 100%': { transform: 'scaleX(1)' } },
        knob: { '0%, 40%': { transform: 'translateX(0)' }, '55%, 100%': { transform: 'translateX(100%)' } },
        trackon: { '0%, 40%': { backgroundColor: '#cbd5e1' }, '55%, 100%': { backgroundColor: '#fbbf24' } },
        linein: { '0%, 6%': { opacity: '0', transform: 'translateY(4px)' }, '16%, 84%': { opacity: '1', transform: 'translateY(0)' }, '100%': { opacity: '0' } },
      },
      animation: {
        drift: 'drift 14s ease-in-out infinite',
        floaty: 'floaty 6s ease-in-out infinite',
        popin: 'popin 0.6s ease-out both',
        glow: 'glow 2.2s ease-out infinite',
        bars: 'bars 4s ease-in-out infinite alternate',
        knob: 'knob 4s ease-in-out infinite',
        trackon: 'trackon 4s ease-in-out infinite',
        linein: 'linein 6s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
