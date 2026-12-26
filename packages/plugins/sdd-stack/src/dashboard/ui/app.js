/* Harness dashboard. Reads the JSON API of `harness ui` every few seconds and redraws; it never sends anything.
   All text from the project is put into the page with textContent, never as HTML. */
"use strict";

const ORDER = ["RUNNING", "CI_PENDING", "BLOCKED", "WAITING", "STALE", "SPLIT", "PENDING", "DONE"];
const LABEL = { RUNNING: "Running", CI_PENDING: "Awaiting CI", BLOCKED: "Blocked", WAITING: "Waiting for approval",
  STALE: "Stale", SPLIT: "Split", PENDING: "Pending", DONE: "Done" };
const COLOR = { RUNNING: "--running", CI_PENDING: "--ci", BLOCKED: "--blocked", WAITING: "--waiting", STALE: "--stale",
  SPLIT: "--split", PENDING: "--pending", DONE: "--done" };
const REFRESH_MS = 3000;

const state = { snap: null, events: [], next: 0, filter: "ALL", query: "", tab: "backlog", paused: false, open: null,
  cost: null, viewer: null, session: { actions: false, token: "", dry_run: false, login_required: false, user: null }, plan: null, sending: false, tabChosen: false };

const $ = (id) => document.getElementById(id);

function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style") el.style.cssText = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}

const fmt = (n) => Number(n || 0).toLocaleString("en-US");
const money = (n) => "$" + Number(n || 0).toFixed(2);
const short = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "k" : String(n || 0));
const duration = (s) => (s >= 60 ? Math.floor(s / 60) + "m " + Math.round(s % 60) + "s" : Math.round(s || 0) + "s");
const clock = (ts) => (ts || "").replace("T", " ").slice(0, 19);

async function get(path) {
  const res = await fetch(path, { cache: "no-store" });
  const body = await res.json();
  if (res.status === 401) showLogin();                    // the login ended (server restarted, or it expired)
  if (!res.ok) throw new Error(body.error || res.statusText);
  return body;
}

/* Accounts: when the project has them, nothing is shown before a login and the name of an action is the account's. */
function showLogin() { $("login").hidden = false; if (document.activeElement !== $("login-password")) $("login-name").focus(); }
function applySession(sess) {
  state.session = sess;
  const user = sess.user;
  $("login").hidden = !(sess.login_required && !user);
  $("user").hidden = $("logout").hidden = !user;
  if (user) {
    $("user").textContent = `${user.name} · ${user.role}`;
    $("who").value = user.name;
  }
  $("who").readOnly = Boolean(user);
}
async function login(event) {
  event.preventDefault();
  const res = await fetch("/api/login", { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: $("login-name").value, password: $("login-password").value }) });
  const body = await res.json();
  $("login-password").value = "";
  $("login-error").hidden = res.ok;
  if (!res.ok) { $("login-error").textContent = body.error || "Login refused"; return; }
  applySession(body);
  refresh();
}
async function logout() {
  const res = await fetch("/api/logout", { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, body: "{}" });
  applySession(await res.json());
}

/* A changing request: carries the session token, which only a page served by this server can read. */
async function post(path, payload) {
  const res = await fetch(path, { method: "POST", cache: "no-store",
    headers: { "Content-Type": "application/json", "X-Harness-Token": state.session.token }, body: JSON.stringify(payload || {}) });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || res.statusText);
  return body;
}

function who() {
  if (state.session.user) return state.session.user.name;
  const name = $("who").value.trim();
  if (!name) { $("who").focus(); throw new Error("Enter your name first: every action is recorded with it."); }
  try { localStorage.setItem("harness-name", name); } catch (e) { /* the name is then asked again next time */ }
  return name;
}

function statusBadge(status) {
  return h("span", { class: "status" }, h("i", { style: `background: var(${COLOR[status] || "--pending"})` }), LABEL[status] || status);
}

function stackedBar(counts, total) {
  const bar = h("div", { class: "bar", role: "img", "aria-label": ORDER.filter((s) => counts[s]).map((s) => `${counts[s]} ${LABEL[s]}`).join(", ") });
  for (const s of ["DONE", "RUNNING", "CI_PENDING", "SPLIT", "STALE", "WAITING", "BLOCKED", "PENDING"]) {
    if (counts[s]) bar.append(h("span", { class: "s-" + s, style: `width:${(100 * counts[s]) / Math.max(total, 1)}%`, title: `${counts[s]} ${LABEL[s]}` }));
  }
  return bar;
}

/* ---------- header, stages, tiles ---------- */
function drawHeader(snap) {
  const p = snap.project;
  $("project").textContent = p.name || "Harness";
  document.title = `${p.name || "Harness"} - harness`;
  $("meta").textContent = [p.profile, `${p.model} via ${p.adapter}`, `isolation ${p.isolation}`, `sandbox ${p.sandbox}`, `engine ${p.engine}`].filter(Boolean).join("  ·  ");
  const run = $("run-pill");
  run.className = "pill" + (snap.run.active ? " on" : "");
  run.textContent = snap.run.active ? `running${snap.run.task ? " " + snap.run.task : ""}` : "idle";
  const ledger = $("ledger-pill");
  const broken = snap.ledger.problems.length;
  ledger.className = "pill " + (broken ? "bad" : "good");
  ledger.textContent = broken ? "ledger broken" : "ledger intact";
  ledger.title = broken ? snap.ledger.problems.join("\n") : "Every ledger entry links to the one before it.";
  $("updated").textContent = "updated " + new Date().toLocaleTimeString();
}

