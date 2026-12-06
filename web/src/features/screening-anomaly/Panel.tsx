/**
 * 异动清单：按检测窗口分三组展示。
 *
 * - 近一年公告（`1y`）：日期 + 标题（可点开原文）+ 来源
 * - 近一季行业（`1q`）：行业 + 季度涨跌
 * - 当月价格（`1m`）：日期 + 名称 + 单日涨跌
 *
 * 只陈列事实，不解释原因：不在这里写「因为…所以…」。
 * 免责声明与被丢弃条数都来自后端 `notes`，不自己编。
 */

import { TermNote } from "../../components/TermNote";
import type { PanelProps } from "../../core/features";

type Anomaly = {
  code: string;
  name: string;
  date: string;
  kind: "price" | "volume" | "relative" | "industry" | "notice";
  value: number;
  note: string;
  window: "1m" | "1q" | "1y";
  source: string;
  url: string;
};

type AnomalyData = { anomalies?: Anomaly[]; count?: number };

const GROUPS: { window: Anomaly["window"]; title: string; hint: string }[] = [
  { window: "1y", title: "近一年公告", hint: "持仓个股与基金自身的重要公告" },
  { window: "1q", title: "近一季行业", hint: "持仓行业的季度涨跌" },
  { window: "1m", title: "当月价格", hint: "持仓个股的单日涨跌" },
];

/** 后端已保证 http(s)，这里再挡一道：不让 javascript: 之类的协议进 href。 */
function safeUrl(url: string): string | undefined {
  return url.startsWith("http://") || url.startsWith("https://") ? url : undefined;
}

function pct(value: number): string {
  return `${(value * 100).toFixed(2)}%`;
}

function tone(value: number): string {
  if (value > 0) return "text-red-600";
  if (value < 0) return "text-emerald-600";
  return "text-ink-700";
}

function NoticeRow({ item }: { item: Anomaly }) {
  const href = safeUrl(item.url);
  return (
    <li className="border-t border-ink-100 pt-2.5 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="num type-caption text-ink-600">{item.date}</span>
        <span className="type-caption text-ink-600">{item.name}</span>
      </div>
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-0.5 block text-sm text-ink-900 underline decoration-ink-300 underline-offset-2 hover:decoration-ink-700"
        >
          {item.note}
        </a>
      ) : (
        <p className="mt-0.5 text-sm text-ink-900">{item.note}</p>
      )}
      {item.source && <p className="mt-0.5 type-caption text-ink-600">来源：{item.source}</p>}
    </li>
  );
}

function QuantRow({ item }: { item: Anomaly }) {
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t border-ink-100 pt-2.5 first:border-t-0 first:pt-0">
      <div className="min-w-0">
        <p className="text-sm text-ink-900">
          {item.name}
          {item.date && <span className="ml-2 num type-caption text-ink-600">{item.date}</span>}
        </p>
        <p className="type-caption text-ink-600">{item.note}</p>
      </div>
      <span className={`num type-h3 ${tone(item.value)}`}>{pct(item.value)}</span>
    </li>
  );
}

export default function Panel({ result }: PanelProps) {
  if (!result || result.status === "stub") {
    return (
      <div className="card border-dashed">
        <h3 className="type-h3 text-ink-900">
          <TermNote term="anomaly">异动清单</TermNote>
        </h3>
        <p className="mt-2 type-caption text-ink-600">{result?.notes?.[0] ?? "该规则尚未接入"}</p>
      </div>
    );
  }

  if (result.status === "error") {
    return (
      <div className="card border-red-200">
        <h3 className="type-h3 text-ink-900">异动清单</h3>
        <p className="mt-2 type-caption text-red-700">{result.error ?? "执行失败"}</p>
      </div>
    );
  }

  const data = (result.data ?? {}) as AnomalyData;
  const anomalies = data.anomalies ?? [];
  const notes = result.notes ?? [];
  // 免责声明是后端给的口径文案，单独放底部，不混进筛选说明
  const disclaimer = notes.find((note) => note.includes("不构成投资建议"));
  const explanations = notes.filter((note) => note !== disclaimer);

  return (
    <div className="card space-y-4">
      <div className="flex items-baseline justify-between gap-4">
        <h3 className="type-h3 text-ink-900">
          <TermNote term="anomaly">异动清单</TermNote>
        </h3>
        <span className="num type-caption text-ink-600">{anomalies.length} 条</span>
      </div>

      {anomalies.length === 0 ? (
        <p className="type-caption text-ink-600">本期未检出异动。</p>
      ) : (
        GROUPS.map((group) => {
          const items = anomalies.filter((item) => item.window === group.window);
          if (items.length === 0) return null;
          return (
            <section key={group.window} className="space-y-2">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <h4 className="type-caption font-medium text-ink-700">{group.title}</h4>
                <span className="type-caption text-ink-600">{group.hint}</span>
              </div>
              <ul className="space-y-2.5">
                {items.map((item, index) =>
                  item.kind === "notice" ? (
                    <NoticeRow key={`${item.code}-${item.date}-${index}`} item={item} />
                  ) : (
                    <QuantRow key={`${item.code}-${item.date}-${index}`} item={item} />
                  ),
                )}
              </ul>
            </section>
          );
        })
      )}

      {explanations.length > 0 && (
        <ul className="space-y-1 rounded-lg bg-ink-100/60 p-3 type-caption leading-relaxed text-ink-700">
          {explanations.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}

      {disclaimer && <p className="type-caption text-ink-600">{disclaimer}</p>}
    </div>
  );
}
