require("dotenv").config();
const path = require("path");
const crypto = require("crypto");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const rateLimit = require("express-rate-limit");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { z } = require("zod");

const { api: db, initDb } = require("./db");
const cashfree = require("./cashfree");
const { sendDownloadEmail } = require("./email");

const APP_URL = (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
const JWT_SECRET = process.env.JWT_SECRET || "";
if (!JWT_SECRET || JWT_SECRET.length < 16) {
  console.error("FATAL: JWT_SECRET missing/short. Set a long random secret in .env");
  process.exit(1);
}

const app = express();
app.set("trust proxy", 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors());
app.use(morgan("dev"));
app.use("/api/webhooks", express.raw({ type: "application/json" }));
app.use(express.json({ limit: "1mb" }));

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });
const orderLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });

function signToken(payload) {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || "7d" });
}
function authRequired(req, res, next) {
  const h = req.headers.authorization || "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : "";
  if (!token) return res.status(401).json({ error: "Login required" });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ error: "Invalid or expired token" });
  }
}
function adminRequired(req, res, next) {
  authRequired(req, res, () => {
    const adminEmail = (process.env.ADMIN_EMAIL || "").toLowerCase();
    const isAdminUser = db.prepare("SELECT id FROM admins WHERE email = ?").get(req.user.email);
    if (!adminEmail || req.user.email !== adminEmail || !isAdminUser) {
      return res.status(403).json({ error: "Admin access only" });
    }
    next();
  });
}
function makeRef() {
  return "LLV" + Date.now().toString(36).toUpperCase() + crypto.randomBytes(3).toString("hex").toUpperCase();
}
function makeToken() {
  return crypto.randomBytes(32).toString("hex");
}
function publicProduct(p) {
  return {
    id: p.id,
    name: p.name,
    slug: p.slug,
    description: p.description,
    priceInr: p.price_inr,
    mrpInr: p.mrp_inr,
    currency: p.currency,
    emoji: p.emoji,
    grad: p.grad,
    tag: p.tag,
    hours: p.hours,
    lessons: p.lessons,
  };
}
function completePaidOrder(order) {
  const already = db.prepare("SELECT id, status FROM orders WHERE id = ?").get(order.id);
  if (!already || already.status === "paid") return null;
  const items = db.prepare("SELECT * FROM order_items WHERE order_id = ?").all(order.id);
  const created = [];
  const tx = db.transaction(() => {
    db.prepare("UPDATE orders SET status = 'paid', paid_at = CURRENT_TIMESTAMP WHERE id = ?").run(order.id);
    for (const it of items) {
      const token = makeToken();
      db.prepare("INSERT INTO downloads (order_item_id, token) VALUES (?, ?)").run(it.id, token);
      const prod = db.prepare("SELECT emoji, name FROM products WHERE id = ?").get(it.product_id);
      created.push({ token, name: prod ? prod.name : "Product", emoji: prod ? prod.emoji : "" });
    }
  });
  tx();
  return created;
}

// ---------- Public ----------
app.get("/api/health", (req, res) => res.json({ ok: true, time: new Date().toISOString() }));

app.get("/api/products", (req, res) => {
  const rows = db.prepare("SELECT * FROM products WHERE active = 1 ORDER BY sort_order ASC, id ASC").all();
  res.json(rows.map(publicProduct));
});

app.get("/api/me/orders", authRequired, (req, res) => {
  const orders = db.prepare("SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 50").all(req.user.id);
  res.json(orders.map((o) => ({
    ref: o.ref,
    totalInr: o.total_inr,
    currency: o.currency,
    status: o.status,
    createdAt: o.created_at,
    paidAt: o.paid_at,
  })));
});

// ---------- Auth ----------
const registerSchema = z.object({
  name: z.string().min(2).max(80),
  email: z.string().email().max(160),
  password: z.string().min(8).max(128),
});
const loginSchema = z.object({
  email: z.string().email().max(160),
  password: z.string().min(1).max(128),
});

app.post("/api/auth/register", authLimiter, async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Valid name, email and password (8+ chars) required" });
  const { name, email, password } = parsed.data;
  const normEmail = email.toLowerCase();
  const exists = db.prepare("SELECT id FROM users WHERE email = ?").get(normEmail);
  if (exists) return res.status(409).json({ error: "Account already exists. Please sign in." });
  const hash = await bcrypt.hash(password, 12);
  const info = db.prepare("INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)").run(name.trim(), normEmail, hash);
  const user = db.prepare("SELECT id, name, email FROM users WHERE id = ?").get(info.lastInsertRowid);
  res.status(201).json({ token: signToken({ id: user.id, email: user.email, name: user.name }), user });
});