function drawStages(snap) {
  const names = { empty: "not started", drafted: "awaiting approval", partial: "in progress", done: "complete", running: "running", problem: "needs attention" };
  $("stages").replaceChildren(...snap.stages.map((st, i) => {
    const more = [];
    if (st.files && st.files.length) {
      more.push(h("details", {}, h("summary", {}, "files"), h("ul", {}, st.files.map((f) => h("li", {}, `${f.file} (${f.status}, ${f.sections} sections)`)))));
    }
    if (st.problems && st.problems.length) {
      more.push(h("details", { open: true }, h("summary", {}, "problems"), h("ul", {}, st.problems.map((p) => h("li", {}, p)))));
    }
    return h("li", { class: "stage " + st.state },
      h("div", { class: "stage-step" }, `Stage ${i + 1} · ${names[st.state] || st.state}`),
      h("div", { class: "head" }, st.title), h("div", {}, st.headline), h("div", { class: "muted small" }, st.detail), more);
  }));
}

function tile(label, value, sub, extra) {
  return h("div", { class: "tile" }, h("div", { class: "label" }, label), h("div", { class: "value" }, value), h("div", { class: "sub" }, sub || ""), extra);
}

function drawTiles(snap) {
  const c = snap.counts, u = snap.usage, b = snap.budget || {};
  const pct = snap.total ? Math.round((100 * c.DONE) / snap.total) : 0;
  const budget = b.run_usd ? `run limit ${money(b.run_usd)}` : b.run_tokens ? `run limit ${short(b.run_tokens)} tokens` : "no run limit set";
  $("tiles").replaceChildren(
    tile("Backlog progress", `${c.DONE} / ${snap.total}`, `${pct}% done`, stackedBar(c, snap.total)),
    tile("Running", c.RUNNING + c.CI_PENDING, c.CI_PENDING ? `${c.CI_PENDING} awaiting CI` : snap.run.active ? "a run is active" : "no run active"),
    tile("Blocked", c.BLOCKED, c.BLOCKED ? "need a person" : "none"),
    tile("Waiting / stale", `${c.WAITING} / ${c.STALE}`, "approval · changed spec"),
    tile("Tokens", short(u.tokens), `${short(u.cache_read_tokens)} read from cache`),
    tile("Cost", money(u.cost_usd), budget));
}

/* ---------- backlog ---------- */
function drawPhases(snap) {
  $("phases").replaceChildren(...snap.phases.map((p) => h("div", { class: "phase" },
    h("strong", {}, `Phase ${p.phase}`), stackedBar(p, p.total),
    h("span", { class: "muted small count" }, `${p.DONE}/${p.total} done${p.BLOCKED ? `, ${p.BLOCKED} blocked` : ""}`))));
}

function drawFilters(snap) {
  const make = (key, text) => h("button", { class: "chip", type: "button", "aria-pressed": String(state.filter === key),
    onclick: () => { state.filter = key; drawBacklog(); } }, text);
  $("filters").replaceChildren(make("ALL", `All ${snap.total}`), ...ORDER.filter((s) => snap.counts[s]).map((s) => make(s, `${LABEL[s]} ${snap.counts[s]}`)));
}

function visibleTasks() {
  const q = state.query.trim().toLowerCase();
  return state.snap.tasks.filter((t) => (state.filter === "ALL" || t.status === state.filter) &&
    (!q || [t.id, t.title, t.slice, t.kind].join(" ").toLowerCase().includes(q)));
}

function drawBacklog() {
  const snap = state.snap;
  drawPhases(snap);
  drawFilters(snap);
  const rows = visibleTasks().map((t) => {
    const dots = h("span", { class: "dots", title: `${t.attempts} of ${t.ladder} ladder steps used` },
      Array.from({ length: Math.max(t.ladder, t.attempts) }, (_, i) => h("i", { class: i < t.attempts ? "used" : "" })));
    return h("tr", { tabindex: "0", onclick: () => openTask(t.id), onkeydown: (e) => { if (e.key === "Enter") openTask(t.id); } },
      h("td", {}, h("div", { class: "title" }, h("code", {}, t.id), "  ", t.title),
        t.reason ? h("div", { class: "reason" }, t.reason) : null,
        t.waiting_for.length ? h("div", { class: "muted small" }, "waits for approval of " + t.waiting_for.join(", ")) : null),
      h("td", {}, statusBadge(t.status)), h("td", {}, t.kind), h("td", {}, t.phase), h("td", {}, t.slice || "-"),
      h("td", {}, dots, " ", h("span", { class: "muted small" }, t.attempts)),
      h("td", { class: "num" }, t.tokens ? short(t.tokens) : "-"), h("td", { class: "num" }, t.cost_usd ? money(t.cost_usd) : "-"),
      h("td", { class: "muted small" }, t.deps.join(", ") || "-"));
  });
  $("tasks").querySelector("tbody").replaceChildren(...rows);
  $("empty").hidden = rows.length > 0;
}

