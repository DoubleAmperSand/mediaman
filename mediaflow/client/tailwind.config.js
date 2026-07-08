/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        surface: {
          950: '#0d1117',
          900: '#161b22',
          800: '#21262d',
          700: '#2d333b',
          600: '#373e47',
        },
        border: '#30363d',
        text: {
          primary: '#e6edf3',
          secondary: '#8b949e',
          muted: '#484f58',
        }
      }
    }
  },
  plugins: []
};
