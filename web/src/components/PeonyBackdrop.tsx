/**
 * 背景装饰：粉色渐变 + 一朵写实牡丹。
 *
 * 牡丹寓意「花开富贵、财源广进」。它是背景，不是内容：
 * 半透明、不可交互、固定在右下角，不遮挡任何可读文字。
 *
 * 素材是 AI 生成的照片级牡丹（`public/assets/peony.png`），已本地抠掉白底并羽化边缘，
 * 所以叠在粉色渐变上不会出现白边。
 */

export function PeonyBackdrop() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      {/* 粉色渐变底：左上浅、右下深，视线自然落在内容区 */}
      <div
        className="absolute inset-0"
        style={{ background: "linear-gradient(135deg, #fff5f5 0%, #ffe4e6 45%, #fecdd3 100%)" }}
      />

      {/* 牡丹：右下角，部分溢出视口，像从画面外探进来。
          国画墨叶在浅粉底上对比强，透明度压到 0.75 才不会抢内容的注意力。
          查询参数是为了破浏览器缓存——素材文件名不变，改了内容用户会看到旧图。 */}
      <img
        src="/assets/peony.png?v=ink"
        alt=""
        className="absolute -bottom-20 -right-20 h-[380px] w-[380px] opacity-75 sm:h-[480px] sm:w-[480px]"
      />
    </div>
  );
}
