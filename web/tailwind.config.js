/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // slate 色阶。600 用于辅助文字：500（#64748b）在白底只有 4.76:1，
        // 12px 小字长时间阅读吃力；600（#475569）为 7.58:1。
        // 200 用于表头分隔线，比 100 稍重，层级更清楚。
        ink: {
          900: "#0f172a",
          700: "#334155",
          600: "#475569",
          500: "#64748b",
          300: "#cbd5e1",
          200: "#e2e8f0",
          100: "#f1f5f9",
        },
      },
      fontFamily: {
        sans: [
          "-apple-system",
          "BlinkMacSystemFont",
          "PingFang SC",
          "Microsoft YaHei",
          "sans-serif",
        ],
      },
    },
  },
  plugins: [],
};