app.post("/api/auth/login", authLimiter, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Valid email and password required" });
  const { email, password } = parsed.data;
  const normEmail = email.toLowerCase();
  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(normEmail);
  if (!user) return res.status(401).json({ error: "Incorrect email or password" });
  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) return res.status(401).json({ error: "Incorrect email or password" });
  res.json({ token: signToken({ id: user.id, email: user.email, name: user.name }), user: { id: user.id, name: user.name, email: user.email } });
});

app.get("/api/me", authRequired, (req, res) => {
  const user = db.prepare("SELECT id, name, email, created_at FROM users WHERE id = ?").get(req.user.id);
  if (!user) return res.status(404).json({ error: "User not found" });
  res.json({ user });
});

// ---------- Orders + Cashfree ----------
const orderSchema = z.object({
  name: z.string().min(2).max(80),
  email: z.string().email().max(160),
  phone: z.string().min(10).max(20).optional(),
  productIds: z.array(z.number().int().positive()).min(1).max(20),
  currency: z.enum(["INR", "USD"]).default("INR"),
});

app.post("/api/orders", orderLimiter, async (req, res) => {
  const parsed = orderSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Name, email and at least 1 product are required" });
  const { name, email, phone, productIds, currency } = parsed.data;
  const normEmail = email.toLowerCase();

  const products = productIds.map((id) => db.prepare("SELECT * FROM products WHERE id = ? AND active = 1").get(id));
  if (products.some((p) => !p)) return res.status(400).json({ error: "One of the selected products is unavailable" });

  const totalInr = products.reduce((s, p) => s + p.price_inr, 0);
  if (totalInr <= 0) return res.status(400).json({ error: "Invalid total" });

  if (!cashfree.isConfigured()) {
    return res.status(503).json({ error: "Payment gateway is not configured yet. Please contact support." });
  }

  const ref = makeRef();
  let userId = null;
  const h = req.headers.authorization || "";
  if (h.startsWith("Bearer ")) {
    try {
      const u = jwt.verify(h.slice(7), JWT_SECRET);
      const row = db.prepare("SELECT id FROM users WHERE id = ?").get(u.id);
      if (row) userId = row.id;
    } catch {}
  }

  let cashfreeOrder;
  try {
    cashfreeOrder = await cashfree.createOrder({
      orderId: ref,
      amountInr: totalInr,
      currency,
      customerName: name,
      customerEmail: normEmail,
      customerPhone: phone || "9999999999",
      returnUrl: `${APP_URL}/checkout-return.html?order_id=${ref}`,
      notifyUrl: `${APP_URL}/api/webhooks/cashfree`,
    });
  } catch (e) {
    console.error("[cashfree create]", e.message);
    return res.status(502).json({ error: "Payment could not be started. Please try again." });
  }

  const insOrder = db.prepare(`
    INSERT INTO orders (ref, user_id, email, name, total_inr, currency, status, cashfree_order_id)
    VALUES (?, ?, ?, ?, ?, ?, 'created', ?)
  `);
  let orderId;
  const tx = db.transaction(() => {
    const info = insOrder.run(ref, userId, normEmail, name.trim(), totalInr, currency, cashfreeOrder.order_id || ref);
    orderId = info.lastInsertRowid;
    const insItem = db.prepare("INSERT INTO order_items (order_id, product_id, price_inr, download_url) VALUES (?, ?, ?, ?)");
    products.forEach((p) => insItem.run(orderId, p.id, p.price_inr, p.download_url));
  });
  tx();

  res.status(201).json({
    ref,
    cashfreeOrderId: cashfreeOrder.order_id || ref,
    paymentSessionId: cashfreeOrder.payment_session_id || "",
    totalInr,
    currency,
  });
});

