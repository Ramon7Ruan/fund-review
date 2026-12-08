/**
 * 首页异动时间轴。
 *
 * 按日期倒序把公告、价格、行业三类异动排成一条时间线，日期作为分组标题。
 * 「哪一天发生了什么」是这个组件唯一要回答的问题。
 *
 * 强调色（accent）只用于非涨跌类标记：公告节点圆点、公告类型标签、筛选芯片选中态。
 * 涨跌数字一律红涨绿跌，链接用 ink-900 + 下划线，避免和红绿抢注意力。
 */

import { useMemo, useState } from "react";

import type { PortfolioAnomaly, PortfolioAnomalies } from "../../core/api";

type Filter = "all" | "notice" | "price" | "industry";

/**
 * 首页是 30 秒速览，只给最显著的若干条；组合分析页给完整清单。
 * 不传 `limit` 就是完整模式。
 *
 * 截取口径与后端一致：公告按日期倒序，价格按涨跌幅度绝对值降序，行业全取
 * （行业异动本来就少，通常 0–2 条）。
 */
export type TimelineLimit = { notice: number; price: number; industry: number };

export const HOME_LIMIT: TimelineLimit = { notice: 6, price: 6, industry: 99 };

const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "notice", label: "公告" },
  { key: "price", label: "价格" },
  { key: "industry", label: "行业" },
];

/** 只用于给公告打一个可读的类型标签，不参与筛选——筛选由后端关键词决定。 */
const NOTICE_TAGS: [string, string][] = [
  ["回购", "回购"],
  ["增持", "增持"],
  ["减持", "减持"],
  ["分红", "分红"],
  ["派息", "分红"],
  ["利润分配", "分红"],
  ["业绩预", "业绩"],
  ["业绩快报", "业绩"],
  ["重组", "重组"],
  ["收购", "收购"],
  ["立案", "监管"],
  ["处罚", "监管"],
  ["问询", "监管"],
  ["诉讼", "诉讼"],
  ["停牌", "停牌"],
  ["基金经理", "基金经理"],
  ["股权激励", "激励"],
  ["员工持股", "持股计划"],
];

function tagOf(title: string): string | null {
  for (const [keyword, label] of NOTICE_TAGS) {
    if (title.includes(keyword)) return label;
  }
  return null;
}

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

function NoticeItem({ item }: { item: PortfolioAnomaly }) {
  const href = safeUrl(item.url);
  const tag = tagOf(item.note);
  return (
    <li className="relative border-l-2 border-ink-200 pb-4 pl-4 last:pb-0">
      <span
        aria-hidden
        className="absolute -left-[5px] top-[0.35rem] h-2 w-2 rounded-full bg-accent-600 ring-2 ring-white"
      />
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="block type-body text-ink-900 underline decoration-ink-300 underline-offset-2 hover:decoration-ink-700"
        >
          {item.note}
        </a>
      ) : (
        <p className="type-body text-ink-900">{item.note}</p>
      )}
      <p className="mt-1 flex flex-wrap items-center gap-x-2 type-caption text-ink-600">
        {tag && <span className="rounded bg-accent-50 px-1.5 py-0.5 text-accent-600">{tag}</span>}
        <span>{item.name}</span>
        {item.source && <span>· {item.source}</span>}
      </p>
    </li>
  );
}

function QuantItem({ item }: { item: PortfolioAnomaly }) {
  return (
    <li className="relative flex items-baseline justify-between gap-4 border-l-2 border-ink-200 pb-4 pl-4 last:pb-0">
      <span
        aria-hidden
        className="absolute -left-[5px] top-[0.35rem] h-2 w-2 rounded-full bg-ink-300 ring-2 ring-white"
      />
      <div className="min-w-0">
        <p className="type-body text-ink-900">{item.name}</p>
        <p className="type-caption text-ink-600">{item.note}</p>
      </div>
      <span className={`num type-h3 shrink-0 ${tone(item.value)}`}>{pct(item.value)}</span>
    </li>
  );
}

