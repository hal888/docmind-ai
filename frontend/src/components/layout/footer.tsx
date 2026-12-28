/**
 * 极简单行页脚组件（Footer）
 *
 * 保持朴素克制，仅展示品牌版权、运行状态与 API 文档链接。
 */

import { Link } from "react-router-dom";
import { joinApiUrl } from "@/lib/constants";
import { useI18n } from "@/i18n";

export function Footer() {
  const { t } = useI18n();

  return (
    <footer className="mt-auto border-t border-[#242a36] bg-[#11141a]">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-3 flex-wrap text-xs text-slate-400">
        <span>{t.footer.copyright}</span>
        <div className="flex items-center gap-4">
          <Link to="/api-status" className="hover:text-slate-200 transition-colors">
            {t.nav.apiStatus}
          </Link>
          <a
            href={joinApiUrl("/docs")}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-slate-200 transition-colors"
          >
            {t.nav.apiDocs}
          </a>
        </div>
      </div>
    </footer>
  );
}

export default Footer;