app.get("/api/orders/:ref/status", async (req, res) => {
  const order = db.prepare("SELECT * FROM orders WHERE ref = ?").get(req.params.ref);
  if (!order) return res.status(404).json({ error: "Order not found" });
  if (order.status === "paid") {
    const items = db.prepare(`
      SELECT d.token AS token, p.name AS name, p.emoji AS emoji
      FROM order_items oi
      JOIN products p ON p.id = oi.product_id
      LEFT JOIN downloads d ON d.order_item_id = oi.id
      WHERE oi.order_id = ?
    `).all(order.id);
    return res.json({ status: "paid", ref: order.ref, downloads: items });
  }
  if (order.cashfree_order_id && cashfree.isConfigured()) {
    try {
      const live = await cashfree.getOrderStatus(order.cashfree_order_id);
      const st = (live.order_status || "").toUpperCase();
      if (st === "PAID") {
        const created = completePaidOrder(order);
        if (created) {
          sendDownloadEmail({ to: order.email, name: order.name, orderRef: order.ref, items: created, appUrl: APP_URL })
            .catch((e) => console.error("[email]", e.message));
        }
        return res.json({ status: "paid", ref: order.ref });
      }
      if (st === "ACTIVE") return res.json({ status: "pending", ref: order.ref });
      if (st) return res.json({ status: "failed", ref: order.ref });
    } catch (e) {
      console.error("[cashfree status]", e.message);
    }
  }
  res.json({ status: order.status, ref: order.ref });
});

app.post("/api/webhooks/cashfree", async (req, res) => {
  const raw = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
  const sig = req.headers["x-webhook-signature"];
  const ts = req.headers["x-webhook-timestamp"];
  if (!cashfree.verifyWebhookSignature(raw, sig, ts)) {
    return res.status(401).json({ error: "Invalid signature" });
  }
  let payload;
  try { payload = JSON.parse(raw || "{}"); } catch { return res.status(400).json({ error: "Bad JSON" }); }
  const orderId = payload?.data?.order?.order_id || payload?.order_id;
  const orderStatus = (payload?.data?.payment?.payment_status || payload?.data?.order?.order_status || "").toUpperCase();
  if (!orderId) return res.json({ ok: true });
  const order = db.prepare("SELECT * FROM orders WHERE ref = ? OR cashfree_order_id = ?").get(orderId, orderId);
  if (!order) return res.json({ ok: true });
  if (orderStatus === "SUCCESS" || orderStatus === "PAID") {
    const paymentId = payload?.data?.payment?.cf_payment_id || payload?.data?.payment?.payment_id || null;
    if (paymentId) db.prepare("UPDATE orders SET cashfree_payment_id = ? WHERE id = ?").run(String(paymentId), order.id);
    const created = completePaidOrder(order);
    if (created) {
      sendDownloadEmail({ to: order.email, name: order.name, orderRef: order.ref, items: created, appUrl: APP_URL })
        .catch((e) => console.error("[email]", e.message));
    }
  }
  res.json({ ok: true });
});

