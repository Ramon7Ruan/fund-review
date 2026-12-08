/**
 * 组合持仓明细（v0.8）。
 *
 * 与「收益拆解」共用同一份穿透结果，差别只有排序：
 *   · 拆解按**贡献**排，回答「谁赚了钱」
 *   · 明细按**权重**排，回答「我持有什么」
 *
 * 所以这里不重复展示收益与贡献列——那些在拆解表里，重复只会让两张表都变宽。
 */

import { useState } from "react";

import type { PortfolioHoldingsDetail, PenetratedPosition } from "../../core/api";
import { pct } from "./format";

/** 默认展示行数；明细是查阅性质，比拆解可以多给一些 */
const PREVIEW = 20;

function sourceText(item: PenetratedPosition): string {
  const codes = item.sources.map((source) => source.fund_code);
  if (codes.length === 1) return codes[0];
  return `${codes.length} 只基金`;
}

function DetailRow({ item }: { item: PenetratedPosition }) {
  return (
    <tr className="table-body">
      <td className="table-cell">
        <span className="text-ink-900">{item.name}</span>
        <span className="ml-2 font-mono type-caption text-ink-600">{item.code}</span>
      </td>
      <td className="table-cell text-ink-600">{item.industry}</td>
      <td className="table-cell-num num text-ink-900">{pct(item.pen_weight)}</td>
      <td className="table-cell text-ink-600">{sourceText(item)}</td>
      <td className="table-cell type-caption text-ink-600">{item.quarter || "—"}</td>
    </tr>
  );
}

export function HoldingsDetail({ data }: { data: PortfolioHoldingsDetail | null }) {
  const [expanded, setExpanded] = useState(false);

  if (!data) {
    return (
      <section className="card" aria-labelledby="portfolio-holdings-detail">
        <h2 id="portfolio-holdings-detail" className="type-h2 text-ink-900">
          持仓明细（穿透）
        </h2>
        <p className="mt-2 type-caption text-ink-600">
          这次没有可穿透的持仓：组合可能没有股票持仓（货币、债券基金），
          或持仓数据不可用。后者会在上方列出原因。
        </p>
      </section>
    );
  }

  if (data.items.length === 0) {
    return (
      <section className="card" aria-labelledby="portfolio-holdings-detail">
        <h2 id="portfolio-holdings-detail" className="type-h2 text-ink-900">
          持仓明细（穿透）
        </h2>
        <p className="mt-2 type-caption text-ink-600">组合没有可穿透的披露持仓。</p>
      </section>
    );
  }

  const rows = expanded ? data.items : data.items.slice(0, PREVIEW);

  return (
    <section className="card space-y-3" aria-labelledby="portfolio-holdings-detail">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="portfolio-holdings-detail" className="type-h2 text-ink-900">
          持仓明细（穿透）
        </h2>
        <p className="type-caption text-ink-600">
          {data.stock_count} 只个股 · 来自 {data.fund_count} 只基金 · 合计{" "}
          <b className="num">{pct(data.coverage)}</b>
        </p>
      </div>

      <div className="overflow-x-auto">
        <table className="table-base">
          <thead>
            <tr className="table-head">
              <th className="table-cell">个股</th>
              <th className="table-cell">行业</th>
              <th className="table-cell-num">穿透权重</th>
              <th className="table-cell">来源基金</th>
              <th className="table-cell">披露期</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((item) => (
              <DetailRow key={item.code} item={item} />
            ))}
          </tbody>
          <tfoot>
            <tr className="table-foot">
              <td className="table-cell" colSpan={2}>
                穿透合计
              </td>
              <td className="table-cell-num num">{pct(data.coverage)}</td>
              <td className="table-cell" colSpan={2}>
                未覆盖 {pct(data.uncovered)}（前十大之外、债券与现金）
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {data.items.length > PREVIEW && (
        <button
          type="button"
          className="type-caption text-ink-700 underline decoration-ink-300 underline-offset-2 hover:decoration-ink-700"
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
        >
          {expanded ? "收起" : `展开全部 ${data.items.length} 只个股`}
        </button>
      )}

      <p className="type-caption leading-relaxed text-ink-600">
        按穿透权重排序。收益与贡献见上方「收益拆解」，同一份数据不重复展示。
      </p>
    </section>
  );
}