/* ---------- graph ---------- */
function drawGraph() {
  const tasks = state.snap.tasks, W = 176, H = 40, GX = 60, GY = 14, PAD = 16, NS = "http://www.w3.org/2000/svg";
  const svg = $("graph");
  const columns = new Map();
  for (const t of tasks) { if (!columns.has(t.layer)) columns.set(t.layer, []); columns.get(t.layer).push(t); }
  const pos = {};
  for (const [layer, members] of columns) members.forEach((t, i) => { pos[t.id] = { x: PAD + layer * (W + GX), y: PAD + i * (H + GY) }; });
  const width = PAD * 2 + Math.max(1, columns.size) * (W + GX) - GX;
  const height = PAD * 2 + Math.max(1, ...[...columns.values()].map((m) => m.length)) * (H + GY) - GY;
  svg.setAttribute("width", width); svg.setAttribute("height", height); svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  const s = (tag, attrs, text) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); if (text) el.textContent = text; return el; };
  const parts = [];
  for (const t of tasks) for (const d of t.deps) {
    if (!pos[d]) continue;
    const a = pos[d], b = pos[t.id], x1 = a.x + W, y1 = a.y + H / 2, x2 = b.x, y2 = b.y + H / 2, mx = (x1 + x2) / 2;
    parts.push(s("path", { class: "edge", d: `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}` }));
  }
  for (const t of tasks) {
    const p = pos[t.id], g = s("g", { class: "node", tabindex: "0", role: "button", "aria-label": `${t.id} ${t.title}, ${LABEL[t.status]}`, transform: `translate(${p.x},${p.y})` });
    g.append(s("rect", { width: W, height: H, rx: 8, style: `stroke: var(${COLOR[t.status]})` }),
      s("rect", { width: 6, height: H, rx: 3, style: `fill: var(${COLOR[t.status]}); stroke: none` }),
      s("text", { x: 14, y: 16 }, t.id), s("text", { x: 14, y: 31, class: "sub" }, t.title.length > 24 ? t.title.slice(0, 23) + "…" : t.title));
    g.addEventListener("click", () => openTask(t.id));
    g.addEventListener("keydown", (e) => { if (e.key === "Enter") openTask(t.id); });
    parts.push(g);
  }
  svg.replaceChildren(...parts);
  $("legend").replaceChildren(...ORDER.filter((st) => state.snap.counts[st]).map((st) => statusBadge(st)));
}

/* ---------- activity ---------- */
const GOOD = new Set(["task_done", "all_done", "split_parent_done", "task_green", "inbox_applied", "documents_approved", "rules_approved"]);
const BAD = new Set(["task_blocked", "ci_halt", "state_orphans", "run_budget_reached", "rules_approval_needed"]);
const WAIT = new Set(["env_wait", "infra_retry", "usage_limit", "auth_required", "idle_waiting_for_unblock", "recovered_after_crash"]);

function describe(e) {
  switch (e.event) {
    case "attempt": {
      const gates = Object.entries(e.gates || {}), failed = gates.filter(([, ok]) => !ok).map(([g]) => g);
      const use = e.usage ? `, ${short((e.usage.input_tokens || 0) + (e.usage.output_tokens || 0) + (e.usage.cache_write_tokens || 0))} tokens` : "";
      return `attempt ${e.attempt} (${e.mode}) with ${e.model || e.adapter}: ` + (failed.length ? `failed ${failed.join(", ")}` : `${gates.length} gates passed`) + `, ${e.turns || 0} turns, ${duration(e.duration_s)}${use}`;
    }
    case "task_done": return `accepted on attempt ${e.attempt}, commit ${(e.commit || "").slice(0, 10)}`;
    case "task_green": return `passed its gates; waiting for the pipeline of ${(e.commit || "").slice(0, 10)}`;
    case "task_blocked": return e.reason || "blocked";
    case "task_split": return "split into subtasks";
    case "run_started": return `run started with ${[e.model, e.adapter].filter(Boolean).join(" via ")}, profile ${e.profile || "-"}`;
    case "stage_started": return `stage ${e.stage} started`;
    case "env_wait": return `gate ${e.gate} cannot run (${e.summary}); waiting, nothing charged`;
    case "infra_retry": return `provider failed; retry ${e.attempt} in ${e.delay}s`;
    case "usage_limit": return "provider usage limit reached; waiting";
    case "auth_required": return "provider login required";
    case "ci_result": return `pipeline round ${e.round}: ${e.ok ? "green" : "red"} - ${e.summary}`;
    case "ci_halt": return `stopped: ${e.reason}`;
    case "unblocked": return "unblocked by a person";
    case "requirement_submitted": return `${e.kind} requirement "${e.title}" submitted by ${e.by}${e.queued ? " (to the inbox)" : ""}`;
    case "plan_update_started": return `the submitted requirements changed (${e.submissions} now); updating the plan`;
    case "requirement_withdrawn": return `requirement ${e.file} withdrawn by ${e.by}`;
    case "documents_approved": return `${(e.files || []).join(", ")} approved by ${e.by}${e.queued ? " (to the inbox)" : ""}`;
    case "job_started": return `${e.job === "plan" ? "planning" : "build"} started by ${e.by}${e.dry_run ? " (dry run)" : ""}`;
    case "document_edited": return `${e.file} edited by ${e.by}${e.queued ? " (to the inbox)" : ""}; it is a draft again`;
    case "task_reopened": return `built again: ${(e.refs || []).join(", ")} changed after it was accepted`;
    case "phase_signed_off": return `phase ${e.phase} signed off by ${e.by}${e.queued ? " (to the inbox)" : ""}`;
    case "rules_approved": return `${(e.changes || []).length} rule change(s) approved by ${e.by}${e.queued ? " (to the inbox)" : ""}`;
    case "rules_approval_needed": return `${(e.changes || []).length} rule change(s) wait for a person's approval; nothing runs until then`;
    case "job_stopped": return `${e.job === "plan" ? "planning" : "build"} stopped by ${e.by}`;
    case "all_done": return "every task is done";
    case "inbox_applied": return `applied ${(e.commits || []).join(", ")} from the inbox branch`;
    case "run_budget_reached": return "run budget reached; stopped";
    case "state_orphans": return `state records without a task: ${(e.tasks || []).join(", ")}`;
    default: return "";
  }
}

