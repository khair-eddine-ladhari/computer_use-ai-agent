
import { useDesktopStore } from "@/store/desktopStore";
import { resolvePath } from "@/lib/fileSystem";
import type { AppId } from "./types";
import type { ToolCall } from "./tools";

export interface ExecutionResult {
  success: boolean;
  message: string;
}

const VALID_APPS: AppId[] = [
  "files",
  "browser",
  "terminal",
  "agent",
];

export function executeToolCall(
  call: ToolCall,
  actionId?: string
): ExecutionResult {
  const store = useDesktopStore.getState();

  switch (call.tool) {

    // ==========================================
    // OPEN APPLICATION
    // ==========================================

    case "open_app": {
      const appId = call.args.appId;

      if (!VALID_APPS.includes(appId)) {
        return {
          success: false,
          message: `Unknown app: ${appId}`,
        };
      }

      store.openApp(appId);

      return {
        success: true,
        message: `Opened ${appId}`,
      };
    }

    // ==========================================
    // CLOSE APPLICATION
    // ==========================================

    case "close_app": {
      const appId = call.args.appId;

      if (!VALID_APPS.includes(appId)) {
        return {
          success: false,
          message: `Unknown app: ${appId}`,
        };
      }

      const windows = store.windows.filter(
        (w) => w.appId === appId
      );

      if (windows.length === 0) {
        return {
          success: true,
          message: `${appId} is already closed`,
        };
      }

      for (const win of windows) {
        store.closeWindow(win.id);
      }

      return {
        success: true,
        message: `Closed ${appId}`,
      };
    }

    // ==========================================
    // OPEN FOLDER
    // ==========================================

    case "open_folder": {
      const resolved = resolvePath(call.args.path);

      if (!resolved || resolved.node.type !== "folder") {
        return {
          success: false,
          message: `Folder not found: ${call.args.path.join("/")}`,
        };
      }

      store.openApp("files");
      store.setFilesPath(resolved.path);

      return {
        success: true,
        message: `Opened folder ${resolved.path.join("/")}`,
      };
    }

    // ==========================================
    // OPEN FILE
    // ==========================================

    case "open_file": {
      const folder = resolvePath(call.args.path);

      if (!folder || folder.node.type !== "folder") {
        return {
          success: false,
          message: `Folder not found: ${call.args.path.join("/")}`,
        };
      }

      const file = folder.node.children?.find(
        (c) =>
          c.type === "file" &&
          c.name.toLowerCase() ===
            call.args.fileName.toLowerCase()
      );

      if (!file) {
        return {
          success: false,
          message: `File ${call.args.fileName} not found in ${folder.path.join("/")}`,
        };
      }

      store.openApp("files");
      store.setFilesPath(folder.path);
      store.selectFile(file.name);

      return {
        success: true,
        message: `Opened ${folder.path.join("/")}/${file.name}`,
      };
    }

    // ==========================================
    // RUN TERMINAL COMMAND
    // ==========================================

    case "run_command": {
      store.openApp("terminal");

      const execution = store.runTerminalCommand(
        call.args.command,
        actionId
      );

      if (!execution.success) {
        return {
          success: false,
          message:
            execution.output ||
            `Command failed with exit code ${execution.exitCode}`,
        };
      }

      if (execution.clear) {
        return {
          success: true,
          message: "Terminal cleared successfully.",
        };
      }

      return {
        success: true,
        message: execution.output
          ? `Ran: ${execution.command}\n${execution.output}`
          : `Ran: ${execution.command}`,
      };
    }

    // ==========================================
    // MARK TASK COMPLETE
    // ==========================================

    case "mark_task_complete": {
      return {
        success: true,
        message: call.args.summary,
      };
    }

    default: {
      const _exhaustive: never = call;

      return {
        success: false,
        message: "Unknown tool call",
      };
    }
  }
}
