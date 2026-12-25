// A small MCP client in plain JavaScript. Every MCP message is a POST to the same URL.
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`); // server data is never trusted as HTML

let nextId = 1;
let tools = [];
let selected = null;

/* ── MCP ─────────────────────────────────────────────────────────── */

async function send(method, params, { notification = false } = {}) {
  const message = { jsonrpc: "2.0", ...(notification ? {} : { id: nextId++ }), method, ...(params && { params }) };
  const start = performance.now();
  $("flow").classList.add("busy");
  let status = 0, body = null;
  try {
    const res = await fetch($("url").value, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${$("token").value}`,
      },
      body: JSON.stringify(message),
    });
    status = res.status;
    const text = await res.text();
    try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  } catch {
    body = "No response from the server";
  } finally {
    $("flow").classList.remove("busy");
    log(message, status, body, Math.round(performance.now() - start));
  }

  if (!status) throw new Error("Could not reach the server. Check that the backend is running and the URL is correct.");
  if (status === 401) throw new Error("The server rejected the token. Check MCP_ADMIN_TOKEN in the backend .env.");
  if (status >= 400) throw new Error(body?.message || body?.error?.message || `The server returned HTTP ${status}.`);
  if (body?.error) throw new Error(body.error.message);
  return body?.result;
}

async function connect() {
  const info = await send("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "logihub-web-client", version: "1.0.0" },
  });
  await send("notifications/initialized", undefined, { notification: true });
  ({ tools } = await send("tools/list"));
  return info.serverInfo;
}

/* ── Connect ─────────────────────────────────────────────────────── */

function setConnected(on) {
  $("pill").textContent = on ? "Connected" : "Not connected";
  $("pill").classList.toggle("on", on);
  $("toolsCard").hidden = !on;
  $("resultCard").hidden = true;
}

$("connect").addEventListener("submit", async (e) => {
  e.preventDefault();
  const button = e.target.querySelector("button");
  const msg = $("connectMsg");
  button.disabled = true;
  setConnected(false);
  msg.className = "msg";
  msg.textContent = "Connecting…";
  try {
    const server = await connect();
    setConnected(true);
    msg.textContent = `Connected to ${server.name} v${server.version}. Tools found: ${tools.length}.`;
    selectTool(tools[0]);
  } catch (err) {
    msg.className = "error";
    msg.textContent = err.message;
  } finally {
    button.disabled = false;
  }
});

/* ── Tools: cards and form are built from tools/list ─────────────── */

function selectTool(tool) {
  if (!tool) return;
  const previous = $("call").querySelector("input")?.value || "";
  selected = tool;
  $("tools").innerHTML = tools.map((t, i) =>
    `<button type="button" class="tool" data-i="${i}" aria-pressed="${t === tool}">${esc(t.title || t.name)}<code>${esc(t.name)}</code></button>`).join("");

  const { properties = {}, required = [] } = tool.inputSchema || {};
  $("call").innerHTML = `<p>${esc(tool.description)}</p>` + Object.entries(properties).map(([name, p]) =>
    `<label>${esc(name)} <input name="${esc(name)}" ${required.includes(name) ? "required" : ""}><small>${esc(p.description)}</small></label>`).join("")
    + `<button>Run tool</button>`;
  const first = $("call").querySelector("input");
  if (first) first.value = previous; // keep the order number when switching tools
}

$("tools").addEventListener("click", (e) => {
  const card = e.target.closest(".tool");
  if (!card) return;
  selectTool(tools[card.dataset.i]);
  $("resultCard").hidden = true;
});

$("call").addEventListener("submit", (e) => {
  e.preventDefault();
  runTool(Object.fromEntries(new FormData(e.target)));
});

async function runTool(args) {
  const tool = selected;
  const buttons = document.querySelectorAll("button:not(#clear)");
  buttons.forEach((b) => (b.disabled = true));
  $("resultCard").hidden = false;
  $("result").innerHTML = `<p class="msg">Running ${esc(tool.name)}… The first lookup of an order can take about 10 seconds.</p><div class="bar"></div>`;
  try {
    const result = await send("tools/call", { name: tool.name, arguments: args });
    const text = result.content?.[0]?.text ?? "";
    if (result.isError) throw new Error(text);
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    render(data);
  } catch (err) {
    $("result").innerHTML = `<p class="error">${esc(err.message)}</p>`;
  } finally {
    $("resultCard").scrollIntoView({ block: "start" });
    buttons.forEach((b) => (b.disabled = false));
  }
}