function drawFeed() {
  const items = state.events.slice(-300).reverse().map((e) => {
    const cls = BAD.has(e.event) || (e.event === "attempt" && Object.values(e.gates || {}).some((ok) => !ok)) ? "ev-bad"
      : GOOD.has(e.event) ? "ev-good" : WAIT.has(e.event) ? "ev-wait" : "";
    return h("li", { class: cls }, h("span", { class: "muted small mono" }, clock(e.ts)),
      h("span", { class: "what" }, e.event.replace(/_/g, " "), e.task ? " " : "", e.task ? h("button", { class: "linkish", type: "button", onclick: () => openTask(e.task) }, e.task) : null),
      h("span", { class: "text" }, describe(e)));
  });
  $("feed").replaceChildren(...(items.length ? items : [h("li", {}, h("span", { class: "muted" }, "No entries yet. They appear when a run starts."))]));
}

/* ---------- cost ---------- */
function drawCost() {
  const c = state.cost;
  if (!c) return;
  const titles = { task: "By task", kind: "By task kind", step: "By ladder step", model: "By model" };
  const cards = Object.keys(titles).map((key) => {
    const rows = c[key] || [], useCost = rows.some((r) => r.cost_usd > 0), top = Math.max(1, ...rows.map((r) => (useCost ? r.cost_usd : r.tokens)));
    return h("div", { class: "card" }, h("h3", {}, titles[key]),
      rows.length ? rows.slice(0, 25).map((r) => h("div", { class: "row" },
        key === "task" ? h("button", { class: "linkish key", type: "button", onclick: () => openTask(r.key) }, r.key) : h("span", { class: "key" }, r.key),
        h("div", { class: "track", title: `${r.attempts} attempt(s)` }, h("span", { style: `width:${(100 * (useCost ? r.cost_usd : r.tokens)) / top}%` })),
        h("span", { class: "num" }, short(r.tokens) + " tok"), h("span", { class: "num" }, money(r.cost_usd))))
        : h("p", { class: "muted" }, "No token use recorded yet."));
  });
  $("cost").replaceChildren(...cards);
}

/* ---------- plan mode ---------- */
const STEP_TITLE = { requirements: "Requirements", specs: "Specifications", backlog: "Backlog" };
const STEP_STATE = { none: "not generated yet", running: "being written", generated: "generated", failed: "not accepted" };

async function act(path, payload, done) {
  if (state.sending) return;
  state.sending = true;
  try {
    const result = await post(path, payload);
    if (done) done(result);
    await refresh();
  } catch (err) {
    $("plan-next").className = "next bad";
    $("plan-next").textContent = err.message;
  } finally {
    state.sending = false;
    if (state.plan) drawPlanActions(state.plan);
  }
}

const guarded = (fn) => () => { try { fn(who()); } catch (err) { $("plan-next").className = "next bad"; $("plan-next").textContent = err.message; } };

/* The model the planning stages run on: what the person typed, else the configured choice (sent as "", so the
   harness resolves it the same way the command line does). */
function planModel() {
  const typed = $("plan-model").value.trim();
  return state.plan && typed === state.plan.planning.model ? "" : typed;
}

function drawPlanModel(plan) {
  const p = plan.planning, input = $("plan-model");
  if (document.activeElement !== input && !input.dataset.touched) input.value = p.model;
  $("plan-models").replaceChildren(...[...new Set([p.model, p.recommended, p.build_model].filter(Boolean))].map((m) => h("option", { value: m })));
  input.disabled = !state.session.actions;
  $("plan-model-note").textContent = `Planning runs on ${p.adapter}` + (p.same_adapter ? "" : ` (the build uses ${p.build_adapter})`)
    + `. The build model is ${p.build_model}` + (p.model !== p.build_model ? "; planning uses a stronger one because it decides what gets built." : ".");
}

function drawRules(plan) {
  const rules = plan.rules, pill = $("rules-pill"), on = state.session.actions;
  pill.hidden = !rules.enforced;
  pill.className = "pill " + (rules.ok ? "good" : "bad");
  pill.textContent = rules.ok ? "rules approved" : "rules changed";
  pill.title = rules.ok ? `Approved by ${rules.approved_by || "?"} on ${clock(rules.approved_at)}.` : "Open the Plan view to review and approve.";
  $("rules-box").hidden = rules.ok;
  if (rules.ok) return;
  $("rules-changes").replaceChildren(...rules.changes.map((c) => h("div", { class: "doc" },
    h("span", { class: "name" }, h("code", {}, c.file), "  ", h("span", { class: "tag " + c.change.replace(" ", "-") }, c.change)),
    c.file.startsWith("(") || c.change === "removed" || c.change === "never approved" ? null
      : h("button", { class: "ghost small", type: "button", onclick: () => openDocument(c.file, c.file) }, "Read"))));
  $("rules-actions").replaceChildren(
    on ? h("button", { class: "primary", type: "button", disabled: state.sending, onclick: guarded((name) => act("/api/rules/approve", { author: name })) }, "I reviewed them: approve the rules")
      : h("span", { class: "muted small" }, "Approve in a terminal: harness rules approve --by NAME"),
    rules.approved_by ? h("span", { class: "muted small" }, `Last approved by ${rules.approved_by} on ${clock(rules.approved_at)}`) : null);
}

function drawSignoffs(plan) {
  const waiting = (plan.signoffs || []).filter((s) => s.complete && !s.signed), on = state.session.actions;
  $("signoff-box").hidden = !waiting.length;
  $("signoff-actions").replaceChildren(...waiting.map((s) => on
    ? h("button", { class: "primary", type: "button", disabled: state.sending, onclick: guarded((name) => act("/api/signoff", { author: name, phase: s.phase })) },
      `I reviewed phase ${s.phase}: sign it off` + (s.outdated ? " again" : ""))
    : h("span", { class: "muted small" }, `In a terminal: harness signoff ${s.phase} --by NAME`)));
}

