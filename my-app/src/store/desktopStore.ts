
import { create } from "zustand";
import type {
  AppId,
  WindowState,
  TerminalLine,
} from "@/agent/types";

import { FILE_TREE } from "@/lib/fileSystem";
import { runCommand } from "@/lib/terminal";
import type { TerminalCommandResult } from "@/lib/terminal";

const APP_TITLES: Record<AppId, string> = {
  files: "Files",
  browser: "Browser",
  terminal: "Terminal",
  agent: "Agent",
};

const DEFAULT_SIZE: Record<
  AppId,
  { width: number; height: number }
> = {
  files: { width: 640, height: 420 },
  browser: { width: 800, height: 520 },
  terminal: { width: 600, height: 360 },
  agent: { width: 420, height: 600 },
};

// ==========================================
// TERMINAL EXECUTION EVIDENCE
// ==========================================

export interface TerminalExecution
  extends TerminalCommandResult {
  actionId: string | null;
  timestamp: number;
}

// ==========================================
// DESKTOP STATE
// ==========================================

interface DesktopState {
  windows: WindowState[];
  nextZIndex: number;

  filesPath: string[];
  selectedFile: string | null;

  terminalHistory: TerminalLine[];
  lastTerminalExecution: TerminalExecution | null;

  openApp: (appId: AppId) => void;
  closeApp: (appId: AppId) => void;
  closeWindow: (id: string) => void;
  focusWindow: (id: string) => void;
  minimizeWindow: (id: string) => void;
  moveWindow: (id: string, x: number, y: number) => void;

  setFilesPath: (path: string[]) => void;
  selectFile: (name: string | null) => void;

  runTerminalCommand: (
    command: string,
    actionId?: string
  ) => TerminalExecution;
}

// ==========================================
// ZUSTAND DESKTOP STORE
// ==========================================

export const useDesktopStore = create<DesktopState>(
  (set, get) => ({
    windows: [],
    nextZIndex: 1,

    filesPath: [FILE_TREE.name],
    selectedFile: null,

    terminalHistory: [
      {
        type: "output",
        text: "Welcome. Type 'help' to see available commands.",
      },
    ],

    lastTerminalExecution: null,

    // ==========================================
    // OPEN APPLICATION
    // ==========================================

    openApp: (appId) => {
      const existing = get().windows.find(
        (w) => w.appId === appId
      );

      if (existing) {
        get().focusWindow(existing.id);
        return;
      }

      const { width, height } = DEFAULT_SIZE[appId];
      const offset = get().windows.length * 24;

      set((state) => ({
        windows: [
          ...state.windows,
          {
            id: crypto.randomUUID(),
            appId,
            title: APP_TITLES[appId],
            x: 160 + offset,
            y: 80 + offset,
            width,
            height,
            isMinimized: false,
            zIndex: state.nextZIndex,
          },
        ],
        nextZIndex: state.nextZIndex + 1,
      }));
    },

    // ==========================================
    // CLOSE APPLICATION
    // ==========================================

    closeApp: (appId) => {
      set((state) => ({
        windows: state.windows.filter(
          (w) => w.appId !== appId
        ),
      }));
    },

    closeWindow: (id) => {
      set((state) => ({
        windows: state.windows.filter(
          (w) => w.id !== id
        ),
      }));
    },

    // ==========================================
    // WINDOW MANAGEMENT
    // ==========================================

    focusWindow: (id) => {
      set((state) => ({
        windows: state.windows.map((w) =>
          w.id === id
            ? {
                ...w,
                zIndex: state.nextZIndex,
                isMinimized: false,
              }
            : w
        ),
        nextZIndex: state.nextZIndex + 1,
      }));
    },

    minimizeWindow: (id) => {
      set((state) => ({
        windows: state.windows.map((w) =>
          w.id === id
            ? { ...w, isMinimized: true }
            : w
        ),
      }));
    },

    moveWindow: (id, x, y) => {
      set((state) => ({
        windows: state.windows.map((w) =>
          w.id === id
            ? { ...w, x, y }
            : w
        ),
      }));
    },

    // ==========================================
    // FILE SYSTEM
    // ==========================================

    setFilesPath: (path) => {
      set({
        filesPath: path,
        selectedFile: null,
      });
    },

    selectFile: (name) => {
      set({
        selectedFile: name,
      });
    },

    // ==========================================
    // TERMINAL EXECUTION
    // ==========================================

    runTerminalCommand: (command, actionId) => {
      const result = runCommand(command);

      const execution: TerminalExecution = {
        ...result,
        actionId: actionId ?? null,
        timestamp: Date.now(),
      };

      // Clear the terminal while preserving execution evidence.
      if (result.clear) {
        set({
          terminalHistory: [],
          lastTerminalExecution: execution,
        });

        return execution;
      }

      // Update terminal history and execution evidence.
      set((state) => ({
        terminalHistory: [
          ...state.terminalHistory,
          {
            type: "input",
            text: command,
          },
          ...(result.output
            ? [
                {
                  type: "output" as const,
                  text: result.output,
                },
              ]
            : []),
        ],

        lastTerminalExecution: execution,
      }));

      return execution;
    },
  })
);