/* ── Results ─────────────────────────────────────────────────────── */

const words = (s) => String(s || "Unknown").replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());
const when = (d) => (d && !isNaN(new Date(d)) ? new Date(d).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "");
const facts = (rows) => `<dl>${rows.filter(([, v]) => v).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>`;
const isWebUrl = (u) => /^https?:\/\//i.test(u || "");

function render(data) {
  const view = data?.matches ? choices : isWebUrl(data?.pdfUrl) ? label : data?.order ? order : raw;
  $("result").innerHTML = view(data);
}

const raw = (data) => `<pre>${esc(typeof data === "string" ? data : JSON.stringify(data, null, 2))}</pre>`;

// Same order number used by several orders: let the user pick one.
const choices = ({ matches }) => `<p>${matches.length} orders match. Which one do you mean?</p><div class="choices">${matches.map((m) =>
  `<button type="button" data-order="${esc(m.orderId)}">${esc(m.orderNumber)} · ${esc(m.vendor || "Unknown vendor")}<span>${esc([words(m.status || "No shipment yet"), m.awb && `AWB ${m.awb}`, when(m.placedAt)].filter(Boolean).join(" · "))}</span></button>`).join("")}</div>`;

$("result").addEventListener("click", (e) => {
  const choice = e.target.closest("[data-order]");
  if (choice) runTool({ order: choice.dataset.order });
});

const label = (d) => `<div class="top"><strong>${esc(d.orderNumber)}</strong><span class="badge good">Label ready</span></div>
  ${facts([["Courier", d.courier], ["AWB", d.awb]])}
  <a class="link" href="${esc(d.pdfUrl)}" target="_blank" rel="noopener">Open PDF</a>
  <iframe src="${esc(d.pdfUrl)}#navpanes=0" title="Shipping label"></iframe>`;

function order({ vendor, order: o, shipment: s, timeline = [], ndr = [] }) {
  const tone = /^DELIVERED$/.test(o.status) ? "good" : /RTO|CANCEL|FAIL|NOT_PICKED|LOST/.test(o.status) ? "bad" : "";
  const steps = [...timeline].reverse(); // newest first
  return `<div class="top"><strong>${esc(o.orderNumber)}</strong><span class="badge ${tone}">${esc(words(o.status))}</span></div>
    ${facts([["Vendor", vendor], ["Courier", s?.courier], ["AWB", s?.awb], ["Last seen", s?.latestLocation], ["Delivering to", o.deliveryLocation],
      ["Amount", `₹${Number(o.amount || 0).toLocaleString("en-IN")}${o.paymentMode ? ` (${o.paymentMode})` : ""}`], ["Ordered", when(o.placedAt)], ["Failed attempts", ndr.length]])}
    ${o.items?.length ? `<h3>Items</h3><ul class="items">${o.items.map((i) => `<li>${esc(i.name)} × ${esc(i.qty)}</li>`).join("")}</ul>` : ""}
    ${steps.length ? `<h3>Tracking history</h3><ol class="track">${steps.map((t) =>
      `<li><b>${esc(t.note || words(t.status))}</b><span>${esc([t.location, when(t.at)].filter(Boolean).join(" · "))}</span></li>`).join("")}</ol>` : ""}`;
}

/* ── Message console (the token is never shown) ──────────────────── */

function log(message, status, body, ms) {
  $("log").querySelector(".empty")?.remove();
  const failed = !status || status >= 400 || body?.error || body?.result?.isError;
  const row = document.createElement("details");
  row.innerHTML = `<summary><span class="dot ${failed ? "bad" : ""}"></span><b>${esc(message.method)}</b><i>${status || "no reply"} · ${ms} ms</i></summary>
    <div class="body"><div><h4>Request</h4><pre>${esc(JSON.stringify(message, null, 2))}</pre></div>
    <div><h4>Response</h4><pre>${esc(body ? (typeof body === "string" ? body : JSON.stringify(body, null, 2)) : "Accepted, no content")}</pre></div></div>`;
  $("log").append(row);
  $("log").scrollTop = $("log").scrollHeight;
}

$("clear").addEventListener("click", () => { $("log").innerHTML = `<p class="empty">Cleared. New messages will appear here.</p>`; });