function planHint(plan) {
  const jobs = plan.jobs, failed = plan.steps.find((st) => st.state === "failed");
  if (!plan.rules.ok) return ["bad", `${plan.rules.changes.length} rule change(s) wait for a person's approval. Planning and building are stopped until then.`];
  const queued = plan.queued.length ? ` ${plan.queued.length} change(s) wait in the inbox.` : "";
  if (jobs.plan.running) return ["", "The planning stages are running. Their output appears below; documents appear as each stage is accepted." + queued];
  if (jobs.build.running || plan.busy) return ["", "The harness is building. You can still submit and approve: changes go to the inbox, and the harness takes them in after its current task, then updates the plan." + queued];
  if (!plan.submissions.length) return ["", "Start here: submit the business and technical requirements of the application."];
  if (failed) return ["bad", `${STEP_TITLE[failed.key]} was not accepted by its gates. Read the reason below, adjust the requirements, then generate again.`];
  if (plan.steps[0].state === "none") return ["", `${plan.submissions.length} requirement(s) submitted. Generate the plan when the owners have submitted theirs.`];
  if (plan.steps.some((st) => st.key !== "backlog" && st.problems.length)) return ["bad", "A document leaves its fixed format (see below). Generate the plan again, or correct the file."];
  if (plan.new_inputs) return ["warn", `${plan.new_inputs} submission(s) are not in the plan yet. Update the plan to include them.`];
  if (plan.drafts.length) return ["warn", `${plan.drafts.length} document(s) are drafts. Review and approve them; tasks that cite a draft do not run.`];
  if (plan.ready.build) return ["good", "The plan is approved and the backlog is valid. The build can start."];
  return ["warn", plan.ready.build_note || "The plan is not complete yet."];
}

function drawPlanActions(plan) {
  const on = state.session.actions, jobs = plan.jobs, free = !state.sending;
  const idle = !plan.busy && !state.sending && plan.rules.ok;      // nothing starts on rules nobody approved
  const hasPlan = plan.steps[0].state !== "none";
  const buttons = [];
  if (jobs.plan.running) buttons.push(h("button", { class: "ghost danger", type: "button", disabled: !on, onclick: guarded((name) => act("/api/plan/stop", { author: name })) }, "Stop planning"));
  else buttons.push(h("button", { class: "primary", type: "button", disabled: !on || !idle || !plan.ready.plan,
    onclick: guarded((name) => act("/api/plan/start", { author: name, from: "requirements", model: planModel() })) }, hasPlan ? "Update plan" : "Generate plan"));
  buttons.push(h("button", { class: "ghost", type: "button", disabled: !on || !free || !plan.drafts.length,
    onclick: guarded((name) => act("/api/approve", { author: name })) }, `Approve all drafts${plan.drafts.length ? ` (${plan.drafts.length})` : ""}`));
  if (jobs.build.running) buttons.push(h("button", { class: "ghost danger", type: "button", disabled: !on, onclick: guarded((name) => act("/api/build/stop", { author: name })) }, "Stop build"));
  else buttons.push(h("button", { class: "primary", type: "button", disabled: !on || !idle || !plan.ready.build, title: plan.ready.build_note || "",
    onclick: guarded((name) => act("/api/build/start", { author: name }, () => selectTab("backlog"))) }, "Start build"));
  if (state.session.dry_run) buttons.push(h("span", { class: "tag new", title: "Jobs started here use the fake model and its fixtures." }, "dry run"));
  $("plan-actions").replaceChildren(...buttons);
}