export function AnomalyTimeline({
  anomalies,
  limit,
}: {
  anomalies: PortfolioAnomalies | null;
  /** 传了就按类型截取；不传是完整清单 */
  limit?: TimelineLimit;
}) {
  const [filter, setFilter] = useState<Filter>("all");

  const items = anomalies?.items ?? [];
  const notes = anomalies?.notes ?? [];

  // 先按类型截取，再按筛选过滤——顺序反了会让「全部」和「公告」看到不同的集合
  const capped = useMemo(() => {
    if (!limit) return items;
    const notices = items
      .filter((item) => item.kind === "notice")
      .sort((a, b) => (a.date < b.date ? 1 : -1))
      .slice(0, limit.notice);
    const prices = items
      .filter((item) => item.kind === "price")
      .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
      .slice(0, limit.price);
    const industries = items.filter((item) => item.kind === "industry").slice(0, limit.industry);
    return [...notices, ...prices, ...industries];
  }, [items, limit]);

  const hidden = items.length - capped.length;

  const visible = useMemo(
    () => (filter === "all" ? capped : capped.filter((item) => item.kind === filter)),
    [capped, filter],
  );

  // 按日期倒序分组；行业异动没有具体日期，单独归到「行业」组
  const groups = useMemo(() => {
    const byDate = new Map<string, PortfolioAnomaly[]>();
    for (const item of visible) {
      const key = item.date || "行业季度";
      const bucket = byDate.get(key);
      if (bucket) bucket.push(item);
      else byDate.set(key, [item]);
    }
    return [...byDate.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
  }, [visible]);

  // 免责声明单独放底部，不混进筛选说明
  const disclaimer = notes.find((note) => note.includes("不构成投资建议"));
  const explanations = notes.filter((note) => note !== disclaimer);

  if (!anomalies) return null;

  return (
    <section className="card space-y-4" aria-labelledby="home-anomaly">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="home-anomaly" className="type-h2 text-ink-900">
          近一月动态
        </h2>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="按类型筛选">
          {FILTERS.map((option) => {
            const active = filter === option.key;
            return (
              <button
                key={option.key}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(option.key)}
                className={
                  active
                    ? "rounded-full bg-accent-600 px-3 py-1 type-caption text-white"
                    : "rounded-full border border-ink-200 px-3 py-1 type-caption text-ink-600 hover:border-ink-300"
                }
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>

      {items.length === 0 ? (
        <p className="type-caption text-ink-600">本期未检出异动。</p>
      ) : visible.length === 0 ? (
        <p className="type-caption text-ink-600">该类型下没有异动。</p>
      ) : (
        <div className="space-y-5">
          {groups.map(([date, groupItems]) => (
            <div key={date}>
              {/* 日期做成「日期 + 细线」的编辑式分节线：
                  纯文字小标题在长列表里会被上面的条目吸走，看不清换天了。 */}
              <h3 className="mb-2.5 flex items-center gap-3 type-caption font-medium text-ink-600">
                <span className="num">{date}</span>
                <span aria-hidden className="h-px flex-1 bg-ink-100" />
              </h3>
              <ul className="ml-1">
                {groupItems.map((item, index) =>
                  item.kind === "notice" ? (
                    <NoticeItem key={`${item.code}-${item.date}-${index}`} item={item} />
                  ) : (
                    <QuantItem key={`${item.code}-${item.date}-${index}`} item={item} />
                  ),
                )}
              </ul>
            </div>
          ))}
        </div>
      )}

      {hidden > 0 && (
        <p className="type-caption text-ink-600">
          另有 <b className="num">{hidden}</b> 条未展示，完整清单见组合分析页。
        </p>
      )}

      {explanations.length > 0 && (
        <ul className="space-y-1 rounded-lg bg-ink-100/60 p-3 type-caption leading-relaxed text-ink-700">
          {explanations.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}

      {disclaimer && <p className="type-caption text-ink-600">{disclaimer}</p>}
    </section>
  );
}
