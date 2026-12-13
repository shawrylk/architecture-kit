// Powerline status line of up to four lines for Claude Code.
// Needs a Nerd Font in the terminal for the branch, arrow and building
// glyphs (U+E0A0, U+E0B0, U+F1AD); every other icon is plain Unicode.
'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ARROW = '';
const BRANCH_ICON = '';
const BUILDING_ICON = '';

const WHITE = [255, 255, 255];
const ORANGE_BROWN = [166, 88, 39];
const DARK_GREY = [58, 58, 58];
const SLATE = [92, 105, 138];
const RED = [178, 34, 34];
const NAVY = [16, 26, 58];
const GREEN = [30, 120, 60];
const BLUE = [30, 80, 170];
const AMBER = [196, 110, 0];
const TEAL = [25, 110, 115];

function fg(rgb) { return `\x1b[38;2;${rgb[0]};${rgb[1]};${rgb[2]}m`; }
function bg(rgb) { return `\x1b[48;2;${rgb[0]};${rgb[1]};${rgb[2]}m`; }
const RESET = '\x1b[0m';

// Renders one powerline row: each segment gets a solid background and white
// text, and an arrow that shades into the next segment's background (or
// fades to the terminal background after the last segment in the row).
function renderLine(segments) {
  const visible = segments.filter(Boolean);
  if (visible.length === 0) return null;
  let out = '';
  for (let i = 0; i < visible.length; i++) {
    const seg = visible[i];
    const next = visible[i + 1];
    out += `${fg(WHITE)}${bg(seg.color)} ${seg.text} `;
    out += next
      ? `${fg(seg.color)}${bg(next.color)}${ARROW}`
      : `${RESET}${fg(seg.color)}${ARROW}${RESET}`;
  }
  return out;
}

// Replaces the home directory prefix with `~`, the way a shell prompt does.
function tildePath(dir) {
  const home = os.homedir().replace(/\\/g, '/').replace(/\/$/, '');
  const norm = dir.replace(/\\/g, '/');
  if (norm.toLowerCase() === home.toLowerCase()) return '~';
  if (norm.toLowerCase().startsWith(`${home.toLowerCase()}/`)) return `~${norm.slice(home.length)}`;
  return norm;
}

// One git call carries branch, ahead/behind and dirty status together,
// instead of running three separate processes on every render.
function gitInfo(dir) {
  let raw;
  try {
    raw = execFileSync(
      'git',
      ['-C', dir, '--no-optional-locks', 'status', '--porcelain=v2', '--branch'],
      { stdio: ['ignore', 'pipe', 'ignore'], timeout: 500 }
    ).toString();
  } catch {
    return null; // Not a repository, or git is missing.
  }

  let branch = '';
  let ahead = 0;
  let behind = 0;
  let dirty = false;
  let oid = '';
  for (const line of raw.split('\n')) {
    if (line.startsWith('# branch.head ')) {
      branch = line.slice('# branch.head '.length).trim();
    } else if (line.startsWith('# branch.oid ')) {
      oid = line.slice('# branch.oid '.length).trim();
    } else if (line.startsWith('# branch.ab ')) {
      const m = line.match(/\+(\d+) -(\d+)/);
      if (m) { ahead = Number(m[1]); behind = Number(m[2]); }
    } else if (line && !line.startsWith('#')) {
      dirty = true;
    }
  }

  const head = branch;
  if (!branch || branch === '(detached)') {
    if (/^[a-f0-9]+$/.test(oid)) branch = oid.slice(0, 7);
  }

  return { branch, ahead, behind, dirty, named: Boolean(head) && head !== '(detached)' };
}

// Let git resolve symlinks, linked worktrees, and repository environment variables.
const commonDirs = new Map();
function gitCommonDir(dir, timeout = 500) {
  if (commonDirs.has(dir)) return commonDirs.get(dir);
  try {
    const output = execFileSync(
      'git',
      ['-C', dir, 'rev-parse', '--is-inside-work-tree', '--path-format=absolute', '--git-common-dir'],
      { stdio: ['ignore', 'pipe', 'ignore'], timeout }
    ).toString();
    const separator = output.indexOf('\n');
    const commonDir = output.slice(separator + 1).replace(/\n$/, '');
    const found = separator >= 0 && output.slice(0, separator) === 'true' ? commonDir || null : null;
    if (found) commonDirs.set(dir, found);
    return found;
  } catch { return null; }
}

