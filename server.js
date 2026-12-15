// Maya Baby AI - backend (Express + MongoDB + secure Anthropic proxy)
// Created by Mr OM PRAKASH
require("dotenv").config();
const path = require("path");
const { Readable } = require("stream");
const express = require("express");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const cookieParser = require("cookie-parser");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");

for (const k of ["MONGODB_URI", "JWT_SECRET", "ANTHROPIC_API_KEY"]) {
  if (!process.env[k]) { console.error("Missing environment variable: " + k + " (see .env.example)"); process.exit(1); }
}
const { PORT = 3000, MONGODB_URI, JWT_SECRET, ANTHROPIC_API_KEY, ADMIN_EMAIL = "", COOKIE_SECURE } = process.env;
const DAILY_LIMIT = parseInt(process.env.DAILY_LIMIT || "100", 10);
const MODELS = {
  quick: process.env.MODEL_QUICK || "claude-haiku-5-5",
  default: process.env.MODEL_DEFAULT || "claude-sonnet-5-5",
  complex: process.env.MODEL_COMPLEX || "claude-opus-5-5",
};

// ---------- Database models ----------
const userSchema = new mongoose.Schema({
  name: String,
  email: { type: String, unique: true, lowercase: true, index: true },
  pass: String,
  role: { type: String, default: "user" },
  disabled: { type: Boolean, default: false },
  day: String,
  count: { type: Number, default: 0 },
  total: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now },
});
const User = mongoose.model("User", userSchema);

const kvSchema = new mongoose.Schema({
  uid: { type: String, index: true },
  path: String,
  data: mongoose.Schema.Types.Mixed,
  updatedAt: { type: Date, default: Date.now },
});
kvSchema.index({ uid: 1, path: 1 }, { unique: true });
const KV = mongoose.model("KV", kvSchema);

// ---------- App + middleware ----------
const app = express();
app.set("trust proxy", 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cookieParser());
app.use(express.json({ limit: "12mb" }));

const sign = (u) => jwt.sign({ id: u.id }, JWT_SECRET, { expiresIn: "30d" });
const setCookie = (res, token) =>
  res.cookie("mb_token", token, { httpOnly: true, sameSite: "lax", secure: COOKIE_SECURE === "true", maxAge: 30 * 864e5 });

async function auth(req, res, next) {
  try {
    const t = req.cookies.mb_token;
    if (!t) return res.status(401).json({ error: "login" });
    const { id } = jwt.verify(t, JWT_SECRET);
    const u = await User.findById(id);
    if (!u || u.disabled) return res.status(401).json({ error: "login" });
    req.user = u;
    next();
  } catch (e) {
    res.status(401).json({ error: "login" });
  }
}
const adminOnly = (req, res, next) => (req.user.role === "admin" ? next() : res.status(403).json({ error: "admin" }));
const authLimit = rateLimit({ windowMs: 15 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false });
const chatLimit = rateLimit({
  windowMs: 60 * 1000, max: 40, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => String(req.user ? req.user.id : req.ip),
  message: { error: "rate_limited" },
});
const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, usage: { today: u.count, limit: DAILY_LIMIT } });

// ---------- Auth ----------
app.post("/api/auth/signup", authLimit, async (req, res) => {
  try {
    const name = String((req.body || {}).name || "").trim().slice(0, 60);
    const email = String((req.body || {}).email || "").trim().toLowerCase();
    const pass = String((req.body || {}).password || "");
    if (!name || !/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: "Naam aur sahi email daaliye." });
    if (pass.length < 8) return res.status(400).json({ error: "Password kam se kam 8 akshar ka rakhiye." });
    if (await User.findOne({ email })) return res.status(409).json({ error: "Ye email pehle se registered hai. Login kijiye." });
    const first = (await User.countDocuments()) === 0;
    const role = first || (ADMIN_EMAIL && email === ADMIN_EMAIL.toLowerCase()) ? "admin" : "user";
    const u = await User.create({ name, email, pass: await bcrypt.hash(pass, 11), role });
    setCookie(res, sign(u));
    res.json(publicUser(u));
  } catch (e) { console.error(e); res.status(500).json({ error: "Server error" }); }
});
app.post("/api/auth/login", authLimit, async (req, res) => {
  try {
    const email = String((req.body || {}).email || "").trim().toLowerCase();
    const pass = String((req.body || {}).password || "");
    const u = await User.findOne({ email });
    if (!u || u.disabled || !(await bcrypt.compare(pass, u.pass))) return res.status(401).json({ error: "Email ya password galat hai." });
    setCookie(res, sign(u));
    res.json(publicUser(u));
  } catch (e) { console.error(e); res.status(500).json({ error: "Server error" }); }
});
app.post("/api/auth/logout", (req, res) => { res.clearCookie("mb_token"); res.json({ ok: true }); });
app.get("/api/auth/me", auth, (req, res) => res.json(publicUser(req.user)));

