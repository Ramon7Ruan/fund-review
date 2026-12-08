/**
 * 背景装饰：粉色渐变 + 一朵写意国画牡丹。
 *
 * 牡丹寓意「花开富贵、财源广进」。它是背景，不是内容：
 * 半透明、不可交互、固定在右下角，不遮挡任何可读文字。
 *
 * 素材是 AI 以参考国画为输入生成的写意牡丹，已按亮度与饱和度联合判定抠掉
 * 宣纸底并羽化边缘，所以叠在粉色渐变上不会出现白边。
 *
 * 用 WebP 而不是 PNG：同一张图 1.63 MB → 148 KB。
 * 实际显示 380–480 CSS px（2x 屏最多 960 px），按 960 px 输出即可，
 * 1024 px 的 PNG 属于用错格式——照片类图像用 PNG 存，体积是压缩格式的十倍。
 *
 * 与 `PeonyMark` 的关系：那边是空态卡片里的一次性小插画（180 px），
 * 这边是全站背景。同一张素材、两个职责，不冲突——空态时背景被白卡片压住大半，
 * 有数据之后插画消失、只留背景。
 */

/** 素材逻辑尺寸，供 <img> 占位，避免图未到时布局跳动 */
const SIZE = 960;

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
        src="/assets/peony.webp?v=2"
        alt=""
        width={SIZE}
        height={SIZE}
        className="absolute -bottom-20 -right-20 h-[380px] w-[380px] opacity-75 sm:h-[480px] sm:w-[480px]"
      />
    </div>
  );
}