// ---------- Downloads ----------
app.get("/api/downloads/:token", (req, res) => {
  const row = db.prepare(`
    SELECT d.*, oi.download_url AS url, p.name AS pname
    FROM downloads d
    JOIN order_items oi ON oi.id = d.order_item_id
    JOIN products p ON p.id = oi.product_id
    WHERE d.token = ?
  `).get(req.params.token);
  if (!row) return res.status(404).json({ error: "Invalid link" });
  if (row.expires_at && new Date(row.expires_at) < new Date()) return res.status(410).json({ error: "This link has expired" });
  db.prepare("UPDATE downloads SET used_at = COALESCE(used_at, CURRENT_TIMESTAMP) WHERE id = ?").run(row.id);
  if (row.url && /^https?:\/\//i.test(row.url)) return res.redirect(row.url);
  res.json({ product: row.pname, url: row.url });
});

// ---------- Admin ----------
app.post("/api/admin/bootstrap", authLimiter, async (req, res) => {
  const adminEmail = (process.env.ADMIN_EMAIL || "").toLowerCase();
  if (!adminEmail) return res.status(503).json({ error: "Set ADMIN_EMAIL in .env first" });
  const schema = z.object({ email: z.string().email(), password: z.string().min(10).max(128) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Valid email + password (10+ chars) required" });
  const { email, password } = parsed.data;
  if (email.toLowerCase() !== adminEmail) return res.status(403).json({ error: "Email does not match ADMIN_EMAIL" });
  const exists = db.prepare("SELECT id FROM admins WHERE email = ?").get(adminEmail);
  if (exists) return res.status(409).json({ error: "Admin already exists" });
  const hash = await bcrypt.hash(password, 12);
  db.prepare("INSERT INTO admins (email, password_hash) VALUES (?, ?)").run(adminEmail, hash);
  res.status(201).json({ ok: true, message: "Admin created. You can sign in now." });
});

app.post("/api/admin/login", authLimiter, async (req, res) => {
  const schema = z.object({ email: z.string().email(), password: z.string().min(1) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Valid email/password required" });
  const { email, password } = parsed.data;
  const normEmail = email.toLowerCase();
  const admin = db.prepare("SELECT * FROM admins WHERE email = ?").get(normEmail);
  if (!admin) return res.status(401).json({ error: "Incorrect admin credentials" });
  const ok = await bcrypt.compare(password, admin.password_hash);
  if (!ok) return res.status(401).json({ error: "Incorrect admin credentials" });
  res.json({ token: signToken({ id: "admin-" + admin.id, email: admin.email, role: "admin" }) });
});

app.get("/api/admin/stats", adminRequired, (req, res) => {
  const users = db.prepare("SELECT COUNT(*) AS c FROM users").get().c;
  const orders = db.prepare("SELECT COUNT(*) AS c FROM orders WHERE status = 'paid'").get().c;
  const revenue = db.prepare("SELECT COALESCE(SUM(total_inr),0) AS s FROM orders WHERE status = 'paid'").get().s;
  res.json({ users, paidOrders: orders, revenueInr: revenue });
});

app.get("/api/admin/orders", adminRequired, (req, res) => {
  const rows = db.prepare("SELECT ref, email, name, total_inr, currency, status, created_at, paid_at FROM orders ORDER BY id DESC LIMIT 200").all();
  res.json(rows);
});

app.get("/api/admin/products", adminRequired, (req, res) => {
  const rows = db.prepare("SELECT * FROM products ORDER BY sort_order ASC, id ASC").all();
  res.json(rows);
});

const productSchema = z.object({
  name: z.string().min(3).max(200),
  slug: z.string().min(3).max(120).regex(/^[a-z0-9-]+$/),
  description: z.string().max(2000).default(""),
  priceInr: z.number().int().min(1),
  mrpInr: z.number().int().min(1),
  currency: z.enum(["INR", "USD"]).default("INR"),
  emoji: z.string().max(8).default("📚"),
  grad: z.string().max(200).default("linear-gradient(135deg,#4cc9f0,#4361ee)"),
  tag: z.string().max(40).default(""),
  hours: z.string().max(40).default(""),
  lessons: z.string().max(40).default(""),
  downloadUrl: z.string().url().max(1000),
  active: z.number().int().min(0).max(1).default(1),
  sortOrder: z.number().int().default(99),
});

app.post("/api/admin/products", adminRequired, (req, res) => {
  const parsed = productSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid product fields", detail: parsed.error.flatten() });
  const d = parsed.data;
  try {
    const info = db.prepare(`
      INSERT INTO products (name, slug, description, price_inr, mrp_inr, currency, emoji, grad, tag, hours, lessons, download_url, active, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      d.name, d.slug, d.description, d.priceInr, d.mrpInr,
      d.currency, d.emoji, d.grad, d.tag, d.hours, d.lessons,
      d.downloadUrl, d.active, d.sortOrder,
    );
    res.status(201).json({ id: info.lastInsertRowid });
  } catch (e) {
    res.status(409).json({ error: "Slug already exists or data is invalid" });
  }
});

app.put("/api/admin/products/:id", adminRequired, (req, res) => {
  const parsed = productSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid product fields" });
  const d = parsed.data;
  const id = Number(req.params.id);
  try {
    db.prepare(`
      UPDATE products SET name=?, slug=?, description=?, price_inr=?, mrp_inr=?,
      currency=?, emoji=?, grad=?, tag=?, hours=?, lessons=?,
      download_url=?, active=?, sort_order=? WHERE id=?
    `).run(
      d.name, d.slug, d.description, d.priceInr, d.mrpInr,
      d.currency, d.emoji, d.grad, d.tag, d.hours, d.lessons,
      d.downloadUrl, d.active, d.sortOrder, id,
    );
    res.json({ ok: true });
  } catch {
    res.status(409).json({ error: "Slug conflict" });
  }
});

// ---------- Static frontend ----------
const publicDir = path.join(__dirname, "..", "public");
app.use(express.static(publicDir));
app.get("*", (req, res, next) => {
  if (req.path.startsWith("/api/")) return next();
  res.sendFile(path.join(publicDir, "index.html"));
});

const PORT = Number(process.env.PORT || 3000);
initDb().then(() => {
  app.listen(PORT, () => {
    console.log(`LearnLoot Vault running at http://localhost:${PORT}`);
    console.log(`Cashfree configured: ${cashfree.isConfigured()}`);
  });
}).catch((e) => { console.error("DB init failed", e); process.exit(1); });

