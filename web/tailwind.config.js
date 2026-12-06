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
        // 强调色，只用于非涨跌类标记：
        //   · 公告类型标签（回购 / 增持 / 分红）
        //   · 时间轴上的公告节点圆点
        //   · 筛选芯片的选中态
        // 涨跌数字必须用红绿（见 format.ts 的 TONE_CLASS），链接用 ink-900 + 下划线。
        // 混用会让用户把「强调」误读成「涨跌」。
        accent: {
          600: "#4f46e5",
          500: "#6366f1",
          100: "#e0e7ff",
          50: "#eef2ff",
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
