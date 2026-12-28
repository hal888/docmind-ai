/**
 * Cloudflare Turnstile 无感人机校验前端工具
 *
 * 设计原则：
 * 1. 按需启用：仅当环境变量 `VITE_TURNSTILE_SITE_KEY` 配置非空时才懒加载官方脚本，
 *    本地开发或未开启 Turnstile 的环境零网络请求、零体验损耗。
 * 2. 无感优先：采用 `appearance: "interaction-only"` + `execution: "execute"` 模式，
 *    正常人类访客完全无弹窗、无需点选图片，仅在 Cloudflare 判定疑似自动化脚本时才会临时弹出验证框。
 * 3. 单次令牌自动清理：每次上传文档或提交转人工工单前动态签发一次性令牌，完成后立即销毁挂载节点。
 */

interface TurnstileRenderOptions {
  sitekey: string;
  action?: string;
  appearance?: "always" | "execute" | "interaction-only";
  execution?: "render" | "execute";
  callback?: (token: string) => void;
  "error-callback"?: (errorCode?: string) => void;
  "expired-callback"?: () => void;
  "timeout-callback"?: () => void;
}

interface TurnstileApi {
  render: (
    container: HTMLElement | string,
    options: TurnstileRenderOptions,
  ) => string;
  execute: (containerOrId: HTMLElement | string) => void;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const TURNSTILE_SCRIPT_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

let scriptLoadPromise: Promise<TurnstileApi> | null = null;

/** 读取前端配置的 Cloudflare Turnstile Site Key（为空表示未启用） */
export function getTurnstileSiteKey(): string {
  return (import.meta.env.VITE_TURNSTILE_SITE_KEY ?? "").trim();
}

/** 当前环境是否已开启 Turnstile 无感人机校验 */
export function isTurnstileEnabled(): boolean {
  return getTurnstileSiteKey().length > 0;
}

/** 懒加载 Cloudflare Turnstile 官方脚本（全局仅加载一次） */
function loadTurnstileScript(): Promise<TurnstileApi> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Turnstile is only available in browser"));
  }
  if (window.turnstile) {
    return Promise.resolve(window.turnstile);
  }
  if (scriptLoadPromise) {
    return scriptLoadPromise;
  }

  scriptLoadPromise = new Promise<TurnstileApi>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${TURNSTILE_SCRIPT_SRC}"]`,
    );
    if (existing) {
      existing.addEventListener("load", () => {
        if (window.turnstile) resolve(window.turnstile);
        else reject(new Error("Turnstile API unavailable after script load"));
      });
      existing.addEventListener("error", () =>
        reject(new Error("Failed to load Cloudflare Turnstile script")),
      );
      return;
    }

    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (window.turnstile) {
        resolve(window.turnstile);
      } else {
        scriptLoadPromise = null;
        reject(new Error("Turnstile API unavailable after script load"));
      }
    };
    script.onerror = () => {
      scriptLoadPromise = null;
      reject(new Error("Failed to load Cloudflare Turnstile script"));
    };
    document.head.appendChild(script);
  });

  return scriptLoadPromise;
}

/**
 * 执行一次无感 Turnstile 人机校验并返回一次性令牌：
 * - 若未配置 `VITE_TURNSTILE_SITE_KEY`，直接返回 `null`（不阻塞请求）；
 * - 若已配置，则自动执行无感校验并在完成后清理 DOM。
 */
export async function getTurnstileToken(
  action: "upload" | "ticket" = "upload",
  timeoutMs = 15000,
): Promise<string | null> {
  const sitekey = getTurnstileSiteKey();
  if (!sitekey) {
    return null;
  }

  const turnstile = await loadTurnstileScript();

  return new Promise<string>((resolve, reject) => {
    // 挂在右下角高层级浮动容器，无感模式下不占视觉空间，若需交互则清晰可见
    const host = document.createElement("div");
    host.style.position = "fixed";
    host.style.right = "16px";
    host.style.bottom = "16px";
    host.style.zIndex = "99999";
    document.body.appendChild(host);

    let widgetId: string | null = null;
    let settled = false;

    const cleanup = () => {
      window.clearTimeout(timer);
      if (widgetId && window.turnstile) {
        try {
          window.turnstile.remove(widgetId);
        } catch {
          // 忽略销毁时可能出现的节点已移除异常
        }
      }
      host.remove();
    };

    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(message));
    };

    const timer = window.setTimeout(() => {
      fail("人机安全校验超时，请重试 / Turnstile verification timed out.");
    }, timeoutMs);

    try {
      widgetId = turnstile.render(host, {
        sitekey,
        action,
        appearance: "interaction-only",
        execution: "execute",
        callback: (token: string) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(token);
        },
        "error-callback": (code?: string) => {
          fail(
            `人机安全校验失败 (${code ?? "error"})，请刷新重试 / Turnstile verification failed.`,
          );
        },
        "expired-callback": () => {
          fail("人机校验令牌已过期，请重试 / Turnstile token expired.");
        },
        "timeout-callback": () => {
          fail("人机安全校验超时，请重试 / Turnstile verification timed out.");
        },
      });
      turnstile.execute(widgetId);
    } catch (err) {
      fail(
        err instanceof Error
          ? err.message
          : "Turnstile initialization failed",
      );
    }
  });
}
