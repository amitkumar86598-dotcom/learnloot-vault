const crypto = require("crypto");

function cfg() {
  return {
    appId: process.env.CASHFREE_APP_ID || "",
    secret: process.env.CASHFREE_SECRET_KEY || "",
    base: (process.env.CASHFREE_API_BASE || "https://sandbox.cashfree.com/pg").replace(/\/$/, ""),
  };
}
function isConfigured() {
  const c = cfg();
  return Boolean(c.appId && c.secret && !c.appId.includes("your_") && !c.secret.includes("your_"));
}

async function createOrder({ orderId, amountInr, currency = "INR", customerName, customerEmail, customerPhone, returnUrl, notifyUrl }) {
  const c = cfg();
  const payload = {
    order_id: orderId,
    order_amount: Number((amountInr / 100).toFixed(2)),
    order_currency: currency,
    customer_details: {
      customer_name: customerName || "Customer",
      customer_email: customerEmail,
      customer_phone: customerPhone || "9999999999",
    },
    order_meta: { return_url: returnUrl, notify_url: notifyUrl },
  };
  const res = await fetch(`${c.base}/orders`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-version": "2023-08-01",
      "x-client-id": c.appId,
      "x-client-secret": c.secret,
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data.message || data.detail || `Cashfree error ${res.status}`;
    throw new Error(msg);
  }
  return data;
}

async function getOrderStatus(cashfreeOrderId) {
  const c = cfg();
  const res = await fetch(`${c.base}/orders/${encodeURIComponent(cashfreeOrderId)}`, {
    headers: {
      "x-api-version": "2023-08-01",
      "x-client-id": c.appId,
      "x-client-secret": c.secret,
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || `Cashfree status error ${res.status}`);
  return data;
}

function verifyWebhookSignature(rawBody, signatureHeader, timestampHeader) {
  const c = cfg();
  if (!signatureHeader || !timestampHeader) return false;
  const signed = timestampHeader + rawBody;
  const expected = crypto.createHmac("sha256", c.secret).update(signed).digest("base64");
  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(String(signatureHeader)));
  } catch {
    return false;
  }
}

module.exports = { cfg, isConfigured, createOrder, getOrderStatus, verifyWebhookSignature };
