import { useEffect, useState } from "react";

import { StatusBadge } from "../components/StatusBadge";
import { api, type PluginMeta } from "../core/api";
import { features } from "../core/features";

export function PluginsPage() {
  const [items, setItems] = useState<PluginMeta[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .plugins()
      .then((res) => setItems(res.items))
      .catch((err: Error) => setError(err.message));
  }, []);

  return (
    <div className="space-y-4">
      <div className="card">
        <h2 className="type-h2 text-ink-900">后端已加载插件</h2>
        <p className="mt-1 text-xs text-ink-500">
          这里列出 engine/plugins 下所有被发现的插件。新增目录后刷新即可看到。
        </p>
      </div>

      {error && (
        <div className="card border-red-200">
          <p className="text-xs text-red-700">{error}</p>
        </div>
      )}

      <div className="card overflow-x-auto">
        <table className="table-base">
          <thead className="table-head">
            <tr>
              <th>插件 id</th>
              <th>标题</th>
              <th>状态</th>
              <th className="text-right">耗时</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody className="table-body">
            {items.map((item) => (
              <tr key={item.id}>
                <td className="font-mono">{item.id}</td>
                <td>{item.title}</td>
                <td>
                  <StatusBadge status={item.status} />
                </td>
                <td className="table-cell-num text-ink-600">
                  {typeof item.load_ms === "number" ? `${item.load_ms} ms` : "—"}
                </td>
                <td className="text-ink-600">{item.error || item.description}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card">
        <h2 className="type-h2 text-ink-900">前端已发现视图</h2>
        <p className="mt-1 text-xs text-ink-500">
          由 import.meta.glob 自动收集 src/features 下的目录，无需注册。
        </p>
        <ul className="mt-3 space-y-2 text-xs">
          {features.map((feature) => (
            <li key={feature.id} className="flex items-center justify-between gap-4">
              <span className="font-mono text-ink-700">{feature.id}</span>
              <span className="text-ink-500">
                {feature.title} · 顺序 {feature.order} · 目录 {feature.dir}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
