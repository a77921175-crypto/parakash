/* Maya Baby AI - runtime shim (created by Mr OM PRAKASH)
   Connects the web page to YOUR backend: login, streaming AI chat, MongoDB storage, voice input, downloads. */
(() => {
  "use strict";
  const J = async (u, o) => {
    const r = await fetch(u, Object.assign({ credentials: "same-origin", headers: { "content-type": "application/json" } }, o));
    let d = null; try { d = await r.json(); } catch (e) {}
    return { ok: r.ok, status: r.status, d };
  };

  // ---- who is logged in? (sync, so the app starts with the right user's data) ----
  let ME = null;
  try {
    const x = new XMLHttpRequest(); x.open("GET", "/api/auth/me", false); x.send();
    if (x.status === 200) ME = JSON.parse(x.responseText);
  } catch (e) {}
  if (ME) {
    try {
      if (localStorage.getItem("mb_uid") !== ME.id) { localStorage.removeItem("mb"); localStorage.setItem("mb_uid", ME.id); }
      const s = JSON.parse(localStorage.getItem("mb") || "{}"); s.cloud = true; localStorage.setItem("mb", JSON.stringify(s));
    } catch (e) {}
  }

  const err = (c, t) => Object.assign(new Error(c), { code: c, text: t || "" });
  const b64 = (b) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1]); r.onerror = no; r.readAsDataURL(b); });

  // ---- AI: streaming + tool loop through /api/chat ----
  async function sample(prompt, o) {
    o = o || {};
    const content = [];
    for (const im of o.images || []) content.push({ type: "image", source: { type: "base64", media_type: im.type || "image/png", data: await b64(im) } });
    content.push({ type: "text", text: prompt });
    const messages = [{ role: "user", content }];
    const tools = (o.tools || []).map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema || { type: "object", properties: {} } }));
    let acc = "";
    for (let round = 0; round < 6; round++) {
      let r;
      try {
        r = await fetch("/api/chat", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, signal: o.signal, body: JSON.stringify({ tier: o.modelTier || "default", messages, tools: tools.length ? tools : undefined }) });
      } catch (e) { throw err(o.signal && o.signal.aborted ? "aborted" : "network", acc); }
      if (!r.ok) {
        if (r.status === 401) location.reload();
        throw err(r.status === 429 ? "rate_limited" : r.status === 401 ? "login" : "error", acc);
      }
      const blocks = []; let stop = "", buf = "";
      const rd = r.body.getReader(), dec = new TextDecoder();
      try {
        for (;;) {
          const { done, value } = await rd.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf("\n\n")) >= 0) {
            const ev = buf.slice(0, i); buf = buf.slice(i + 2);
            const dl = ev.split("\n").find((l) => l.startsWith("data:"));
            if (!dl) continue;
            let j; try { j = JSON.parse(dl.slice(5)); } catch (e) { continue; }
            if (j.type === "content_block_start") blocks[j.index] = Object.assign({}, j.content_block, { _j: "" });
            else if (j.type === "content_block_delta") {
              const b = blocks[j.index]; if (!b) continue;
              if (j.delta.type === "text_delta") { b.text = (b.text || "") + j.delta.text; acc += j.delta.text; if (o.onText) o.onText({ text: acc }); }
              else if (j.delta.type === "input_json_delta") b._j += j.delta.partial_json;
            } else if (j.type === "message_delta" && j.delta && j.delta.stop_reason) stop = j.delta.stop_reason;
            else if (j.type === "error") throw err(j.error && j.error.type === "overloaded_error" ? "rate_limited" : "error", acc);
          }
        }
      } catch (e) { if (e && e.code) throw e; throw err(o.signal && o.signal.aborted ? "aborted" : "network", acc); }
      if (stop !== "tool_use") return { text: acc };
      const asst = blocks.filter(Boolean).map((b) => b.type === "tool_use" ? { type: "tool_use", id: b.id, name: b.name, input: b._j ? JSON.parse(b._j) : {} } : { type: "text", text: b.text || "" }).filter((b) => b.type !== "text" || b.text);
      const results = [];
      for (const b of asst) if (b.type === "tool_use") {
        const t = (o.tools || []).find((x) => x.name === b.name); let out;
        try { out = t ? await t.execute(b.input) : { error: "unknown tool" }; } catch (e) { out = { error: String((e && e.message) || e) }; }
        results.push({ type: "tool_result", tool_use_id: b.id, content: JSON.stringify(out) });
      }
      messages.push({ role: "assistant", content: asst }, { role: "user", content: results });
    }
    return { text: acc };
  }

  // ---- Voice input (browser speech recognition) ----
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let dict = null;
  if (SR) {
    const h = { p: [], f: [], s: [] };
    const rec = new SR(); rec.continuous = true; rec.interimResults = true;
    rec.lang = localStorage.getItem("mb_lang") || "hi-IN"; // set localStorage mb_lang="en-IN" for English
    rec.onstart = () => h.s.forEach((f) => f({ state: "listening" }));
    rec.onend = () => h.s.forEach((f) => f({ state: "idle" }));
    rec.onerror = () => {};
    rec.onresult = (e) => {
      let it = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) h.f.forEach((f) => f({ text: r[0].transcript.trim() })); else it += r[0].transcript;
      }
      if (it) h.p.forEach((f) => f({ text: it.trim() }));
    };
    dict = { onPartial: (f) => h.p.push(f), onFinal: (f) => h.f.push(f), onState: (f) => h.s.push(f),
      start: async () => { try { rec.start(); } catch (e) {} }, stop: () => { try { rec.stop(); } catch (e) {} } };
  }

  // ---- Downloads ----
  const downloads = { save: async ({ filename, data }) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([data], { type: /\.svg$/i.test(filename) ? "image/svg+xml" : "text/plain" }));
    a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  } };

  // ---- MongoDB-backed storage (chats + settings) ----
  const docRef = (p) => ({
    async get() { const r = await J("/api/kv/doc?path=" + encodeURIComponent(p)); if (!r.ok) throw new Error("db"); return { exists: r.d.exists, data: () => r.d.data }; },
    async set(data) { const r = await J("/api/kv/doc", { method: "PUT", body: JSON.stringify({ path: p, data }) }); if (!r.ok) throw new Error("db"); },
    async delete() { await J("/api/kv/doc?path=" + encodeURIComponent(p), { method: "DELETE" }); },
  });
  const DB = {
    collection: (p) => ({
      async get() { const r = await J("/api/kv/list?path=" + encodeURIComponent(p)); if (!r.ok) throw new Error("db"); return { docs: r.d.docs.map((d) => ({ id: d.id, data: () => d.data })) }; },
      doc: (id) => docRef(p + "/" + id),
    }),
    doc: docRef,
  };

  const impl = {
    sample: () => sample,
    dictation: () => dict,
    downloads: () => downloads,
    user: () => (ME ? { id: async () => ME.id, name: async () => ME.name } : null),
    db: () => (ME ? DB : null),
  };
  window.claude = { use: async (n) => { if (!(n in impl)) throw new Error("unsupported: " + n); return impl[n](); } };

  // ---- Login / Signup screen + Logout / Admin buttons ----
  const mkBtn = (t, f) => { const b = document.createElement("button"); b.className = "btn"; b.textContent = t; b.onclick = f; return b; };
  function showLogin() {
    const st = document.createElement("style");
    st.textContent = "#lg{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:radial-gradient(600px 400px at 20% 10%,#7c5cff66,transparent),radial-gradient(500px 400px at 80% 90%,#ff4fd866,transparent),#0b0b1a;color:#eef0ff;font-family:Inter,system-ui,sans-serif;padding:16px}#lg form{width:min(380px,100%);background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.15);backdrop-filter:blur(18px);border-radius:22px;padding:26px;display:flex;flex-direction:column;gap:12px}#lg h1{margin:0;font-size:32px;background:linear-gradient(90deg,#7c5cff,#ff4fd8,#22d3ee);-webkit-background-clip:text;background-clip:text;color:transparent}#lg input{padding:12px;border-radius:12px;border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.08);color:#fff;font-size:15px}#lg button{padding:12px;border:0;border-radius:12px;background:linear-gradient(90deg,#7c5cff,#ff4fd8);color:#fff;font-weight:700;font-size:15px;cursor:pointer}#lg a{color:#22d3ee;cursor:pointer;font-size:13px;text-align:center}#lg small{color:#9aa0c8;text-align:center}#er{color:#ff8a8a;font-size:13px;min-height:16px}";
    document.head.append(st);
    const w = document.createElement("div"); w.id = "lg";
    w.innerHTML = '<form id="lf"><h1>💎 Maya Baby AI</h1><small id="sub">Login karke apni AI chat shuru kijiye</small><input id="nm" placeholder="Aapka naam" autocomplete="name" style="display:none"><input id="em" type="email" placeholder="Email" autocomplete="email" required><input id="pw" type="password" placeholder="Password (min 8 akshar)" autocomplete="current-password" required><div id="er"></div><button id="go" type="submit">Login</button><a id="tg">Naya account banayein</a><small>Created by Mr OM PRAKASH · Intelligence • Kindness • Humanity • Respect</small></form>';
    document.body.append(w);
    let up = false; const $ = (i) => document.getElementById(i);
    $("tg").onclick = () => { up = !up; $("nm").style.display = up ? "" : "none"; $("go").textContent = up ? "Sign up" : "Login"; $("tg").textContent = up ? "Pehle se account hai? Login" : "Naya account banayein"; $("er").textContent = ""; };
    $("lf").onsubmit = async (e) => {
      e.preventDefault(); $("er").textContent = ""; $("go").disabled = true;
      const r = await J(up ? "/api/auth/signup" : "/api/auth/login", { method: "POST", body: JSON.stringify({ name: $("nm").value, email: $("em").value, password: $("pw").value }) });
      if (r.ok) location.reload(); else { $("er").textContent = (r.d && r.d.error) || "Kuch gadbad hui, dobara try kijiye."; $("go").disabled = false; }
    };
  }
  document.addEventListener("DOMContentLoaded", () => {
    if (!ME) { showLogin(); return; }
    let n = 0;
    const iv = setInterval(() => {
      const m = document.getElementById("more");
      if (m || ++n > 40) {
        clearInterval(iv); if (!m) return;
        m.append(mkBtn("🚪 Logout (" + ME.name + ")", async () => { await J("/api/auth/logout", { method: "POST" }); localStorage.removeItem("mb"); location.reload(); }));
        if (ME.role === "admin") m.append(mkBtn("🛠️ Admin Dashboard", () => { location.href = "/admin.html"; }));
      }
    }, 250);
  });
})();
