// Tool-call activity and rate-limit events, stored in ledger/activity.jsonl.
// Event: { k, t, p, a: 'tool'|'limit'|'rl', tool, cat, files[], cmds[], ... }

const CATS = [
  ['Shell', /^(bash|powershell|exec_command|shell_command|shell|local_shell|run_command|terminal)$/i],
  ['Edit', /^(edit|multiedit|write|notebookedit|apply_patch|patch|str_replace.*|create_file)$/i],
  ['Read', /^(read|view|view_image|read_file|notebookread|ls|list)$/i],
  ['Search', /^(grep|glob|search|find|codesearch|toolsearch|tool_search.*)$/i],
  ['Web', /^(webfetch|websearch|web_search.*|fetch)$/i],
  ['Subagents', /^(agent|task|spawn_agent|send_message|list_agents|workflow|wait_agent)$/i],
  ['Asked you', /^(askuserquestion|request_user_input.*|question)$/i],
  ['Planning', /^(todowrite|todoread|update_plan|exitplanmode|enterplanmode|taskcreate|taskupdate)$/i],
  ['Browser', /^(mcp__.*(browser|preview|chrome|playwright).*|js|computer.*)$/i],
];
export function category(tool) {
  if (!tool) return 'Other';
  for (const [c, re] of CATS) if (re.test(tool)) return c;
  if (/^mcp__/.test(tool)) return 'MCP tools';
  return 'Other';
}

