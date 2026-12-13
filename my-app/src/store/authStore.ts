
import { create } from "zustand";

const API_URL =
  process.env.NEXT_PUBLIC_API_URL ??
  "http://localhost:4000";

interface User {
  id: string;
  name: string;
  email: string;
}

interface AuthState {
  user: User | null;
  token: string | null;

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

export const useAuthStore = create<AuthState>(
  (set) => ({
    user: null,
    token: null,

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

      set({
        user: data.user,
        token: data.token,
      });
    },

    register: async (name, email, password) => {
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

    logout: () => {
      set({
        user: null,
        token: null,
      });

      localStorage.removeItem(
        "computer-agent-session-id"
      );

      window.location.reload();
    },
  })
);