// ---------- AI chat (secure proxy, streaming) ----------
app.post("/api/chat", auth, chatLimit, async (req, res) => {
  const u = req.user;
  const { tier = "default", messages, tools, max_tokens } = req.body || {};
  if (!Array.isArray(messages) || !messages.length) return res.status(400).json({ error: "bad_request" });
  const day = new Date().toISOString().slice(0, 10);
  if (u.day !== day) { u.day = day; u.count = 0; }
  if (u.role !== "admin" && u.count >= DAILY_LIMIT) return res.status(429).json({ error: "rate_limited", message: "Aaj ki limit poori ho gayi." });
  u.count++; u.total++;
  await u.save();

  const body = {
    model: MODELS[tier] || MODELS.default,
    max_tokens: Math.min(parseInt(max_tokens, 10) || 2048, tier === "complex" ? 6000 : 4096),
    messages,
    stream: true,
  };
  if (Array.isArray(tools) && tools.length) body.tools = tools.slice(0, 10);

  const ac = new AbortController();
  res.on("close", () => ac.abort());
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: ac.signal,
      headers: { "content-type": "application/json", "x-api-key": ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify(body),
    });
    if (!r.ok) {
      console.error("Anthropic error", r.status, (await r.text()).slice(0, 300));
      const busy = r.status === 429 || r.status === 529;
      return res.status(busy ? 429 : 502).json({ error: busy ? "rate_limited" : "upstream" });
    }
    res.status(200).set({ "content-type": "text/event-stream", "cache-control": "no-cache", "x-accel-buffering": "no" });
    Readable.fromWeb(r.body).pipe(res);
  } catch (e) {
    if (!res.headersSent) res.status(502).json({ error: "upstream" }); else res.end();
  }
});

// ---------- Permanent storage (chats + settings per user, in MongoDB) ----------
const own = (req, p) => typeof p === "string" && p.length < 300 && (p === "data/users/" + req.user.id || p.startsWith("data/users/" + req.user.id + "/"));
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
app.get("/api/kv/doc", auth, async (req, res) => {
  const p = req.query.path;
  if (!own(req, p)) return res.status(403).json({ error: "forbidden" });
  const d = await KV.findOne({ uid: req.user.id, path: p });
  res.json({ exists: !!d, data: d ? d.data : null });
});
app.get("/api/kv/list", auth, async (req, res) => {
  const p = String(req.query.path || "");
  if (!own(req, p)) return res.status(403).json({ error: "forbidden" });
  const ds = await KV.find({ uid: req.user.id, path: new RegExp("^" + esc(p) + "/[^/]+$") }).limit(500);
  res.json({ docs: ds.map((d) => ({ id: d.path.split("/").pop(), data: d.data })) });
});
app.put("/api/kv/doc", auth, async (req, res) => {
  const { path: p, data } = req.body || {};
  if (!own(req, p) || !data || typeof data !== "object") return res.status(400).json({ error: "bad_request" });
  if (JSON.stringify(data).length > 300000) return res.status(413).json({ error: "too_large" });
  await KV.updateOne({ uid: req.user.id, path: p }, { $set: { data, updatedAt: new Date() } }, { upsert: true });
  res.json({ ok: true });
});
app.delete("/api/kv/doc", auth, async (req, res) => {
  const p = req.query.path;
  if (!own(req, p)) return res.status(403).json({ error: "forbidden" });
  await KV.deleteOne({ uid: req.user.id, path: p });
  res.json({ ok: true });
});

// ---------- Admin ----------
app.get("/api/admin/stats", auth, adminOnly, async (req, res) => {
  const [users, chats, agg] = await Promise.all([
    User.countDocuments(),
    KV.countDocuments({ path: /\/lists\/chats\// }),
    User.aggregate([{ $group: { _id: null, t: { $sum: "$total" } } }]),
  ]);
  res.json({ users, chats, requests: agg[0] ? agg[0].t : 0, dailyLimit: DAILY_LIMIT });
});
app.get("/api/admin/users", auth, adminOnly, async (req, res) => {
  const us = await User.find().sort({ createdAt: -1 }).limit(200).select("name email role disabled total count day createdAt");
  res.json({ users: us });
});
app.post("/api/admin/users/:id/toggle", auth, adminOnly, async (req, res) => {
  if (req.params.id === req.user.id) return res.status(400).json({ error: "Khud ko disable nahi kar sakte." });
  const u = await User.findById(req.params.id);
  if (!u) return res.status(404).json({ error: "not_found" });
  u.disabled = !u.disabled;
  await u.save();
  res.json({ ok: true, disabled: u.disabled });
});

// ---------- Static website ----------
app.get("/health", (req, res) => res.json({ ok: true }));
app.use(express.static(path.join(__dirname, "public")));
app.use((err, req, res, next) => { console.error(err); res.status(500).json({ error: "Server error" }); });

mongoose.connect(MONGODB_URI).then(() => {
  app.listen(PORT, () => console.log("Maya Baby AI running on http://localhost:" + PORT));
}).catch((e) => { console.error("MongoDB connection failed:", e.message); process.exit(1); });
