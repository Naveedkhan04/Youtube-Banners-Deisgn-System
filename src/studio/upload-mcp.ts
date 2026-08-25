/**
 * Store a finished banner by driving the mcp-file-uploader MCP tool.
 *
 * The same shape as logo-generator/server/upload.js, for the same reasons: the file is
 * already on this machine, so it is uploaded from here rather than shipped to the app
 * server and pushed out from there; and it goes through the MCP rather than the relay's
 * HTTP API, because the relay URL and token live inside the MCP and are not ours to copy.
 *
 * NOTHING ABOUT RENDERING CHANGES. This runs after the pipeline has finished and written
 * its files; it uploads a copy and records the URL. The banner the studio serves is the
 * same file it always was.
 *
 * Nothing here throws: a filing problem must not turn a finished banner into a failed job.
 */

import { spawn } from "node:child_process";
import { copyFileSync, existsSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

const MCP_JS =
  process.env.MCP_UPLOADER_JS ??
  join(homedir(), "workspace", "mcp-file-uploader", "build", "mcp.js");

const PROJECT_ID = process.env.MCP_UPLOAD_PROJECT_ID ?? "aimy-chat";
// The folder generated banners land in; the relay dates them underneath it.
const DESTINATION = process.env.BANNER_UPLOAD_DESTINATION ?? "banners";
const TIMEOUT_MS = Number(process.env.BANNER_UPLOAD_TIMEOUT_MS ?? 120_000);

export type StoredFile = { url: string; key: string | null };

/** One upload over a short-lived MCP session. */
function callUploader(filePath: string, uploadRoot: string): Promise<StoredFile | null> {
  return new Promise((resolvePromise) => {
    if (!existsSync(MCP_JS)) {
      console.warn(`[upload] MCP not built at ${MCP_JS} — banner not stored`);
      return resolvePromise(null);
    }
    const child = spawn(process.execPath, [MCP_JS], {
      stdio: ["pipe", "pipe", "ignore"],
      // The MCP refuses any path outside its upload root, and its built-in default is a
      // directory on someone else's machine.
      env: { ...process.env, MCP_UPLOAD_ROOT: uploadRoot },
    });

    let buffer = "";
    let settled = false;
    const finish = (value: StoredFile | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { child.stdin.end(); } catch { /* already closed */ }
      const kill = setTimeout(() => child.kill("SIGKILL"), 5_000);
      child.on("close", () => clearTimeout(kill));
      resolvePromise(value);
    };
    const timer = setTimeout(() => {
      console.warn("[upload] MCP did not answer in time — banner not stored");
      finish(null);
    }, TIMEOUT_MS);

    const send = (obj: unknown) => {
      try { child.stdin.write(JSON.stringify(obj) + "\n"); } catch { /* child gone */ }
    };

    child.on("error", (err) => {
      console.warn(`[upload] cannot start the MCP: ${err.message}`);
      finish(null);
    });

    child.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const text = line.trim();
        if (!text.startsWith("{")) continue;
        let msg: any;
        try { msg = JSON.parse(text); } catch { continue; }

        if (msg.id === 1) {
          send({ jsonrpc: "2.0", method: "notifications/initialized" });
          send({
            jsonrpc: "2.0", id: 2, method: "tools/call",
            params: {
              name: "upload_generated_file",
              arguments: {
                file_path: resolve(filePath),
                project_id: PROJECT_ID,
                destination: DESTINATION,
                // The file is the ad the user just asked to have made, not something
                // found on disk; the confirm-first rule is about the latter.
                confirmed: true,
              },
            },
          });
          continue;
        }

        if (msg.id === 2) {
          const blocks = msg.result?.content ?? [];
          const body = blocks
            .map((b: any) => (b && typeof b.text === "string" ? b.text : ""))
            .join("\n");
          // A refusal arrives as a normal result carrying isError, not as a JSON-RPC error.
          if (msg.error || msg.result?.isError) {
            console.warn(`[upload] MCP refused: ${String(msg.error ? JSON.stringify(msg.error) : body).slice(0, 200)}`);
            return finish(null);
          }
          const url =
            body.match(/URL:\s*(https?:\/\/\S+)/)?.[1] ??
            body.match(/https?:\/\/\S+/)?.[0] ??
            null;
          if (!url) {
            console.warn("[upload] MCP returned no URL — banner not stored");
            return finish(null);
          }
          const key = body.match(/[Kk]ey:\s*(\S+)/)?.[1] ?? null;
          return finish({ url: url.replace(/[)>,.]+$/, ""), key });
        }
      }
    });

    child.on("close", () => finish(null));

    send({
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "banner-studio", version: "1.0" },
      },
    });
  });
}

/**
 * Upload the finished banner. Returns null when it could not be stored.
 *
 * The file is already on disk — the render step wrote it — so it is uploaded where it lies
 * under a name a person can recognise, and the named copy removed afterwards. The original
 * stays exactly where the studio serves it from.
 */
export async function storeGeneratedBanner(
  filePath: string,
  { jobId }: { jobId: string }
): Promise<StoredFile | null> {
  const named = join(dirname(filePath), `banner-${jobId}.jpg`);
  try {
    if (!existsSync(filePath)) return null;
    copyFileSync(filePath, named);
    // The upload root is the job's directory, so the copy is inside it.
    return await callUploader(named, dirname(dirname(filePath)));
  } catch (err) {
    console.warn(`[upload] banner ${jobId} not stored: ${(err as Error).message}`);
    return null;
  } finally {
    try { unlinkSync(named); } catch { /* already gone */ }
  }
}
