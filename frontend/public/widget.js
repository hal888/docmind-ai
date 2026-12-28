/**
 * DocMind AI — 1-Line Embeddable Support Chat Widget (widget.js)
 *
 * 用法（任意网站 / Shopify / WordPress 粘贴一行代码即可接入）：
 *   <script src="https://your-domain.com/widget.js" data-brand="智能客服" data-accent="#2563eb"></script>
 *
 * 暴露全局控制接口：
 *   window.DocMindWidget.open() / close() / toggle() / show() / hide() / ask(q) / setLocale(lang)
 */
(function () {
  "use strict";

  if (window.__DOCMIND_WIDGET_MOUNTED__) {
    if (window.DocMindWidget && window.DocMindWidget.show) {
      window.DocMindWidget.show();
    }
    return;
  }
  window.__DOCMIND_WIDGET_MOUNTED__ = true;

  var scriptEl =
    document.currentScript ||
    document.querySelector('script[src*="widget.js"]');

  var scriptSrc = (scriptEl && scriptEl.getAttribute("src")) || "";
  var resolvedOrigin = window.location.origin;
  try {
    if (scriptSrc) {
      resolvedOrigin = new URL(scriptSrc, window.location.href).origin;
    }
  } catch (_) {
    resolvedOrigin = window.location.origin;
  }

  var currentLocale = "zh";
  try {
    var saved = window.localStorage.getItem("docmind_locale");
    if (saved === "zh" || saved === "en") {
      currentLocale = saved;
    } else {
      currentLocale = (navigator.language || "").toLowerCase().indexOf("zh") === 0 ? "zh" : "en";
    }
  } catch (_) {
    currentLocale = "zh";
  }

  var appUrl =
    (scriptEl && scriptEl.getAttribute("data-app-url")) || resolvedOrigin;
  var customBrand = scriptEl && scriptEl.getAttribute("data-brand");
  var accent =
    (scriptEl && scriptEl.getAttribute("data-accent")) || "#2563eb";
  var customGreeting = scriptEl && scriptEl.getAttribute("data-greeting");
  var autoDemo =
    (scriptEl && scriptEl.getAttribute("data-auto-demo")) !== "false";

  function getBrandLabel() {
    if (customBrand) return customBrand;
    return currentLocale === "zh" ? "AI 在线客服" : "AI Support";
  }

  function buildIframeUrl() {
    var params = new URLSearchParams({
      accent: accent,
      autoDemo: autoDemo ? "1" : "0",
      lang: currentLocale,
    });
    if (customBrand) params.set("brand", customBrand);
    if (customGreeting) params.set("greeting", customGreeting);
    return appUrl.replace(/\/+$/, "") + "/widget?" + params.toString();
  }

  // 简洁朴素风格样式表
  var style = document.createElement("style");
  style.textContent =
    "#docmind-widget-root.docmind-hidden{display:none!important;}" +
    "#docmind-widget-launcher{position:fixed;right:20px;bottom:20px;z-index:2147483000;" +
    "display:flex;align-items:center;gap:8px;padding:10px 16px;border-radius:9999px;" +
    "border:1px solid rgba(255,255,255,0.16);color:#fff;font-family:system-ui,-apple-system,sans-serif;" +
    "font-size:13px;font-weight:600;cursor:pointer;box-shadow:0 8px 24px rgba(0,0,0,0.35);" +
    "transition:opacity .15s ease,transform .15s ease;}" +
    "#docmind-widget-launcher:hover{opacity:.95;transform:translateY(-1px);}" +
    "#docmind-widget-dot{display:inline-flex;width:8px;height:8px;border-radius:9999px;background:#34d399;}" +
    "#docmind-widget-panel{position:fixed;right:20px;bottom:74px;z-index:2147483000;" +
    "width:min(390px,calc(100vw - 32px));height:min(580px,calc(100vh - 104px));" +
    "border-radius:14px;overflow:hidden;border:1px solid #2b3240;" +
    "background:#11141a;box-shadow:0 16px 40px rgba(0,0,0,0.5);" +
    "opacity:0;pointer-events:none;transform:translateY(10px);" +
    "transition:opacity .18s ease,transform .18s ease;}" +
    "#docmind-widget-panel.docmind-open{opacity:1;pointer-events:auto;transform:translateY(0);}" +
    "#docmind-widget-frame{width:100%;height:100%;border:0;display:block;background:#11141a;}";
  document.head.appendChild(style);

  var root = document.createElement("div");
  root.id = "docmind-widget-root";

  var panel = document.createElement("div");
  panel.id = "docmind-widget-panel";
  var iframe = document.createElement("iframe");
  iframe.id = "docmind-widget-frame";
  iframe.src = buildIframeUrl();
  iframe.title = getBrandLabel();
  iframe.allow = "clipboard-write";
  panel.appendChild(iframe);
  root.appendChild(panel);

  var launcher = document.createElement("button");
  launcher.id = "docmind-widget-launcher";
  launcher.type = "button";
  launcher.style.background = accent;

  function renderLauncher(openState) {
    if (openState) {
      var closeText = currentLocale === "zh" ? "收起客服" : "Close";
      launcher.innerHTML =
        '<span style="font-size:16px;line-height:1;">&times;</span>' +
        "<span>" + closeText + "</span>";
    } else {
      launcher.innerHTML =
        '<span id="docmind-widget-dot"></span>' +
        '<span id="docmind-widget-label">' + getBrandLabel() + "</span>";
    }
  }
  renderLauncher(false);
  root.appendChild(launcher);
  document.body.appendChild(root);

  var isOpen = false;
  var pendingQuestion = null;

  function setOpen(next) {
    isOpen = Boolean(next);
    renderLauncher(isOpen);
    if (isOpen) {
      panel.classList.add("docmind-open");
      launcher.setAttribute("aria-expanded", "true");
    } else {
      panel.classList.remove("docmind-open");
      launcher.setAttribute("aria-expanded", "false");
    }
  }

  launcher.addEventListener("click", function () {
    setOpen(!isOpen);
  });

  window.addEventListener("message", function (event) {
    if (!event.data || typeof event.data !== "object") return;
    if (event.data.type === "docmind:close") {
      setOpen(false);
    } else if (event.data.type === "docmind:ready" && pendingQuestion) {
      iframe.contentWindow &&
        iframe.contentWindow.postMessage(
          { type: "docmind:ask", question: pendingQuestion },
          "*",
        );
      pendingQuestion = null;
    }
  });

  window.DocMindWidget = {
    open: function () {
      root.classList.remove("docmind-hidden");
      setOpen(true);
    },
    close: function () {
      setOpen(false);
    },
    toggle: function () {
      root.classList.remove("docmind-hidden");
      setOpen(!isOpen);
    },
    show: function () {
      root.classList.remove("docmind-hidden");
    },
    hide: function () {
      setOpen(false);
      root.classList.add("docmind-hidden");
    },
    setLocale: function (lang) {
      if (lang !== "zh" && lang !== "en") return;
      currentLocale = lang;
      renderLauncher(isOpen);
      if (iframe.contentWindow) {
        iframe.contentWindow.postMessage({ type: "docmind:locale", locale: lang }, "*");
      }
    },
    ask: function (question) {
      root.classList.remove("docmind-hidden");
      setOpen(true);
      if (!question) return;
      if (iframe.contentWindow) {
        iframe.contentWindow.postMessage(
          { type: "docmind:ask", question: String(question) },
          "*",
        );
      } else {
        pendingQuestion = String(question);
      }
    },
  };
})();
