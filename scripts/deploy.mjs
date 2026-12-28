import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const RELEASE = fileURLToPath(new URL("./release.mjs", import.meta.url));
const USAGE = "usage: npm run deploy (in server/) for a deploy that publishes no desktop release, npm run deploy -- <major.minor.patch> for one that does";

/** @param {string} message @returns {never} */
function stop(message) {
  process.stderr.write(`deploy: ${message}\n`);
  process.exit(1);
}

/** @param {string[]} argv */
function parse(argv) {
  const opts = { version: null, root: fileURLToPath(new URL("..", import.meta.url)), live: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--root" || a === "--live") {
      i += 1;
      if (argv[i] === undefined) stop(`${a} needs a value`);
      if (a === "--root") opts.root = argv[i];
      else opts.live = argv[i];
    } else if (/^\d+\.\d+\.\d+$/.test(a) && opts.version === null) opts.version = a;
    else stop(`unexpected argument ${a}; ${USAGE}`);
  }
  return opts;
}

/** @param {string} what @param {string} command @param {string[]} args @param {string} cwd @param {string} otherwise */
function step(what, command, args, cwd, otherwise) {
  const r = spawnSync(command, args, { cwd, stdio: "inherit" });
  if (r.error !== undefined) stop(`${what} did not run: ${r.error.message}; ${otherwise}`);
  if (r.status !== 0) stop(`${what} ended with ${r.status === null ? `the signal ${r.signal}` : `exit code ${r.status}`}; ${otherwise}`);
}

const { version, root, live } = parse(process.argv.slice(2));
const server = join(root, "server");
const check = [RELEASE, "check", ...(version === null ? [] : [version]), "--root", root, ...(live === null ? [] : ["--live", live])];
step("the release check", process.execPath, check, root, "nothing was deployed");
step("wrangler deploy", join(server, "node_modules", ".bin", "wrangler"), ["deploy"], server, "run node scripts/release.mjs verify-live to see what is online");
process.stdout.write("deploy: done; now run node scripts/release.mjs verify-live\n");