// ---- CI state of the pull request of the current branch -------------------
// The status line only reads a cache file. A detached child asks `gh` and
// writes the cache, at most once per CI_REFRESH_MS, so a slow network never
// delays a render. The cache holds counts only: no token, no check name.
const CI_REFRESH_MS = 60 * 1000;
const CI_STALE_MS = 10 * 60 * 1000;
const CI_FAIL = new Set(['FAILURE', 'CANCELLED', 'TIMED_OUT', 'ERROR', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'STALE']);

function ciCacheFile(commonDir) { return path.join(commonDir, 'qc', 'statusline-ci.json'); }

function readCiCache(file) {
  try {
    const cache = JSON.parse(fs.readFileSync(file, 'utf8'));
    return cache && typeof cache === 'object' && !Array.isArray(cache) ? cache : {};
  } catch { return {}; }
}

function writeCiCache(file, cache) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(cache));
  fs.renameSync(temporary, file);
}

// Counts the checks of one `statusCheckRollup`: a check run has status and conclusion, a commit status has state.
function countChecks(rollup) {
  const counts = { ok: 0, run: 0, fail: 0, total: 0 };
  for (const check of Array.isArray(rollup) ? rollup : []) {
    const result = check?.status && check.status !== 'COMPLETED' ? 'RUN' : check?.conclusion || check?.state || 'RUN';
    counts.total += 1;
    if (CI_FAIL.has(result)) counts.fail += 1;
    else if (['RUN', 'PENDING', 'EXPECTED', 'QUEUED', 'IN_PROGRESS'].includes(result)) counts.run += 1;
    else counts.ok += 1;
  }
  return counts;
}

