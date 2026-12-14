import { NavLink, Route, Routes } from "react-router-dom";

import { PeonyBackdrop } from "./components/PeonyBackdrop";
import { HomePage } from "./pages/HomePage";
import { PluginsPage } from "./pages/PluginsPage";
import { PortfolioPage } from "./pages/PortfolioPage";
import { StylePage } from "./pages/StylePage";
import { Workbench } from "./pages/Workbench";

const navClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-lg px-3 py-1.5 text-sm transition-colors ${
    isActive
      ? "bg-ink-900 text-white"
      : "text-ink-700 hover:bg-ink-100 hover:text-ink-900"
  }`;

export default function App() {
  return (
    <div className="min-h-screen">
      {/* 全站背景：粉色渐变 + 国画牡丹，固定在 -z-10，不参与任何交互。
          空态另有一张同素材的小插画（PeonyMark），两者不冲突——
          背景是氛围，插画是「还没有结果」时的一次性提示。 */}
      <PeonyBackdrop />

      <header className="sticky top-0 z-10 border-b border-ink-100 bg-paper/85 backdrop-blur-sm">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-5 py-3 sm:px-6">
          <div className="flex items-baseline gap-2">
            <span className="type-title text-ink-900">fund-review</span>
            <span className="type-caption text-ink-600">基金月度回顾</span>
          </div>
          <nav className="flex flex-wrap gap-1.5">
            <NavLink to="/" className={navClass} end>
              首页
            </NavLink>
            <NavLink to="/portfolio" className={navClass}>
              组合分析
            </NavLink>
            <NavLink to="/style" className={navClass}>
              风格自审
            </NavLink>
            <NavLink to="/workbench" className={navClass}>
              工作台
            </NavLink>
            <NavLink to="/plugins" className={navClass}>
              功能与插件
            </NavLink>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-5 py-6 sm:px-6 sm:py-8">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/portfolio" element={<PortfolioPage />} />
          <Route path="/style" element={<StylePage />} />
          <Route path="/workbench" element={<Workbench />} />
          <Route path="/plugins" element={<PluginsPage />} />
        </Routes>
      </main>

      <footer className="mx-auto max-w-6xl px-5 pb-8 pt-2 type-caption text-ink-600 sm:px-6">
        数据来源：akshare（东方财富、新浪、腾讯）。计算结果仅供参考，不构成投资建议。
      </footer>
    </div>
  );
}