// Command families: "git status && npm test" -> ["git status", "npm test"]
const TWO_WORD = new Set(['git', 'npm', 'pnpm', 'yarn', 'bun', 'cargo', 'uv', 'docker', 'gh', 'dotnet', 'go', 'pip', 'npx', 'kubectl', 'make', 'poetry', 'deno']);
export function commandFamilies(cmd) {
  if (!cmd) return [];
  if (Array.isArray(cmd)) cmd = cmd[cmd.length - 1]; // ["bash","-lc","..."]
  const out = [];
  for (let seg of String(cmd).split(/&&|\|\||;|\r?\n/).slice(0, 6)) {
    seg = seg.split('|')[0].trim() // only the head of a pipeline (skip "| Select-Object", "| head").replace(/^(sudo|rtk|time|env\s+\S+=\S+)\s+/i, '').replace(/^cd\s+\S+\s*$/i, 'cd');
    let words = seg.split(/\s+/).filter(w => w && !/^[A-Z_]+=/.test(w));
    const base = w => w.replace(/^["'&]+|["']+$/g, '').replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase();
    // Unwrap wrappers: "rtk git status", "powershell -NoProfile -Command \"Get-Content x\"", "bash -lc '...'"
    for (let guard = 0; guard < 3 && words.length; guard++) {
      const b = base(words[0]);
      if (['rtk', 'sudo', 'time', 'nohup'].includes(b)) { words = words.slice(1); continue; }
      if (['powershell', 'pwsh', 'bash', 'sh', 'zsh', 'cmd', 'wsl'].includes(b)) {
        const ci = words.findIndex(w => /^(-c|-lc|-command|\/c|-e|--)$/i.test(w));
        if (ci >= 0 && words[ci + 1]) { words = words.slice(ci + 1); continue; }
      }
      break;
    }
    if (!words.length) continue;
    let w0 = base(words[0]);
    if (!/^[a-z0-9][\w.-]*$/i.test(w0) || w0.length > 30) continue;
    if (w0 === 'cd' || w0 === 'echo') continue;
    const w1 = words.slice(1).find(w => !w.startsWith('-'));
    out.push(TWO_WORD.has(w0) && w1 && /^[a-z][\w:-]*$/i.test(w1) ? `${w0} ${w1}` : w0);
  }
  return out;
}

export function extOf(file) {
  const m = String(file || '').match(/\.([A-Za-z0-9]{1,8})$/);
  return m ? m[1].toLowerCase() : null;
}

function filesFromPatch(text) {
  return [...String(text || '').matchAll(/\*\*\* (?:Update|Add|Delete) File: (.+)/g)].map(m => m[1].trim());
}

// ---- Claude Code transcript line ----
export function claudeActivity(o, where) {
  const out = [];
  const t = Date.parse(o.timestamp);
  if (o.isApiErrorMessage) {
    const text = (o.message?.content || []).map(c => c.text || '').join(' ');
    const m = text.match(/hit your (5-hour|weekly|session|daily|usage|opus) limit/i);
    if (m) out.push({ k: 'cl:' + (o.uuid || t), t, p: 'claude', w: where, a: 'limit', win: m[1].toLowerCase() });
    return out;
  }
  for (const c of o.message?.content || []) {
    if (c.type !== 'tool_use') continue;
    const inp = c.input || {};
    const file = inp.file_path || inp.notebook_path || (c.name === 'Read' ? inp.path : null);
    out.push({
      k: 'ct:' + c.id, t, p: 'claude', w: where, a: 'tool', tool: c.name, cat: category(c.name),
      files: file && /edit|write/i.test(c.name) ? [file] : undefined,
      cmds: /^(bash|powershell)$/i.test(c.name) ? commandFamilies(inp.command) : undefined,
    });
  }
  return out;
}

// ---- Codex rollout payload (response_item *_call) ----
export function codexActivity(p, t, where) {
  const out = [];
  const id = p.call_id || p.id;
  if (!id) return out;
  const push = (tool, extra = {}) => out.push({ k: `xt:${id}:${out.length}`, t, p: 'codex', w: where, a: 'tool', tool, cat: category(tool), ...extra });
  if (p.type === 'web_search_call') { push('web_search'); return out; }
  const name = p.name || p.type;
  if (name === 'write_stdin' || name === 'wait' || name === 'sleep') return out; // continuations, not new actions
  let args = p.arguments;
  if (typeof args === 'string') { try { args = JSON.parse(args); } catch { args = {}; } }
  if (name === 'apply_patch') { push('apply_patch', { files: filesFromPatch(p.input) }); return out; }
  if (name === 'exec' && typeof p.input === 'string') {
    // "code mode": a JS cell that calls tools.exec_command({cmd: "..."}), tools.apply_patch(`...`), ...
    for (const m of p.input.matchAll(/tools\.(\w+)\s*\(/g)) {
      const tool = m[1];
      if (tool === 'write_stdin' || tool === 'wait') continue;
      if (tool === 'exec_command') {
        const after = p.input.slice(m.index, m.index + 2000);
        // Unambiguous branches (a backslash only matches \\.) so a missing closing quote can't backtrack exponentially.
        const cm = after.match(/cmd\s*:\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/s);
        push(tool, { cmds: cm ? commandFamilies(cm[2].replace(/\\"/g, '"')) : [] });
      } else if (tool === 'apply_patch') {
        push(tool, { files: filesFromPatch(p.input.slice(m.index, m.index + 200000)) });
      } else push(tool);
    }
    return out;
  }
  if (/exec_command|shell/.test(name)) { push(name, { cmds: commandFamilies(args?.cmd || args?.command) }); return out; }
  push(name);
  return out;
}

// ---- Codex rate-limit snapshot from a token_count event ----
export function codexLimits(rl, t, where) {
  const out = [];
  if (!rl) return out;
  for (const [key, win] of [['primary', '5h'], ['secondary', 'week']]) {
    const w = rl[key];
    if (!w || w.used_percent == null || !w.resets_at) continue;
    out.push({ k: `rl:${win}:${w.resets_at}`, t, p: 'codex', w: where, a: 'rl', win, pct: w.used_percent, plan: rl.plan_type || undefined });
  }
  return out;
}

// ---- OpenCode tool part ----
export function opencodeActivity(part, where) {
  if (!part || part.type !== 'tool') return [];
  const inp = part.state?.input || {};
  const tool = part.tool;
  const file = inp.filePath || inp.file_path;
  return [{
    k: 'ot:' + part.id, t: part.time?.start || part.state?.time?.start || 0, p: 'opencode', w: where, a: 'tool', tool, cat: category(tool),
    files: file && /edit|write|patch/i.test(tool) ? [file] : undefined,
    cmds: /bash|shell/i.test(tool) ? commandFamilies(inp.command) : undefined,
  }];
}