// The child process: asks `gh` and writes the entry of one branch. Every failure writes an empty entry.
function refreshCi(dir, branch, file) {
  const gh = process.env.QC_STATUSLINE_GH || 'gh';
  const ask = (args) => JSON.parse(execFileSync(gh, args, { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'], timeout: 20000, windowsHide: true }).toString());
  const entry = { at: Date.now() };
  try {
    const pull = ask(['pr', 'view', branch, '--json', 'state,statusCheckRollup']);
    if (pull?.state === 'OPEN') {
      entry.checks = countChecks(pull.statusCheckRollup);
      try {
        // This call needs admin access to the repository. Without it, the segment shows no runner count.
        const runners = ask(['api', 'repos/{owner}/{repo}/actions/runners?per_page=100']).runners;
        const online = (Array.isArray(runners) ? runners : []).filter((runner) => runner?.status === 'online');
        if (online.length) entry.runners = { busy: online.filter((runner) => runner.busy === true).length, idle: online.filter((runner) => runner.busy !== true).length };
      } catch { /* no access or no runner: show the checks alone */ }
    }
  } catch { /* no pull request, no gh or no network: the empty entry shows nothing */ }
  const now = Date.now();
  const cache = readCiCache(file);
  for (const key of Object.keys(cache)) if (!(now - Number(cache[key]?.at) < 86400000)) delete cache[key];
  cache[branch] = entry;
  writeCiCache(file, cache);
}

function ciText(entry) {
  const checks = entry?.checks;
  if (!checks || !Number.isFinite(checks.total) || checks.total <= 0) return null;
  let text = 'CI green';
  if (checks.run > 0) text = `CI ${checks.ok}/${checks.total} ok, ${checks.run} run${checks.fail > 0 ? `, ${checks.fail} fail` : ''}`;
  else if (checks.fail > 0) text = `CI red, ${checks.fail} fail`;
  const runners = entry.runners;
  if (runners && Number.isFinite(runners.busy) && Number.isFinite(runners.idle)) text += ` · runners ${runners.busy} busy, ${runners.idle} idle`;
  return { text, color: checks.fail > 0 ? RED : checks.run > 0 ? AMBER : GREEN };
}

function ciSegment(dir, git) {
  try {
    if (process.env.QC_STATUSLINE_CI === '0' || !git?.named) return null;
    const commonDir = gitCommonDir(dir, 250);
    if (!commonDir) return null;
    // A repository without a remote has no pull request: start no child there.
    if (!/^\[remote /m.test(fs.readFileSync(path.join(commonDir, 'config'), 'utf8'))) return null;
    const file = ciCacheFile(commonDir);
    const cache = readCiCache(file);
    const entry = cache[git.branch];
    const now = Date.now();
    const age = now - Number(entry?.at);
    const asked = now - Number(entry?.asked);
    if (!(age < CI_REFRESH_MS) && !(asked < CI_REFRESH_MS)) {
      // Record the request first, so a failed or slow child still starts at most once per interval.
      cache[git.branch] = { ...(entry || {}), asked: now };
      writeCiCache(file, cache);
      const { spawn } = require('child_process');
      spawn(process.execPath, [__filename, '--refresh-ci', dir, git.branch, file], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    }
    return age < CI_STALE_MS ? ciText(entry) : null;
  } catch { return null; }
}

// Names the machine, so two machines with the same desktop are easy to tell
// apart. The color comes from the hostname, so each machine keeps its color.
const HOST_COLORS = [[20, 120, 110], [110, 40, 160], [30, 80, 170], [150, 60, 20], [140, 30, 80], [70, 100, 30]];
function hostSegment() {
  if (process.env.QC_STATUSLINE_HOST === '0') return null;
  const host = os.hostname().split('.')[0];
  if (!host) return null;
  let hash = 0;
  for (const char of host) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return { text: host.toUpperCase(), color: HOST_COLORS[hash % HOST_COLORS.length] };
}

function fleetSegment(dir) {
  try {
    // Keep in sync with fleetPath in the CLI; this script runs standalone.
    const base = process.platform === 'win32' && process.env.APPDATA
      ? process.env.APPDATA : process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
    const file = process.env.QC_FLEET_FILE || path.join(base, 'qc', 'fleet.json');
    const fleet = JSON.parse(fs.readFileSync(file, 'utf8'));
    const self = fleet?.self;
    if (typeof self !== 'string' || !/^[a-z0-9-]{1,32}$/.test(self)) return null;
    let mark = '';
    const commonDir = gitCommonDir(dir);
    if (commonDir) {
      mark = ' off';
      try {
        const node = JSON.parse(fs.readFileSync(path.join(commonDir, 'qc', 'fleet', 'node.json'), 'utf8'));
        if (Number.isSafeInteger(node?.pid) && node.pid > 0) {
          let alive = false;
          try { process.kill(node.pid, 0); alive = true; }
          catch (error) { alive = error.code === 'EPERM'; }
          if (alive) mark = node.leader === true ? ' leader' : '';
        }
      } catch { /* missing or invalid node state means off */ }
      try {
        const pairing = JSON.parse(fs.readFileSync(path.join(commonDir, 'qc', 'fleet', 'pairing.json'), 'utf8'));
        const entries = fleet.secret ? pairing?.requests : pairing?.offers;
        const completed = fleet.secret ? 'allowed' : 'accepted';
        const now = Date.now();
        const pending = Object.entries(entries || {}).filter(([id, entry]) =>
          /^[a-z0-9-]{1,32}$/.test(id) && entry && !entry[completed] &&
          typeof entry.code === 'string' && /^\d{6}$/.test(entry.code) &&
          Number.isFinite(entry.seen) && entry.seen >= now - 10 * 60 * 1000
        ).sort((a, b) => b[1].seen - a[1].seen);
        if (pending.length) {
          const [id, entry] = pending[0];
          mark += fleet.secret ? ` join? ${id} ${entry.code}` : ` joining ${id} ${entry.code}`;
          if (fleet.secret && pending.length > 1) mark += ` +${pending.length - 1}`;
        }
      } catch { /* missing or invalid pairing state adds nothing */ }
    }
    return { text: `fleet ${self}${mark}`, color: TEAL };
  } catch { return null; }
}

function gitSegmentText(info) {
  let text = `${BRANCH_ICON} ${info.branch}`;
  if (info.ahead > 0) text += ` ↑${info.ahead}`;
  if (info.behind > 0) text += ` ↓${info.behind}`;
  if (info.dirty) text += ' ●';
  return text;
}

// Formats a duration as "1h 52m" or "6d 13h", matching the two rate-limit
// reset examples: minutes only under an hour, hours dropped past a day.
function formatDuration(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function dotBar(pct) {
  const filled = Math.max(0, Math.min(10, Math.round(pct / 10)));
  return '●'.repeat(filled) + '○'.repeat(10 - filled);
}

function boxBar(pct) {
  const filled = Math.max(0, Math.min(10, Math.round(pct / 10)));
  return '▮'.repeat(filled) + '▯'.repeat(10 - filled);
}

// Context against the auto-compact window: the last autoCompactWindow in user, project and local settings, else the model window.
// agy has no auto-compact setting, so its window is the model window.
function compactWindow(projectDir, size, agy) {
  if (agy) return typeof size === 'number' && size > 0 ? size : null;
  const home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const files = [path.join(home, 'settings.json')];
  if (projectDir) files.push(path.join(projectDir, '.claude', 'settings.json'), path.join(projectDir, '.claude', 'settings.local.json'));
  let value = null;
  for (const file of files) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; /* a missing settings file sets nothing */ }
    try {
      const v = JSON.parse(text).autoCompactWindow;
      if (typeof v === 'number' && v > 0) value = v;
    } catch { /* a broken settings file sets nothing here */ }
  }
  return typeof size === 'number' && size > 0 ? Math.min(value ?? size, size) : value;
}

// The tokens in context now: the last request's input, cache writes and cache reads.
// used_percentage is not a share of context_window_size: Claude Code divides by a
// smaller effective window, so 20% of a 1M window can mean 80K tokens, not 200K.
function contextUsed(cw) {
  const u = cw?.current_usage;
  if (u && typeof u === 'object') {
    const n = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens']
      .reduce((sum, key) => sum + (typeof u[key] === 'number' ? u[key] : 0), 0);
    if (n > 0) return n;
  }
  return null;
}

// The context segment, or null before the first request.
function contextSegment(cw, projectDir, agy) {
  if (!cw || typeof cw !== 'object') return null;
  const size = cw.context_window_size;
  const window = compactWindow(projectDir, size, agy);
  const used = contextUsed(cw);
  if (used !== null && window) {
    const share = used / window;
    return { text: `◔ ${Math.round(used / 1000)}K/${Math.round(window / 1000)}K (${Math.round(share * 100)}%)`, color: share >= 0.8 ? RED : SLATE };
  }
  const pct = cw.used_percentage;
  if (typeof pct !== 'number') return null;
  return { text: `◔ ${Math.round(pct)}%`, color: pct >= 80 ? RED : SLATE };
}

// The fraction of the seven-day window elapsed so far, as a percentage, so
// the pace segment can compare actual usage against the expected usage.
function weeklyExpectedPct(resetsAt, nowSec) {
  const WINDOW = 7 * 86400;
  const windowStart = resetsAt - WINDOW;
  const elapsed = Math.min(WINDOW, Math.max(0, nowSec - windowStart));
  return (elapsed / WINDOW) * 100;
}

function configDir() {
  return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
}

// The account email lives in .claude.json, next to (or above) the settings
// the status line command itself is read from, never in the stdin payload.
function readAccountEmail() {
  const candidates = [];
  if (process.env.CLAUDE_CONFIG_DIR) candidates.push(path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json'));
  candidates.push(path.join(os.homedir(), '.claude.json'));
  for (const file of candidates) {
    try {
      const email = JSON.parse(fs.readFileSync(file, 'utf8'))?.oauthAccount?.emailAddress;
      if (email) return email;
    } catch { /* try the next candidate */ }
  }
  return null;
}

// ---- Codex usage ----------------------------------------------------------
const CODEX_SESSIONS = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions');
const CODEX_CACHE = path.join(configDir(), 'codex-usage-cache.json');
const CODEX_TTL_SEC = 60;
const CODEX_TAIL_BYTES = 256 * 1024;

function dayDir(d) {
  const p = (n) => String(n).padStart(2, '0');
  return path.join(CODEX_SESSIONS, String(d.getFullYear()), p(d.getMonth() + 1), p(d.getDate()));
}

function newestCodexFiles(count) {
  const now = new Date();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const files = [];
  for (const d of [now, yesterday]) {
    const dir = dayDir(d);
    let names;
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const n of names) {
      if (!n.endsWith('.jsonl')) continue;
      const full = path.join(dir, n);
      try { files.push({ full, mtime: fs.statSync(full).mtimeMs }); } catch { /* skip */ }
    }
  }
  return files.sort((a, b) => b.mtime - a.mtime).slice(0, count);
}

function lastRateLimits(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const len = Math.min(size, CODEX_TAIL_BYTES);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes('"rate_limits":')) continue;
      try {
        const obj = JSON.parse(lines[i]);
        const rl = obj?.payload?.rate_limits ?? obj?.rate_limits ?? obj?.payload?.info?.rate_limits;
        if (rl && typeof rl === 'object' && (rl.primary || rl.secondary)) return rl;
      } catch { /* partial first line or unrelated JSON: keep looking */ }
    }
  } finally {
    fs.closeSync(fd);
  }
  return null;
}

function codexWindows(nowSec) {
  let cached;
  try {
    const c = JSON.parse(fs.readFileSync(CODEX_CACHE, 'utf8'));
    if (typeof c.at === 'number' && nowSec - c.at < CODEX_TTL_SEC) cached = c;
  } catch { /* no usable cache */ }
  if (cached) return cached.windows;

  let windows = null;
  for (const f of newestCodexFiles(3)) {
    let rl = null;
    try { rl = lastRateLimits(f.full); } catch { /* try the next file */ }
    if (rl) {
      windows = [rl.primary, rl.secondary]
        .filter((w) => w && typeof w.used_percent === 'number' && typeof w.resets_at === 'number')
        .map((w) => ({ used: w.used_percent, minutes: w.window_minutes, resetsAt: w.resets_at }));
      break;
    }
  }
  try { fs.writeFileSync(CODEX_CACHE, JSON.stringify({ at: nowSec, windows })); } catch { /* cache is optional */ }
  return windows;
}

function codexSegment(nowSec) {
  try {
    const windows = codexWindows(nowSec);
    if (!windows || windows.length === 0) return null;
    const parts = [];
    let minLeft = 100;
    windows.forEach((w, i) => {
      const label = i === 0 ? 'codex' : `codex ${w.minutes === 300 ? '5h' : w.minutes ? `${Math.round(w.minutes / 60)}h` : '2nd'}`;
      if (w.resetsAt <= nowSec) { parts.push(`${label} reset`); return; }
      const left = Math.max(0, Math.min(100, Math.round(100 - w.used)));
      minLeft = Math.min(minLeft, left);
      const d = new Date(w.resetsAt * 1000);
      const day = d.toLocaleDateString('en-US', { weekday: 'short' });
      const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      const sameDay = d.toDateString() === new Date(nowSec * 1000).toDateString();
      parts.push(`${label} ${left}% left · resets ${sameDay ? hm : `${day} ${hm}`}`);
    });
    const color = minLeft > 50 ? GREEN : minLeft >= 20 ? AMBER : RED;
    return { text: parts.join(' · '), color };
  } catch {
    return null;
  }
}

// ---- agy (Antigravity CLI) quota ------------------------------------------
// agy sends its quota to this script when agy runs it, and this script then
// writes quota_cache.json, so a Claude Code session can show the last quota.
const AGY_DIR = path.join(os.homedir(), '.gemini');
const AGY_CACHE = path.join(AGY_DIR, 'antigravity-cli', 'quota_cache.json');
const AGY_ACCOUNTS = path.join(AGY_DIR, 'google_accounts.json');

function agyReset(sec) {
  if (sec < 3600) return `${Math.max(1, Math.round(sec / 60))}m`;
  if (sec < 48 * 3600) return `${Math.round(sec / 3600)}h`;
  return `${(sec / 86400).toFixed(1)}d`.replace('.0d', 'd');
}

function agyAge(sec) {
  if (sec < 60) return 'now';
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  return `${Math.floor(sec / 86400)}d ago`;
}

function agySegment(nowSec, liveQuota) {
  try {
    if (liveQuota && typeof liveQuota === 'object') {
      try {
        fs.mkdirSync(path.dirname(AGY_CACHE), { recursive: true });
        fs.writeFileSync(AGY_CACHE, JSON.stringify({ updated: nowSec, quota: liveQuota }));
      } catch { /* the status line must render even if the write fails */ }
    }
    let account = '';
    try {
      const email = JSON.parse(fs.readFileSync(AGY_ACCOUNTS, 'utf8'))?.active;
      if (typeof email === 'string') account = email.split('@')[0];
    } catch { /* account is optional */ }
    const prefix = `✦ agy${account ? ` ${account}` : ''}`;

    // A machine without agy has no cache folder: show nothing there.
    if (!fs.existsSync(path.dirname(AGY_CACHE))) return null;
    let cache = liveQuota && typeof liveQuota === 'object' ? { updated: nowSec, quota: liveQuota } : undefined;
    if (!cache) {
      try { cache = JSON.parse(fs.readFileSync(AGY_CACHE, 'utf8')); } catch { /* missing */ }
    }
    const quota = cache?.quota;
    if (!quota || typeof quota !== 'object' || typeof cache.updated !== 'number') {
      return { text: `${prefix} · n/a`, color: DARK_GREY };
    }
    const age = Math.max(0, nowSec - cache.updated);
    const buckets = [['gemini-5h', '5h'], ['gemini-weekly', 'wk'], ['3p-5h', '3p 5h'], ['3p-weekly', '3p wk']];
    const parts = [];
    let minLeft = 100;
    for (const [key, label] of buckets) {
      const b = quota[key];
      if (!b || typeof b.remaining_fraction !== 'number') continue;
      const left = Math.max(0, Math.min(100, Math.round(b.remaining_fraction * 100)));
      minLeft = Math.min(minLeft, left);
      const resetIn = (b.reset_in_seconds || 0) - age;
      const reset = left <= 35 && resetIn > 0 ? ` ⟳${agyReset(resetIn)}` : '';
      parts.push(`${label} ${left}%${reset}`);
    }
    if (parts.length === 0) return { text: `${prefix} · n/a`, color: DARK_GREY };
    const color = minLeft > 50 ? GREEN : minLeft >= 20 ? AMBER : RED;
    return { text: `${prefix} · ${parts.join(' · ')} · ${agyAge(age)}`, color };
  } catch {
    return null;
  }
}

// Fleet line: each node of the qc fleet with its job counts (running, done, failed), read from <repo>/.git/qc/fleet.
function fleetSegments(startDir) {
  try {
    let dir = startDir, base = null;
    for (let i = 0; i < 8 && dir; i += 1) {
      const candidate = path.join(dir, '.git', 'qc', 'fleet');
      if (fs.existsSync(path.join(candidate, 'peers.json'))) { base = candidate; break; }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
    if (!base) return null;
    const read = (name) => { try { return JSON.parse(fs.readFileSync(path.join(base, name), 'utf8')); } catch { return {}; } };
    const peers = read('peers.json'), jobs = Object.values(read('jobs.json')), self = read('node.json');
    const ids = Object.keys(peers).sort();
    if (!ids.length) return null;
    const now = Date.now();
    const leaderId = ids.find((id) => peers[id]?.leader === true) || (self.leader === true ? ids.find((id) => now - Number(peers[id]?.time) < 5000) : null);
    return ids.map((id) => {
      const peer = peers[id] || {};
      const up = now - Number(peer.time) < 120000;
      const mine = jobs.filter((job) => job.node === id && !String(job.id).startsWith('cap-'));
      let running = mine.filter((job) => ['started', 'queued', 'sent'].includes(job.state)).length;
      let bad = mine.filter((job) => ['stopped', 'failed', 'lost', 'cancelled'].includes(job.state)).length;
      let done = mine.length - running - bad, shipping = 0;
      // The leader also runs local Codex loops: count the run folders of today by the last line of loop.status.
      if (self.leader === true && id === leaderId) {
        const runs = path.join(base, '..', 'runs');
        let groups = [];
        try { groups = fs.readdirSync(runs).filter((name) => /^\d{4}-/.test(name)); } catch { /* no local runs */ }
        for (const group of groups) {
          for (const run of fs.readdirSync(path.join(runs, group))) {
            const file = path.join(runs, group, run, 'loop.status');
            let stat; try { stat = fs.statSync(file); } catch { continue; }
            if (now - stat.mtimeMs > 86400000) continue;
            const last = fs.readFileSync(file, 'utf8').trim().split('\n').pop() || '';
            if (/^STOP|^SCOUT exit [1-9]/.test(last)) bad += 1; else if (/^(DONE|INT MERGED|SCOUT exit 0)/.test(last)) done += 1; else if (/^(INT |PEER |PUSH )/.test(last)) shipping += 1; else if (/^REPUSH exit [1-9]/.test(last)) bad += 1; else if (/^(IMPLEMENT|SCOUT start|implement|loop-)/.test(last) && now - stat.mtimeMs < 7200000) running += 1;
          }
        }
      }
      const os = { darwin: 'mac', win32: 'win', linux: 'linux' }[peer.os] || peer.os || '?';
      // The leader runs local Codex runs that the fleet does not count as jobs.
      const max = peer.jobs?.max, live = typeof peer.jobs?.live === 'number' && id === leaderId ? Math.max(peer.jobs.live, running) : peer.jobs?.live;
      const slots = typeof live === 'number' && typeof max === 'number' ? ` ${live}/${max}` : '';
      return {
        text: `${up ? '●' : '○'} ${id}${id === leaderId ? '★' : ''} ${os}${slots} ▶${running}${shipping ? ` ⇪${shipping}` : ''} ✓${done} ✗${bad}`,
        color: !up ? DARK_GREY : bad > done + running ? AMBER : GREEN,
      };
    });
  } catch { return null; }
}

if (process.argv?.[2] === '--refresh-ci') {
  try { refreshCi(process.argv[3], process.argv[4], process.argv[5]); } catch { /* the next render asks again */ }
  process.exit(0);
}

let raw = '';
process.stdin.on('data', (d) => { raw += d; }).on('end', () => {
  let j = {};
  try { j = JSON.parse(raw); } catch { /* render what defaults allow */ }

  const nowSec = Math.floor(Date.now() / 1000);
  const dir = j.workspace?.current_dir || j.cwd || process.cwd();
  const git = gitInfo(dir);
  // agy runs this script too: its input names the product and carries its quota.
  const agy = j.product === 'antigravity';
  const model = j.model?.display_name;
  const fiveHour = j.rate_limits?.five_hour;
  const sevenDay = j.rate_limits?.seven_day;
  const email = readAccountEmail();

  // Leave the weekly usage where an agent can read it, since no tool exposes it.
  if (sevenDay) {
    try {
      require('fs').writeFileSync(
        require('path').join(process.env.CLAUDE_CONFIG_DIR || require('os').homedir() + '/.claude', 'weekly-usage.json'),
        JSON.stringify({ used_percentage: sevenDay.used_percentage, resets_at: sevenDay.resets_at, at: nowSec }),
      );
    } catch { /* the status line must render even if the write fails */ }
  }

  const line1 = [
    hostSegment(),
    { text: tildePath(dir), color: ORANGE_BROWN },
    git ? { text: gitSegmentText(git), color: DARK_GREY } : null,
    ciSegment(dir, git),
    fleetSegment(dir),
    contextSegment(j.context_window, j.workspace?.project_dir || dir, agy),
  ];

  const line2 = [
    model ? { text: `✱ ${model}`, color: RED } : null,
    fiveHour ? {
      text: `◱ ${dotBar(fiveHour.used_percentage)} ${Math.round(fiveHour.used_percentage)}% (${formatDuration(fiveHour.resets_at - nowSec)})`,
      color: NAVY,
    } : null,
    sevenDay ? {
      text: `◑ ${boxBar(sevenDay.used_percentage)} ${Math.round(sevenDay.used_percentage)}% (${formatDuration(sevenDay.resets_at - nowSec)})`,
      color: GREEN,
    } : null,
  ];

  let weeklyPace = null;
  if (sevenDay) {
    const used = Math.round(sevenDay.used_percentage);
    const expected = Math.round(weeklyExpectedPct(sevenDay.resets_at, nowSec));
    const onPace = used <= expected;
    weeklyPace = {
      text: `${onPace ? '✓' : '⚠'} weekly ${used}% ${onPace ? '≤' : '>'} ${expected}%`,
      color: onPace ? GREEN : AMBER,
    };
  }

  const line3 = [
    email ? { text: `⚙ ${email}`, color: DARK_GREY } : null,
    { text: `${BUILDING_ICON} ${path.basename(configDir())}`, color: BLUE },
    weeklyPace,
    codexSegment(nowSec),
    agySegment(nowSec, agy ? j.quota : null),
  ];

  const line4 = fleetSegments(j.workspace?.project_dir || dir) || [];

  const out = [renderLine(line1), renderLine(line2), renderLine(line3), renderLine(line4)].filter(Boolean).join('\n');
  process.stdout.write(out);
});
