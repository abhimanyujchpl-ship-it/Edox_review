import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import CompaniesPage from "../../../../../platform/frontend/src/modules/connectors/pages/CompaniesPage";
import api from "../../../../../platform/frontend/src/lib/api";
import { useToast } from "../../../../../platform/frontend/src/contexts/ToastContext";

const GST_PORTAL_CREDENTIALS_KEY = "gst_portal_login_credentials";

type GstPortalCredentials = {
  username: string;
  password: string;
  updatedAt: string;
};

type GstPortalCredentialsResponse = {
  configured?: boolean;
  username?: string;
  password?: string;
  updated_at?: string;
  updatedAt?: string;
};

function readSavedCredentials(): GstPortalCredentials | null {
  try {
    const raw = localStorage.getItem(GST_PORTAL_CREDENTIALS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GstPortalCredentials>;
    if (!parsed || typeof parsed !== "object") return null;
    return {
      username: typeof parsed.username === "string" ? parsed.username : "",
      password: typeof parsed.password === "string" ? parsed.password : "",
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
    };
  } catch {
    return null;
  }
}

function normalizeServerCredentials(raw: unknown): GstPortalCredentials | null {
  const row = raw && typeof raw === "object" ? (raw as GstPortalCredentialsResponse) : null;
  if (!row) return null;
  const username = typeof row.username === "string" ? row.username.trim() : "";
  const password = typeof row.password === "string" ? row.password : "";
  if (!username || !password) return null;
  return {
    username,
    password,
    updatedAt: typeof row.updated_at === "string"
      ? row.updated_at
      : (typeof row.updatedAt === "string" ? row.updatedAt : ""),
  };
}

export default function GstPortalCompaniesBranchesPage() {
  const toast = useToast();
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const [loginTabActive, setLoginTabActive] = useState(false);
  const [loginPanelHost, setLoginPanelHost] = useState<HTMLDivElement | null>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [savedAt, setSavedAt] = useState("");
  const [savingCredentials, setSavingCredentials] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function loadCredentials() {
      try {
        const response = await api.get<GstPortalCredentialsResponse>("/compliance/gst/automation/credentials");
        if (cancelled) return;
        const serverCredentials = normalizeServerCredentials(response.data);
        if (serverCredentials) {
          localStorage.setItem(GST_PORTAL_CREDENTIALS_KEY, JSON.stringify(serverCredentials));
          setUsername(serverCredentials.username);
          setPassword(serverCredentials.password);
          setSavedAt(serverCredentials.updatedAt);
          return;
        }
      } catch {
        // Fallback to local storage.
      }

      if (cancelled) return;
      const saved = readSavedCredentials();
      if (!saved) return;
      setUsername(saved.username);
      setPassword(saved.password);
      setSavedAt(saved.updatedAt);
    }

    void loadCredentials();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;

    let disposed = false;
    let tabContent: HTMLElement | null = null;

    function findMappingsButton() {
      const buttons = Array.from(wrapper.querySelectorAll("button"));
      return buttons.find((button) => button.textContent?.trim() === "Mappings") || null;
    }

    function syncInjectedTab() {
      if (disposed) return;
      const mappingsButton = findMappingsButton();
      const tabBar = mappingsButton?.parentElement;
      if (!mappingsButton || !tabBar) return;

      let loginButton = tabBar.querySelector<HTMLButtonElement>("[data-gst-login-tab='true']");
      if (!loginButton) {
        loginButton = document.createElement("button");
        loginButton.type = "button";
        loginButton.dataset.gstLoginTab = "true";
        loginButton.textContent = "Login Credentials";
        loginButton.addEventListener("click", () => setLoginTabActive(true));
        mappingsButton.insertAdjacentElement("afterend", loginButton);
      }

      loginButton.className = `h-8 px-3 rounded-lg text-xs font-medium transition ${
        loginTabActive ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
      }`;

      Array.from(tabBar.querySelectorAll("button")).forEach((button) => {
        if (button === loginButton) return;
        button.addEventListener("click", () => setLoginTabActive(false), { once: true });
      });

      tabContent = tabBar.nextElementSibling instanceof HTMLElement ? tabBar.nextElementSibling : null;
      if (tabContent) {
        tabContent.style.display = loginTabActive ? "none" : "";
      }

      let host = tabBar.parentElement?.querySelector<HTMLDivElement>("[data-gst-login-panel='true']") || null;
      if (!host && tabBar.parentElement) {
        host = document.createElement("div");
        host.dataset.gstLoginPanel = "true";
        tabBar.insertAdjacentElement("afterend", host);
      }
      if (host) {
        host.style.display = loginTabActive ? "" : "none";
        setLoginPanelHost(host);
      }
    }

    syncInjectedTab();
    const observer = new MutationObserver(syncInjectedTab);
    observer.observe(wrapper, { childList: true, subtree: true });

    return () => {
      disposed = true;
      observer.disconnect();
      const loginButton = wrapper.querySelector("[data-gst-login-tab='true']");
      loginButton?.remove();
      const host = wrapper.querySelector("[data-gst-login-panel='true']");
      host?.remove();
      if (tabContent) tabContent.style.display = "";
    };
  }, [loginTabActive]);

  async function saveCredentials() {
    const trimmedUsername = username.trim();
    if (!trimmedUsername || !password) {
      toast.error("Enter username and password.");
      return;
    }
    setSavingCredentials(true);
    try {
      const response = await api.post<GstPortalCredentialsResponse>("/compliance/gst/automation/credentials", {
        username: trimmedUsername,
        password,
      });
      const normalized = normalizeServerCredentials(response.data) || {
        username: trimmedUsername,
        password,
        updatedAt: new Date().toISOString(),
      };
      localStorage.setItem(GST_PORTAL_CREDENTIALS_KEY, JSON.stringify(normalized));
      setUsername(normalized.username);
      setPassword(normalized.password);
      setSavedAt(normalized.updatedAt);
      toast.success("GST portal login credentials saved.");
    } catch (error: any) {
      const detail = error?.response?.data?.detail || "Failed to save GST portal credentials.";
      toast.error(detail);
    } finally {
      setSavingCredentials(false);
    }
  }

  const credentialsPanel =
    loginPanelHost && loginTabActive
      ? createPortal(
          <div className="p-3">
            <div className="max-w-3xl rounded-xl border border-slate-200 p-5">
              <div className="mb-4">
                <h2 className="text-sm font-semibold text-slate-900">GST Portal Login Credentials</h2>
                <p className="text-xs text-slate-500 mt-1">Main GST portal login details used for fetching returns data.</p>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">GST Portal Username</label>
                  <input
                    value={username}
                    onChange={(event) => setUsername(event.target.value)}
                    className="w-full h-9 rounded-lg border border-slate-200 px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder="Enter main GST portal username"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">GST Portal Password</label>
                  <input
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    className="w-full h-9 rounded-lg border border-slate-200 px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder="Enter main GST portal password"
                  />
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button
                  onClick={() => void saveCredentials()}
                  disabled={savingCredentials}
                  className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {savingCredentials ? "Saving..." : "Create Save"}
                </button>
                {savedAt ? (
                  <span className="text-xs text-slate-500">
                    Saved {new Date(savedAt).toLocaleString()}
                  </span>
                ) : null}
              </div>
            </div>
          </div>,
        loginPanelHost
      )
      : null;

  return (
    <div ref={wrapperRef}>
      <CompaniesPage />
      {credentialsPanel}
    </div>
  );
}
