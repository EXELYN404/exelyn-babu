/** @type {import('tailwindcss').Config} */
const path = require('node:path');

module.exports = {
  content: [path.join(__dirname, 'index.html'), path.join(__dirname, 'src/**/*.{js,jsx}')],
  theme: {
    extend: {
      colors: {
        void: '#050507',
        obsidian: '#0B0D12',
        line: '#1E212B',
        'line-strong': '#2A2F3D',
        primary: '#F3F4F6',
        secondary: '#8E95A5',
        muted: '#525866',
        emerald: '#6EE7B7',
        blue: '#93C5FD',
      },
      fontFamily: {
        sans: ['Inter', 'Geist', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', '"Geist Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
    },
  },
  plugins: [],
};
