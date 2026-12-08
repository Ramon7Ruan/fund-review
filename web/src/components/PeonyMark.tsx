/**
 * 空态插画：一朵写实牡丹。
 *
 * 和 `PeonyBackdrop`（全站背景）用的是同一张素材，但**必须明显弱于背景那朵**：
 * 空态时两朵会同时出现在一个视口里（背景在右下角、插画在卡片中央），
 * 同形态同尺寸地摆着就成了「同一张图贴了两遍」。
 *
 * 所以这里刻意压低一档——140px、不透明度 0.45。它只负责给空态一点温度，
 * 读到「填好上面的持仓」就够了，不该跟背景那朵争注意力。
 *
 * 素材沿用 v0.8.2 已压好的 960px WebP（147.9 KB），不重复压一版。
 * 明确写 width/height：图片加载完成时不会把下面的文案顶下去。
 */

export function PeonyMark() {
  return (
    <img
      // 必须与 PeonyBackdrop 用**完全同一个 URL**：浏览器按完整 URL 建缓存条目，
      // 一处带查询参数、一处不带，会让这 148 KB 在首屏下载两次。
      src="/assets/peony.webp?v=2"
      alt=""
      aria-hidden
      width={140}
      height={140}
      className="mx-auto h-[140px] w-[140px] opacity-45"
    />
  );
}
