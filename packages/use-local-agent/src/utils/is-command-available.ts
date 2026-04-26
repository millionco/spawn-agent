import { spawnSync } from "node:child_process";

export const isCommandAvailable = (command: string): boolean => {
  const isWindows = process.platform === "win32";
  const lookup = isWindows ? "where" : "which";
  const result = spawnSync(lookup, [command], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    shell: false,
  });
  return result.status === 0 && result.stdout.trim().length > 0;
};
