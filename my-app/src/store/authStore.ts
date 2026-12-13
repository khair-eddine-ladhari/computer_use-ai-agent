
import { create } from "zustand";

const API_URL =
  process.env.NEXT_PUBLIC_API_URL ??
  "http://localhost:4000";

const AUTH_KEY = "computer-agent-auth";

interface User {
  id: string;
  name: string;
  email: string;
}

interface StoredAuth {
  user: User;
  token: string;
}

interface AuthState {
  user: User | null;
  token: string | null;

  status: "checking" | "ready" | "unavailable";

  restoreSession: () => Promise<void>;

  login: (
    email: string,
    password: string
  ) => Promise<void>;

  register: (
    name: string,
    email: string,
    password: string
  ) => Promise<void>;

  logout: () => void;
}

function clearSession() {
  sessionStorage.removeItem(AUTH_KEY);

  localStorage.removeItem(
    "computer-agent-session-id"
  );
}

export const useAuthStore = create<AuthState>(
  (set) => {
    let restoring = false;

    return {
      user: null,
      token: null,
      status: "checking",

      // =====================================
      // RESTORE SESSION AFTER REFRESH
      // =====================================

      restoreSession: async () => {
        if (restoring) return;

        restoring = true;

        set({ status: "checking" });

        try {
          const raw = sessionStorage.getItem(
            AUTH_KEY
          );

          if (!raw) {
            set({
              user: null,
              token: null,
              status: "ready",
            });

            return;
          }

          let saved: StoredAuth;

          try {
            saved = JSON.parse(raw);
          } catch {
            clearSession();

            set({
              user: null,
              token: null,
              status: "ready",
            });

            return;
          }

          if (
            !saved ||
            typeof saved.token !== "string" ||
            !saved.token ||
            typeof saved.user?.id !== "string" ||
            typeof saved.user?.name !== "string" ||
            typeof saved.user?.email !== "string"
          ) {
            clearSession();

            set({
              user: null,
              token: null,
              status: "ready",
            });

            return;
          }

          // Verify the JWT with Express.

          const response = await fetch(
            `${API_URL}/api/auth/me`,
            {
              headers: {
                Authorization:
                  `Bearer ${saved.token}`,
              },

              cache: "no-store",
              signal: AbortSignal.timeout(15000),
            }
          );

          if (
            response.status === 401 ||
            response.status === 403
          ) {
            clearSession();

            set({
              user: null,
              token: null,
              status: "ready",
            });

            return;
          }

          if (!response.ok) {
            throw new Error(
              "Authentication server unavailable"
            );
          }

          const data = await response.json();

          if (
            data.authenticated !== true ||
            data.userId !== saved.user.id
          ) {
            clearSession();

            set({
              user: null,
              token: null,
              status: "ready",
            });

            return;
          }

          set({
            user: saved.user,
            token: saved.token,
            status: "ready",
          });

        } catch {
          // Temporary connection failures
          // must not erase the saved session.

          set({ status: "unavailable" });

        } finally {
          restoring = false;
        }
      },

      // =====================================
      // LOGIN
      // =====================================

      login: async (email, password) => {
        const response = await fetch(
          `${API_URL}/api/auth/login`,
          {
            method: "POST",

            headers: {
              "Content-Type": "application/json",
            },

            body: JSON.stringify({
              email,
              password,
            }),

            cache: "no-store",
          }
        );

        const data = await response.json();

        if (!response.ok) {
          throw new Error(
            data.error || "Login failed"
          );
        }

        localStorage.removeItem(
          "computer-agent-session-id"
        );

        // Save the session in the current tab.

        sessionStorage.setItem(
          AUTH_KEY,
          JSON.stringify({
            user: data.user,
            token: data.token,
          })
        );

        set({
          user: data.user,
          token: data.token,
          status: "ready",
        });
      },

      // =====================================
      // REGISTRATION
      // =====================================

      register: async (
        name,
        email,
        password
      ) => {
        const response = await fetch(
          `${API_URL}/api/auth/register`,
          {
            method: "POST",

            headers: {
              "Content-Type": "application/json",
            },

            body: JSON.stringify({
              name,
              email,
              password,
            }),
          }
        );

        const data = await response.json();

        if (!response.ok) {
          throw new Error(
            data.error || "Registration failed"
          );
        }
      },

      // =====================================
      // LOGOUT
      // =====================================

      logout: () => {
        clearSession();

        set({
          user: null,
          token: null,
          status: "ready",
        });

        window.location.reload();
      },
    };
  }
);