function drawPlan() {
  const plan = state.plan;
  if (!plan) return;
  const on = state.session.actions, idle = !plan.busy && !state.sending, free = !state.sending;
  const [tone, text] = planHint(plan);
  $("plan-next").className = "next " + tone;
  $("plan-next").textContent = text;
  $("req-form").hidden = !on;
  $("readonly-note").hidden = on;
  drawPlanModel(plan);
  drawRules(plan);
  $("req-send").disabled = !free;
  $("req-send").textContent = plan.busy ? "Submit to the inbox" : "Submit requirement";
  drawPlanActions(plan);

  $("subs-title").textContent = `Submitted (${plan.submissions.length})`;
  $("subs").replaceChildren(...(plan.submissions.length ? plan.submissions.map((sub) => h("div", { class: "submission" },
    h("div", { class: "head" },
      h("span", {}, h("span", { class: "tag " + sub.kind }, sub.kind), "  ", h("strong", {}, sub.title)),
      h("span", {}, sub.queued ? h("span", { class: "tag new", title: "Waits in the inbox; the harness takes it in after its current task." }, "in the inbox")
        : sub.included ? null : h("span", { class: "tag new", title: "Submitted after the plan was last generated." }, "not in plan yet"))),
    h("div", { class: "muted small" }, [sub.author, clock(sub.submitted)].filter(Boolean).join(" · ")),
    h("div", { class: "excerpt" }, sub.excerpt),
    h("div", { class: "files", style: "margin-top:6px" },
      h("button", { class: "ghost small", type: "button", onclick: () => openDocument(sub.file, sub.title) }, "Read"),
      on && !sub.queued ? h("button", { class: "ghost small danger", type: "button", disabled: !free,
        onclick: guarded((name) => { if (confirm(`Withdraw "${sub.title}"? The plan will no longer include it after the next update.`)) act("/api/requirements/withdraw", { file: sub.file, author: name }); }) }, "Withdraw") : null)))
    : [h("p", { class: "muted" }, "Nothing submitted yet.")]));

  $("plan-steps").replaceChildren(...plan.steps.map((st) => h("li", { class: st.state },
    h("div", { class: "head" }, h("strong", {}, STEP_TITLE[st.key]),
      h("span", { class: "muted small" }, STEP_STATE[st.state] + (st.updated_at && st.state !== "none" ? " · " + clock(st.updated_at) : ""))),
    st.reason ? h("div", { class: "box bad", style: "margin-top:8px" }, st.reason) : null,
    st.documents.map((doc) => h("div", { class: "doc" },
      h("span", { class: "name" }, doc.kind === "decision" ? h("strong", {}, doc.title) : h("code", {}, doc.file), "  ",
        h("span", { class: "tag " + doc.status.replace(" ", "-") }, doc.status),
        doc.kind === "decision" ? null : h("span", { class: "muted small" }, `  ${doc.sections} ${st.key === "backlog" ? "task(s)" : "section(s)"}`)),
      h("span", { class: "files" },
        h("button", { class: "ghost small", type: "button", onclick: () => openDocument(doc.file, doc.file) }, "Read"),
        on && st.key !== "backlog" && !["approved", "accepted", "superseded"].includes(doc.status) ? h("button", { class: "ghost small", type: "button", disabled: !free,
          onclick: guarded((name) => act("/api/approve", { files: [doc.file], author: name })) }, doc.kind === "decision" ? "Accept" : "Approve") : null))),
    st.problems && st.problems.length ? h("ul", { class: "plain small bad-text" }, st.problems.map((p) => h("li", {}, p))) : null,
    on && st.key !== "requirements" && plan.steps[0].state !== "none" ? h("button", { class: "linkish small", type: "button", disabled: !idle, style: "margin-top:6px",
      onclick: guarded((name) => act("/api/plan/start", { author: name, from: st.key, model: planModel() })) }, `Generate again from ${STEP_TITLE[st.key].toLowerCase()}`) : null)));

  const job = plan.jobs.build.running || (!plan.jobs.plan.running && plan.jobs.build.started > plan.jobs.plan.started) ? plan.jobs.build : plan.jobs.plan;
  const label = job.name === "build" ? "Build" : "Planning";
  $("job-title").textContent = !job.started ? "Job output" : job.running ? `${label} is running (started ${clock(job.started)})`
    : `${label} ended ${clock(job.ended)}${job.exit === 0 ? "" : job.exit === null ? "" : `, exit code ${job.exit}`}`;
  const log = $("job-log"), atEnd = log.scrollTop + log.clientHeight >= log.scrollHeight - 20;
  log.textContent = job.log.length ? job.log.join("\n") : "Nothing has been started from here yet.";
  if (atEnd) log.scrollTop = log.scrollHeight;
}

async function openDocument(file, title) {
  $("viewer").hidden = false;
  $("v-title").textContent = title;
  $("v-body").replaceChildren(h("p", { class: "muted" }, "Loading…"));
  try { state.viewer = { file: await get("/api/document?file=" + encodeURIComponent(file)), raw: true, doc: file, editing: false }; drawViewer(); }
  catch (err) { $("v-body").replaceChildren(h("p", { class: "muted" }, String(err.message))); }
}

/* Editing a requirement, specification or decision in the page. The server checks the fixed format before it
   saves, and a saved edit is a draft again: it has to be approved anew. */
function editDocument() {
  state.viewer.editing = true;
  drawViewer();
}

async function saveDocument() {
  const area = document.getElementById("v-text"), note = document.getElementById("v-msg");
  try {
    const out = await post("/api/document", { file: state.viewer.doc, text: area.value, author: who() });
    $("viewer").hidden = true;
    $("plan-next").className = "next good";
    $("plan-next").textContent = out.changed ? `Saved as a draft${out.queued ? " to the inbox" : ""}; it needs approval again.` : "Nothing changed.";
    await refresh();
  } catch (err) {
    note.className = "viewer-msg bad-text";
    note.textContent = err.message;
  }
}

async function submitRequirement(event) {
  event.preventDefault();
  const msg = $("req-msg");
  try {
    const payload = { author: who(), kind: new FormData($("req-form")).get("kind"), title: $("req-title").value, body: $("req-body").value };
    $("req-send").disabled = true;
    await post("/api/requirements", payload);
    $("req-title").value = ""; $("req-body").value = "";
    msg.className = "small ok-text"; msg.textContent = "Submitted and recorded.";
    await refresh();
  } catch (err) {
    msg.className = "small bad-text"; msg.textContent = err.message;
  } finally { $("req-send").disabled = false; }
}

/* ---------- task drawer ---------- */
function kv(pairs) {
  return h("dl", { class: "kv" }, pairs.filter(([, v]) => v !== "" && v !== null && v !== undefined && !(Array.isArray(v) && !v.length))
    .flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)]));
}
const taskLinks = (ids) => (ids || []).map((id, i) => [i ? ", " : "", h("button", { class: "linkish", type: "button", onclick: () => openTask(id) }, id)]);

function closeTask() {
  state.open = null;
  $("drawer").hidden = true;
  writeHash();
}

async function openTask(id) {
  state.open = id;
  writeHash();
  $("drawer").hidden = false;
  await drawTask();
}

