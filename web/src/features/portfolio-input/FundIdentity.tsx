import { useEffect, useState } from "react";

import { api, type FundInfo } from "../../core/api";

/**
 * 名称查询超时。基本信息接口与净值、持仓共用 akshare 的进程级串行锁，
 * 组合抓取占锁时这个请求会排队——12 秒太紧，超时不该是常态。
 */
const TIMEOUT_MS = 30000;

type Lookup = { code: string; info?: FundInfo; failed: boolean };

export function FundIdentity({ code }: { code?: string }) {
  const [lookup, setLookup] = useState<Lookup>();
  /** 手动重试计数：失败之后代码不变也要能重新发请求。 */
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!code) return;
    const controller = new AbortController();
    let current = true;
    const debounce = window.setTimeout(async () => {
      const timeout = window.setTimeout(() => controller.abort(), TIMEOUT_MS);
      try {
        const info = await api.fund(code, controller.signal);
        if (current) setLookup({ code, info, failed: Boolean(info.degraded) });
      } catch {
        if (current) setLookup({ code, failed: true });
      } finally {
        window.clearTimeout(timeout);
      }
    }, 250);
    return () => {
      current = false;
      window.clearTimeout(debounce);
      controller.abort();
    };
  }, [code, attempt]);

  if (!code) return null;
  const state = lookup?.code === code ? lookup : undefined;
  const name = state?.info?.name?.trim();
  const known = Boolean(state && !state.failed && name && name !== code);

  return (
    <div role="status" className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-ink-500">
      {!state ? "正在查询基金信息…" : known ? (
        <>
          <strong className="text-ink-700">{name}</strong>
          <span>· {state.info?.type || "类型未提供"}</span>
          {state.info?.stale && <span>（来自过期缓存）</span>}
        </>
      ) : (
        <>
          <span>基金信息不可用，其他基金仍可继续配置</span>
          <button
            type="button"
            className="underline"
            onClick={() => {
              setLookup(undefined);
              setAttempt((n) => n + 1);
            }}
          >
            重试查询
          </button>
        </>
      )}
    </div>
  );
}
