import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        // 品牌主色: 暗红 (朱砂红 / 酒红) - 高级感
        brand: {
          50: '#fdf2f4',
          100: '#fbe4e9',
          200: '#f5c2cf',
          300: '#ec95aa',
          400: '#dc647f',
          500: '#c0395c', // 主红
          600: '#a0254b', // 深红
          700: '#7c1d3f', // 暗红
          800: '#5a1631',
          900: '#3d1022',
          950: '#1f0811',
        },
        // 黑色系 (重要位置: 标题 / 关键文字)
        ink: {
          50: '#f8f8f8',
          100: '#ececec',
          200: '#d4d4d4',
          300: '#a8a8a8',
          400: '#7a7a7a',
          500: '#4a4a4a',
          600: '#2a2a2a',
          700: '#1a1a1a', // 主黑
          800: '#0e0e0e',
          900: '#050505',
        },
        // 金色 (点缀 + 黑金组合)
        accent: {
          50: '#fefce8',
          100: '#fef3c7',
          200: '#fde68a',
          300: '#fcd34d',
          400: '#d4a017', // 主金
          500: '#b8860b', // 古铜金
          600: '#946600',
          700: '#704d00',
          800: '#4d3500',
          900: '#2a1d00',
        },
        // 暖米白纸张色 (背景)
        paper: {
          50: '#fdfaf5', // 主背景
          100: '#f8f3e8', // 浅卡片
          200: '#f0e8d6',
          300: '#e8dcc4',
        },
        // 风险等级保留
        risk: {
          high: '#b91c1c',
          mid: '#b45309',
          low: '#15803d',
        },
      },
      fontFamily: {
        // 标题用衬线字体(法务气质),正文用思源黑体
        serif: ['"Source Han Serif SC"', '"Noto Serif SC"', '"Songti SC"', 'SimSun', 'serif'],
        sans: ['"PingFang SC"', '"Microsoft YaHei"', '"Source Han Sans SC"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', '"Source Code Pro"', 'Consolas', 'monospace'],
      },
      letterSpacing: {
        tightest: '-0.04em',
      },
      backgroundImage: {
        // 黑金渐变 (重要位置用)
        'gold-shimmer': 'linear-gradient(135deg, #d4a017 0%, #fcd34d 50%, #b8860b 100%)',
        // 暗红渐变
        'brand-dark': 'linear-gradient(135deg, #1a1a1a 0%, #3d1022 50%, #7c1d3f 100%)',
        'brand-red': 'linear-gradient(135deg, #7c1d3f 0%, #c0395c 100%)',
        // 黑金组合渐变
        'black-gold': 'linear-gradient(135deg, #0e0e0e 0%, #1a1a1a 50%, #2a1d00 100%)',
      },
      animation: {
        // 页面切换: 淡入上滑
        'fade-in-up': 'fadeInUp 0.3s ease-out',
        // 子菜单折叠: 已用 grid-rows + CSS transitions
        'slide-in': 'slideIn 0.25s ease-out',
      },
      keyframes: {
        fadeInUp: {
          '0%': { opacity: '0', transform: 'translateY(8px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        slideIn: {
          '0%': { opacity: '0', transform: 'translateX(-4px)' },
          '100%': { opacity: '1', transform: 'translateX(0)' },
        },
      },
    },
  },
  plugins: [],
};

export default config;