async function drawTask() {
  if (!state.open) return;
  let d;
  try { d = await get("/api/task?id=" + encodeURIComponent(state.open)); } catch (err) { $("d-body").replaceChildren(h("p", { class: "muted" }, String(err.message))); return; }
  const t = d.task, st = d.state, row = (state.snap.tasks.find((x) => x.id === state.open) || {});
  $("d-title").replaceChildren(h("code", {}, state.open), "  ", t.title || "");
  $("d-sub").replaceChildren(statusBadge(row.status || st.status || "PENDING"), `   ${t.kind || ""}${t.slice ? " · slice " + t.slice : ""}${t.phase !== undefined ? " · phase " + t.phase : ""}`);
  const body = [];
  if (st.reason) body.push(h("h3", {}, "Why it stopped"), h("div", { class: "box bad" }, st.reason));
  body.push(h("h3", {}, "Task"), kv([["Goal", t.goal], ["Acceptance", t.acceptance && t.acceptance.length ? h("ul", { class: "plain" }, t.acceptance.map((a) => h("li", {}, a))) : ""],
    ["Allowed paths", (t.paths || []).join("\n")], ["Locked", (t.locked || []).join("\n")], ["Gates", (t.gates || []).join(" → ")],
    ["Tests", t.tests], ["Spec", (t.spec || []).join(", ")], ["Requirements", (t.reqs || []).join(", ")], ["Topics", (t.topics || []).join(", ")],
    ["Depends on", t.deps && t.deps.length ? h("span", {}, taskLinks(t.deps)) : ""], ["Needed by", t.dependants && t.dependants.length ? h("span", {}, taskLinks(t.dependants)) : ""],
    ["Commit", st.commit ? h("code", {}, st.commit.slice(0, 12)) : ""], ["Updated", clock(st.updated_at)],
    ["Use so far", st.usage ? `${short((st.usage.input_tokens || 0) + (st.usage.output_tokens || 0) + (st.usage.cache_write_tokens || 0))} tokens, ${money(st.usage.cost_usd)}` : ""]]));
  body.push(h("h3", {}, `Attempts (${d.attempts.length})`));
  if (!d.attempts.length) body.push(h("p", { class: "muted" }, "Nothing has run for this task yet."));
  for (const a of d.attempts.slice().reverse()) {
    const known = a.gates !== undefined;
    body.push(h("div", { class: "attempt " + (known ? (a.ok ? "ok" : "fail") : "") },
      h("div", { class: "line" }, h("strong", {}, known && a.attempt ? `Attempt ${a.attempt} · ${a.mode}` : a.run),
        h("span", { class: "muted small" }, known ? [a.model, `${a.turns} turns`, duration(a.duration_s), `${short(a.tokens)} tokens`, money(a.usage.cost_usd), a.timed_out ? "timed out" : "", a.overflow ? "context overflow" : ""].filter(Boolean).join(" · ") : "")),
      known ? h("div", { class: "gates" }, a.gates.map((g) => h("span", { class: "gate " + (g.flaky ? "flaky" : g.ok ? "pass" : "fail"), title: g.summary }, (g.ok ? "✓ " : "✗ ") + g.name + (g.flaky ? " (rerun)" : "")))) : null,
      known && a.gates.some((g) => !g.ok) ? h("div", { class: "small" }, a.gates.filter((g) => !g.ok).map((g) => h("div", {}, h("strong", {}, g.name + ": "), g.summary))) : null,
      a.final_text ? h("div", { class: "muted small", style: "margin-top:6px" }, "Model's last line: " + a.final_text) : null,
      h("div", { class: "files", style: "margin-top:8px" }, a.files.map((f) => h("button", { class: "ghost small", type: "button", onclick: () => openFile(state.open, a.run, f) }, fileLabel(f))))));
  }
  if (st.history && st.history.length) body.push(h("h3", {}, "History"), h("ul", { class: "plain" }, st.history.map((x) => h("li", {}, x))));
  if (st.handover) body.push(h("h3", {}, "Note for the next attempt"), h("div", { class: "box" }, st.handover));
  $("d-body").replaceChildren(...body);
}

const fileLabel = (f) => ({ "CONTEXT.md": "Contract", "PROMPT.md": "Full prompt", "gates.txt": "Gate report", "transcript.jsonl": "Transcript",
  "transcript.txt": "Transcript", "handover.md": "Hand-over note", "work.patch": "Discarded work" }[f] || f);

async function openFile(id, run, name) {
  $("viewer").hidden = false;
  $("v-title").textContent = `${id} · ${run} · ${fileLabel(name)}`;
  $("v-body").replaceChildren(h("p", { class: "muted" }, "Loading…"));
  try { state.viewer = { file: await get(`/api/file?id=${encodeURIComponent(id)}&run=${encodeURIComponent(run)}&name=${encodeURIComponent(name)}`), raw: false }; }
  catch (err) { $("v-body").replaceChildren(h("p", { class: "muted" }, String(err.message))); return; }
  drawViewer();
}

function drawViewer() {
  const { file, raw } = state.viewer, steps = file.steps && file.steps.length ? file.steps : null;
  const canEdit = Boolean(file.editable) && state.session.actions;
  $("v-edit").hidden = !canEdit || state.viewer.editing;
  $("v-save").hidden = !state.viewer.editing;
  if (state.viewer.editing) {
    $("v-raw").hidden = true;
    $("v-body").replaceChildren(
      h("p", { id: "v-msg", class: "viewer-msg muted small" }, "Keep the fixed format of this document; the harness reads it. Saving makes it a draft again."),
      h("textarea", { id: "v-text", spellcheck: "false", "aria-label": "Document text" }, file.text));
    return;
  }
  $("v-raw").hidden = !steps;
  $("v-raw").textContent = raw ? "Readable" : "Raw";
  const note = file.truncated ? h("p", { class: "muted small" }, `Showing the last part of a ${fmt(file.size)} byte file.`) : null;
  if (steps && !raw) {
    const who = { says: "model", calls: "tool", result: "result", output: "output", end: "end", error: "error" };
    $("v-body").replaceChildren(note || "", ...steps.map((s) => h("div", { class: "step " + s.kind }, h("div", { class: "who" }, who[s.kind] || s.kind), h("div", { class: "body" }, s.text))));
  } else {
    $("v-body").replaceChildren(note || "", h("pre", {}, file.text));
  }
}

