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
        //   · 行业比重条
        // 涨跌数字必须用红绿（见 format.ts 的 TONE_CLASS），链接用 ink-900 + 下划线。
        // 混用会让用户把「强调」误读成「涨跌」。
        //
        // 用琥珀金而非靛蓝：月度回顾的终局是导出 PDF 交给客户，
        // 靛蓝是互联网产品的语感，金褐更接近印刷品。关键是它离红绿都足够远，
        // 不会和「涨」的红色抢同一个语义位。
        accent: {
          600: "#b45309",
          500: "#d97706",
          100: "#fde68a",
          50: "#fffbeb",
        },
        // 页面底色。取 PeonyBackdrop 粉色渐变的起点色（#fff5f5），
        // 这样渐变层未渲染/被遮住时露出的也是同一色，不会在卡片四周
        // 露出一圈灰底。顶栏用 bg-paper/85 半透明，跟着这个色走。
        paper: "#fff5f5",
      },
      fontFamily: {
        sans: [
          "-apple-system",
          "BlinkMacSystemFont",
          "PingFang SC",
          "Microsoft YaHei",
          "sans-serif",
        ],
        // 只给页面大标题与报告封面用。数据、表格、正文一律无衬线——
        // 数字用宋体在小字号下笔画会糊。
        serif: ["Songti SC", "Noto Serif SC", "STSong", "SimSun", "serif"],
      },
    },
  },
  plugins: [],
};
