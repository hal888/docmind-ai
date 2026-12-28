/**
 * 极简顶部导航栏组件（Header）
 *
 * 设计原则：
 * - 仅保留 3 个核心功能入口（快速体验 / 知识库问答 / 运营与嵌入），让用户一眼看懂产品结构。
 * - 右侧仅保留服务状态指示灯与中英双语切换，去除冗余下拉菜单与重复 CTA 按钮。
 */

import * as React from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Menu,
  X,
  Compass,
  MessageSquare,
  LayoutDashboard,
  Languages,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useHealth } from "@/hooks/use-health";
import { useI18n } from "@/i18n";

export function Header() {
  const [isMenuOpen, setIsMenuOpen] = React.useState(false);
  const location = useLocation();
  const { status } = useHealth();
  const { t, toggleLocale } = useI18n();

  React.useEffect(() => {
    setIsMenuOpen(false);
  }, [location.pathname]);

  const navItems = React.useMemo(
    () => [
      { href: "/", label: t.nav.home, icon: Compass },
      { href: "/chat", label: t.nav.chat, icon: MessageSquare },
      { href: "/dashboard", label: t.nav.dashboard, icon: LayoutDashboard },
    ],
    [t],
  );

  const healthColor =
    status === "connected"
      ? "bg-emerald-400"
      : status === "disconnected"
        ? "bg-rose-400"
        : "bg-amber-400 animate-pulse";

  const healthLabel =
    status === "connected"
      ? t.nav.online
      : status === "disconnected"
        ? t.nav.offline
        : t.nav.loading;

  return (
    <header className="sticky top-0 z-50 border-b border-[#242a36] bg-[#11141a]/95 backdrop-blur-sm">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <nav className="flex items-center justify-between h-14">
          {/* 简洁品牌标识 */}
          <Link to="/" className="flex items-center gap-2.5 group">
            <img
              src="/logo.svg"
              alt={t.brand.fullName}
              className="h-7 w-7"
            />
            <div className="flex items-baseline gap-2">
              <span className="text-sm sm:text-base font-semibold text-white">
                {t.brand.name}
              </span>
              <span className="hidden sm:inline text-xs text-slate-400">
                {t.brand.subName}
              </span>
            </div>
          </Link>

          {/* 桌面端 3 项核心导航 */}
          <div className="hidden md:flex items-center gap-1 rounded-lg bg-[#181c25] border border-[#262d3b] p-1">
            {navItems.map((link) => {
              const isActive = location.pathname === link.href;
              const Icon = link.icon;
              return (
                <Link
                  key={link.href}
                  to={link.href}
                  className={cn(
                    "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                    isActive
                      ? "bg-[#2563eb] text-white"
                      : "text-slate-300 hover:text-white hover:bg-white/5",
                  )}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {link.label}
                </Link>
              );
            })}
          </div>

          {/* 右侧：服务状态 + 语言切换 */}
          <div className="hidden md:flex items-center gap-3">
            <div
              className="flex items-center gap-1.5 text-xs text-slate-400"
              title={`${t.nav.apiStatus}: ${healthLabel}`}
            >
              <span className={cn("w-2 h-2 rounded-full", healthColor)} />
              <span>{healthLabel}</span>
            </div>

            <button
              type="button"
              onClick={toggleLocale}
              className="flex items-center gap-1.5 rounded-md border border-[#2d3545] bg-[#181c25] px-2.5 py-1 text-xs font-medium text-slate-200 transition-colors hover:bg-[#222836] hover:text-white"
              title={t.nav.switchLangLabel}
              aria-label={t.nav.switchLangLabel}
            >
              <Languages className="w-3.5 h-3.5 text-slate-400" />
              <span>{t.nav.switchLang}</span>
            </button>
          </div>

          {/* 移动端菜单按钮与语言切换 */}
          <div className="md:hidden flex items-center gap-2">
            <button
              type="button"
              onClick={toggleLocale}
              className="flex items-center gap-1 rounded-md border border-[#2d3545] bg-[#181c25] px-2 py-1 text-xs font-medium text-slate-200"
              aria-label={t.nav.switchLangLabel}
            >
              <Languages className="w-3.5 h-3.5 text-slate-400" />
              <span>{t.nav.switchLang}</span>
            </button>
            <button
              className="p-1.5 text-slate-200 hover:bg-white/10 rounded-md transition-colors"
              onClick={() => setIsMenuOpen(!isMenuOpen)}
              aria-label={isMenuOpen ? "Close menu" : "Open menu"}
            >
              {isMenuOpen ? (
                <X className="w-5 h-5" />
              ) : (
                <Menu className="w-5 h-5" />
              )}
            </button>
          </div>
        </nav>
      </div>

      {/* 移动端精简菜单 */}
      {isMenuOpen && (
        <div className="md:hidden bg-[#141820] border-t border-[#242a36]">
          <div className="px-4 py-3 space-y-1.5">
            {navItems.map((link) => {
              const isActive = location.pathname === link.href;
              const Icon = link.icon;
              return (
                <Link
                  key={link.href}
                  to={link.href}
                  className={cn(
                    "flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors",
                    isActive
                      ? "bg-[#2563eb] text-white"
                      : "text-slate-300 hover:bg-white/5 hover:text-white",
                  )}
                >
                  <Icon className="w-4 h-4" />
                  {link.label}
                </Link>
              );
            })}
            <div className="flex items-center gap-2 px-3 pt-2 text-xs text-slate-400">
              <span className={cn("w-2 h-2 rounded-full", healthColor)} />
              <span>{healthLabel}</span>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}

export default Header;
