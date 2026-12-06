/**
 * Fetch Interceptor: 攔截同源 /healthz 與 /api/* 請求
 * 實現純靜態前端 GitHub Pages 部署時的 Local Mock API Routing
 * 安全處理只讀 window.fetch 屬性，避免在 iframe 沙盒中觸發 TypeError
 */

export function setupFetchInterceptor(): void {
  if (typeof window === 'undefined') return;

  try {
    const realFetch = window.fetch ? window.fetch.bind(window) : null;
    if (!realFetch) return;

    if ((window as any).__fetch_intercepted__) return;

    const toLocal = (u: any): string | null => {
      try {
        const raw = typeof u === 'string' ? u : u instanceof URL ? u.href : u && u.url;
        if (!raw) return null;
        const x = new URL(raw, window.location.href);
        if (x.origin !== window.location.origin) return null;
        return x.pathname === '/healthz' || x.pathname.startsWith('/api/')
          ? x.pathname + x.search
          : null;
      } catch {
        return null;
      }
    };

    const interceptedFetch = (url: RequestInfo | URL, opt: RequestInit = {}): Promise<Response> => {
      const p = toLocal(url);
      if (!p) {
        return realFetch(url, opt);
      }
      if (p === '/healthz') {
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, mode: 'browser' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        );
      }
      return realFetch(url, opt);
    };

    // 檢查屬性描述元，若在嚴格沙盒中被鎖定為 non-writable 且 non-configurable 則安全略過
    const desc = Object.getOwnPropertyDescriptor(window, 'fetch') ||
                 Object.getOwnPropertyDescriptor(Object.getPrototypeOf(window), 'fetch');

    if (desc && desc.writable === false && !desc.configurable) {
      return;
    }

    try {
      window.fetch = interceptedFetch;
      (window as any).__fetch_intercepted__ = true;
    } catch {
      try {
        Object.defineProperty(window, 'fetch', {
          value: interceptedFetch,
          writable: true,
          configurable: true,
        });
        (window as any).__fetch_intercepted__ = true;
      } catch {
        // 沙盒環境下若 window.fetch 為唯讀屬性，安全略過不拋出未捕獲錯誤
      }
    }
  } catch {
    // 頂層安全守護
  }
}
