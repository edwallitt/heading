import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink, isTRPCClientError } from "@trpc/client";
import { Component, StrictMode, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import "./index.css";
import { trpc, trpcUrl } from "./trpc.js";

/**
 * Access gate (client side). The server gates token-spending procedures behind
 * a shared secret; we send it as a bearer token and, when the server rejects a
 * request, prompt for it once and retry. The client stays agnostic to whether
 * the gate is even enabled: with no secret configured (local dev) nothing ever
 * returns UNAUTHORIZED, so we never prompt.
 *
 * `localStorage` access can THROW here (Chrome's "block all cookies", some
 * private modes) — and `getToken` runs on every request, so a bare call would
 * kill every dispatch before the fetch even starts. Fall back to an in-memory
 * token: ungated deployments never notice storage is missing, and gated ones
 * still work for the session (the prompt just returns on the next visit).
 */
const TOKEN_KEY = "heading.accessToken";
let memoryToken = "";

function getToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? memoryToken;
  } catch {
    return memoryToken;
  }
}

/**
 * On an UNAUTHORIZED response, clear the stale token, ask for a fresh one, and
 * reload so every in-flight query refetches with it. Any other error is left
 * for the app's own error UI to surface.
 */
function handleAuthError(error: unknown): void {
  if (!isTRPCClientError(error) || error.data?.code !== "UNAUTHORIZED") return;
  memoryToken = "";
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Storage disabled — nothing stale to clear.
  }
  const entered = window.prompt("Access token required for Heading:")?.trim();
  if (!entered) return;
  memoryToken = entered;
  let persisted = true;
  try {
    localStorage.setItem(TOKEN_KEY, entered);
  } catch {
    persisted = false;
  }
  // Reload so every in-flight query refetches with the fresh token — but only
  // when the token survives the reload. With storage disabled the in-memory
  // copy is all we have; the app's own retry buttons re-send with it.
  if (persisted) window.location.reload();
}

/**
 * Last-resort catch for a render-time throw (a malformed stored flight that
 * slipped the shape guard, a bug). Without it the app white-screens silently.
 * "Start over" reloads WITHOUT the URL hash, so a poison permalink doesn't
 * immediately crash the fresh load too.
 */
class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="mx-auto flex min-h-screen max-w-deck flex-col items-center justify-center gap-4 px-6 text-center">
        <span className="placard text-amber">Something broke</span>
        <p className="max-w-sm text-sm leading-relaxed text-mute">
          The panel hit an error it couldn't recover from — possibly a corrupted
          shared link or stored flight.
        </p>
        <button
          type="button"
          onClick={() => window.location.replace(window.location.pathname)}
          className="rounded-md border border-line bg-panel px-4 py-2.5 font-instrument text-sm tracking-wide text-chalk transition hover:border-mute"
        >
          Start over
        </button>
      </main>
    );
  }
}

function Root() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        queryCache: new QueryCache({ onError: handleAuthError }),
        mutationCache: new MutationCache({ onError: handleAuthError }),
      }),
  );
  const [trpcClient] = useState(() =>
    trpc.createClient({
      links: [
        httpBatchLink({
          url: trpcUrl,
          headers: () => {
            const token = getToken();
            return token ? { Authorization: `Bearer ${token}` } : {};
          },
        }),
      ],
    }),
  );

  return (
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </QueryClientProvider>
    </trpc.Provider>
  );
}

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("Root element #root not found");

createRoot(rootEl).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