/* ---------- loop and wiring ---------- */
function drawAll() {
  const snap = state.snap;
  drawHeader(snap); drawStages(snap); drawTiles(snap);
  if (state.tab === "plan") drawPlan();
  if (state.tab === "backlog") drawBacklog();
  if (state.tab === "graph") drawGraph();
  if (state.tab === "activity") drawFeed();
  if (state.tab === "cost") drawCost();
}

async function refresh() {
  try {
    const [snap, ev, plan] = await Promise.all([get("/api/snapshot"), get("/api/events?after=" + state.next), get("/api/plan")]);
    state.snap = snap;
    state.plan = plan;
    if (!state.tabChosen) {                  // first load: an empty project opens on the plan, a planned one on the backlog
      state.tabChosen = true;
      if (!location.hash && !snap.total) selectTab("plan");
    }
    if (ev.next < state.next) state.events = [];          // the ledger was replaced
    state.events = state.events.concat(ev.events).slice(-600);
    state.next = ev.next;
    if (state.tab === "cost") state.cost = await get("/api/cost");
    $("error").hidden = true;
    drawRules(plan);
    drawSignoffs(plan);
    drawAll();
    if (state.open && $("viewer").hidden) await drawTask();
  } catch (err) {
    $("error").hidden = false;
    $("error").textContent = "The dashboard cannot read the project: " + err.message;
  }
}

/* The address carries the view (#graph, #activity, #cost) and the open task (#task=ID), so a view can be linked. */
function writeHash() {
  const hash = state.open ? "task=" + encodeURIComponent(state.open) : state.tab === "backlog" ? "" : state.tab;
  history.replaceState(null, "", hash ? "#" + hash : location.pathname);
}

function readHash() {
  const hash = decodeURIComponent(location.hash.slice(1));
  if (hash.startsWith("file=")) {                      // #file=<task>/<run>/<name> opens one file of an attempt
    const [id, run, name] = hash.slice(5).split("/");
    return openTask(id).then(() => openFile(id, run, name));
  }
  if (hash.startsWith("task=")) return openTask(hash.slice(5));
  if (["plan", "graph", "activity", "cost"].includes(hash)) selectTab(hash);
}

function selectTab(name) {
  state.tab = name;
  writeHash();
  for (const b of document.querySelectorAll(".tabs button")) b.setAttribute("aria-selected", String(b.dataset.tab === name));
  for (const p of document.querySelectorAll(".panel")) p.hidden = p.id !== "tab-" + name;
  if (name === "cost") get("/api/cost").then((c) => { state.cost = c; drawCost(); }).catch(() => {});
  if (state.snap) drawAll();
}

document.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => selectTab(b.dataset.tab)));
$("req-form").addEventListener("submit", submitRequirement);
$("plan-model").addEventListener("input", (e) => { e.target.dataset.touched = "1"; });
try { $("who").value = localStorage.getItem("harness-name") || ""; } catch (e) { /* no stored name */ }
$("search").addEventListener("input", (e) => { state.query = e.target.value; if (state.snap) drawBacklog(); });
$("d-close").addEventListener("click", closeTask);
$("v-close").addEventListener("click", () => { $("viewer").hidden = true; });
$("v-raw").addEventListener("click", () => { state.viewer.raw = !state.viewer.raw; drawViewer(); });
$("v-edit").addEventListener("click", editDocument);
$("v-save").addEventListener("click", saveDocument);

/* Theme: follows the system unless the person chose one; `?theme=dark|light` in the address sets it too. */
const THEMES = ["system", "light", "dark"];
function applyTheme(name) {
  if (name === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", name);
  $("theme").textContent = "Theme: " + name;
  try { localStorage.setItem("harness-theme", name); } catch (e) { /* not remembered */ }
}
(function initTheme() {
  let chosen = new URLSearchParams(location.search).get("theme");
  try { chosen = chosen || localStorage.getItem("harness-theme"); } catch (e) { /* no stored theme */ }
  applyTheme(THEMES.includes(chosen) ? chosen : "system");
  $("theme").addEventListener("click", () => applyTheme(THEMES[(THEMES.indexOf($("theme").textContent.slice(7)) + 1) % THEMES.length]));
})();
$("viewer").addEventListener("click", (e) => { if (e.target === $("viewer") && !(state.viewer && state.viewer.editing)) $("viewer").hidden = true; });
$("pause").addEventListener("click", () => {
  state.paused = !state.paused;
  $("pause").textContent = state.paused ? "Resume" : "Pause";
  $("pause").setAttribute("aria-pressed", String(state.paused));
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (!$("viewer").hidden && state.viewer && state.viewer.editing) return;      // do not lose an edit to a stray Escape
  if (!$("viewer").hidden) $("viewer").hidden = true;
  else if (state.open) closeTask();
});

$("login-form").addEventListener("submit", login);
$("logout").addEventListener("click", logout);
get("/api/session").then(applySession).catch(() => {}).then(() => (state.session.login_required && !state.session.user ? null : refresh())).then(readHash);
window.addEventListener("hashchange", readHash);
setInterval(() => { if (!state.paused && !document.hidden && $("login").hidden) refresh(); }, REFRESH_MS);
