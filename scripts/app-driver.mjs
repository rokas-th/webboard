import { spawn, spawnSync } from "node:child_process";
import { readdir, readlink } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

const DRIVER_PORT = 4444;
const DEBUG_PORT = 9222;
const PACKAGE = "web-board";
const PAGE_SIZE = { width: 1440, height: 920, deviceScaleFactor: 1, mobile: false };

export class NotYet extends Error {}

/**
 * @template T
 * @param {string} what @param {number} seconds @param {() => Promise<T>} probe throws NotYet as long as it has to be asked again
 * @returns {Promise<T>}
 */
export async function until(what, seconds, probe, every = 500) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    try {
      return await probe();
    } catch (e) {
      if (!(e instanceof NotYet)) throw e;
      if (Date.now() >= end) throw new Error(`${what}: not within ${seconds} s; at the end: ${e.message}`);
    }
    await sleep(every);
  }
}

/** @param {string} cmd @param {string[]} args @param {NodeJS.ProcessEnv} env */
function run(cmd, args, env = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", env: { ...process.env, ...env } });
  if (r.error !== undefined) throw r.error;
  return r;
}

/** @param {string} cmd @param {string[]} args @param {NodeJS.ProcessEnv} env */
export function said(cmd, args, env = {}) {
  const r = run(cmd, args, env);
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} ended with ${r.status ?? r.signal}: ${r.stderr.trim()}`);
  return r.stdout.trim();
}

/** @param {string} url @param {RequestInit} init @returns {Promise<Response>} */
const askSoon = (url, init = {}) =>
  fetch(url, { signal: AbortSignal.timeout(5000), ...init }).catch((e) => {
    throw new NotYet(`${url}: ${e.cause instanceof Error ? e.cause.message : e.message}`);
  });

export class WebDriver {
  /** @param {string} base @param {string} program */
  static async open(base, program) {
    const driver = new WebDriver(base);
    await until("WebKitWebDriver answers", 30, () => askSoon(`${base}/status`));
    const { sessionId } = await driver.#send("POST", "/session", { capabilities: { alwaysMatch: { "webkitgtk:browserOptions": { binary: program, args: [] } } } });
    driver.session = `/session/${sessionId}`;
    return driver;
  }

  /** @param {string} base */
  constructor(base) {
    this.base = base;
    this.session = "";
  }

  /** @param {string} method @param {string} path @param {unknown} body */
  async #send(method, path, body) {
    const res = await fetch(`${this.base}${path}`, {
      method,
      signal: AbortSignal.timeout(60_000),
      ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
    });
    const { value } = await res.json();
    if (!res.ok) throw new Error(`WebKitWebDriver answered ${method} ${path} with ${res.status}: ${value?.error}: ${value?.message}`);
    return value;
  }

  /** @param {string} expression */
  evaluate(expression) {
    return this.#send("POST", `${this.session}/execute/sync`, { script: `return ${expression}`, args: [] });
  }

  async screenshot() {
    return Buffer.from(await this.#send("GET", `${this.session}/screenshot`), "base64");
  }
}

export class DevTools {
  /** @param {string} base */
  static async open(base) {
    const target = await until("the page of WebBoard is in the list of the WebView2 debugger", 60, async () => {
      const pages = await (await askSoon(`${base}/json/list`)).json();
      const page = pages.find((p) => p.type === "page" && /^https?:/.test(p.url));
      if (page === undefined) throw new NotYet(`the list holds ${JSON.stringify(pages.map((p) => [p.type, p.url]))}`);
      return page;
    });
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", () => reject(new Error(`the debugger refused ${target.webSocketDebuggerUrl}`)), { once: true });
    });
    const tools = new DevTools(socket);
    await tools.#send("Emulation.setDeviceMetricsOverride", PAGE_SIZE);
    return tools;
  }

  /** @param {WebSocket} socket */
  constructor(socket) {
    this.socket = socket;
    this.last = 0;
    /** @type {Map<number, { resolve(value: any): void, reject(e: Error): void }>} */
    this.open = new Map();
    socket.addEventListener("message", ({ data }) => {
      const { id, result, error } = JSON.parse(data);
      const asked = this.open.get(id);
      if (asked === undefined) return;
      this.open.delete(id);
      if (error === undefined) asked.resolve(result);
      else asked.reject(new Error(`the page's debugger said: ${error.message}`));
    });
    socket.addEventListener("close", () => {
      this.open.forEach(({ reject }) => reject(new Error("the page's debugger closed the connection")));
      this.open.clear();
    });
  }

  /** @param {string} method @param {object} params */
  #send(method, params = {}) {
    if (this.socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error("the connection to the page's debugger is closed"));
    this.last += 1;
    const id = this.last;
    return new Promise((resolve, reject) => {
      this.open.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  /** @param {string} expression */
  async evaluate(expression) {
    const { result, exceptionDetails } = await this.#send("Runtime.evaluate", { expression, returnByValue: true });
    if (exceptionDetails !== undefined) throw new Error(`the page threw: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
    return result.value;
  }

  async screenshot() {
    return Buffer.from((await this.#send("Page.captureScreenshot", { format: "png" })).data, "base64");
  }
}

/** @param {import("node:child_process").ChildProcess} child @param {string} what */
function started(child, what) {
  return new Promise((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", (e) => reject(new Error(`${what} did not start: ${e.message}`)));
  });
}

/** @param {string} program @returns {Promise<number[]>} */
async function linuxProcesses(program) {
  const ids = (await readdir("/proc")).filter((n) => /^\d+$/.test(n));
  const links = await Promise.all(
    ids.map((id) =>
      readlink(`/proc/${id}/exe`).catch((e) => {
        if (["EACCES", "ENOENT", "ESRCH"].includes(e.code)) return "";
        throw e;
      }),
    ),
  );
  return ids.filter((_, i) => links[i] === program || links[i] === `${program} (deleted)`).map(Number);
}

/** @param {string} script @param {NodeJS.ProcessEnv} env */
const powershell = (script, env = {}) => said("pwsh", ["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference = 'Stop'; ${script}`], env);

/**
 * @typedef {{ evaluate(expression: string): Promise<any>, screenshot(): Promise<Buffer>, detach(): Promise<void> }} Page
 * @typedef {{ launch(): Promise<Page>, processes(): Promise<number[]>, titleOf(pid: number): Promise<string>, installed(): Promise<string>, stop(pid: number): void }} System
 */

/** @param {number} pid */
function stop(pid) {
  try {
    process.kill(pid);
  } catch (e) {
    if (!(e instanceof Error) || !("code" in e) || e.code !== "ESRCH") throw e;
  }
}

/** @param {string} program @returns {System} */
function linux(program) {
  return {
    async launch() {
      const child = spawn("WebKitWebDriver", ["--host=127.0.0.1", `--port=${DRIVER_PORT}`], { stdio: "inherit", env: { ...process.env, TAURI_WEBVIEW_AUTOMATION: "true" } });
      await started(child, "WebKitWebDriver");
      const ended = new Promise((resolve) => child.once("exit", resolve));
      const detach = async () => {
        child.kill();
        await ended;
      };
      try {
        const page = await WebDriver.open(`http://127.0.0.1:${DRIVER_PORT}`, program);
        return { evaluate: (e) => page.evaluate(e), screenshot: () => page.screenshot(), detach };
      } catch (e) {
        await detach();
        throw e;
      }
    },
    processes: () => linuxProcesses(program),
    async titleOf() {
      const found = run("xdotool", ["search", "--onlyvisible", "--name", "^WebBoard$"]);
      return found.status === 0 ? said("xdotool", ["getwindowname", found.stdout.trim().split("\n")[0]]) : "";
    },
    async installed() {
      const [status, version] = said("dpkg-query", ["-W", "-f", "${Status}|${Version}", PACKAGE]).split("|");
      if (status !== "install ok installed") throw new Error(`${PACKAGE} ${version} is left as "${status}", not installed and configured`);
      return version;
    },
    stop,
  };
}

/** @param {string} program @returns {System} */
function windows(program) {
  const name = program.split("\\").at(-1);
  return {
    async launch() {
      await until("the page of the WebBoard before is gone from the WebView2 debugger", 60, async () => {
        const answers = await askSoon(`http://127.0.0.1:${DEBUG_PORT}/json/list`).then(
          () => true,
          (e) => {
            if (e instanceof NotYet) return false;
            throw e;
          },
        );
        if (answers) throw new NotYet(`port ${DEBUG_PORT} still answers`);
      });
      const child = spawn(program, [], { stdio: "inherit", env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${DEBUG_PORT}` } });
      await started(child, program);
      child.unref();
      const page = await DevTools.open(`http://127.0.0.1:${DEBUG_PORT}`);
      return { evaluate: (e) => page.evaluate(e), screenshot: () => page.screenshot(), detach: async () => page.socket.close() };
    },
    async processes() {
      const all = JSON.parse(powershell(`ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Process -Filter "Name='${name}'" | ForEach-Object { @{ pid = $_.ProcessId; path = $_.ExecutablePath } })`));
      return all.filter((p) => p.path?.toLowerCase() === program.toLowerCase()).map((p) => p.pid);
    },
    titleOf: async (pid) => powershell(`(Get-Process -Id ${pid}).MainWindowTitle`),
    installed: async () => powershell("(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\WebBoard').DisplayVersion"),
    stop,
  };
}

/** @param {string} program @returns {System} */
export function systemOf(program) {
  if (process.platform === "linux") return linux(program);
  if (process.platform === "win32") return windows(program);
  throw new Error(`the update test runs on Linux and Windows, not on ${process.platform}`);
}
