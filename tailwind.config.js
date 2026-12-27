/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#fff5ee',
          100: '#ffe7d4',
          200: '#ffcca8',
          300: '#ffa870',
          400: '#ff7b36',
          500: '#fc6011',
          600: '#e64907',
          700: '#bf3408',
          800: '#982a0e',
          900: '#7b250f'
        },
        leaf: {
          500: '#16a34a',
          600: '#15803d'
        }
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', 'sans-serif'],
        display: ['"Bricolage Grotesque"', '"Plus Jakarta Sans"', 'system-ui', 'sans-serif']
      },
      boxShadow: {
        soft: '0 8px 30px rgba(15, 23, 42, 0.06)',
        card: '0 2px 12px rgba(15, 23, 42, 0.05)'
      }
    }
  },
  plugins: []
};
