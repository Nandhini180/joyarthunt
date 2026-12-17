require('dotenv').config();

const express = require('express');
const bcrypt = require('bcryptjs');
const nodemailer = require('nodemailer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const vm = require('vm');

const app = express();
const port = process.env.PORT || 5500;
const accountFile = path.join(__dirname, 'data', 'accounts.json');
const orderFile = path.join(__dirname, 'data', 'orders.json');
const inventoryFile = path.join(__dirname, 'data', 'inventory.json');
const webhookEventFile = path.join(__dirname, 'data', 'razorpay-webhook-events.json');
const shopFile = path.join(__dirname, 'shop.js');
const recoveryCodes = new Map();
const staffSessions = new Map();
const orderWhatsAppNotifications = new Map();
const productIds = ['mini-horse', 'royal-horse', 'sweet-moments', 'grand-sweetness', 'gentleman-signature', 'perfect-gentleman', 'ultimate-surprise', 'royal-celebration', 'bond-togetherness', 'perfect-pair-combo', 'sleeping-cat', 'korean-handbag-keychain', 'lighting-fidget-keychain', 'elephant-night-lamp', 'hello-kitty-love', 'panda-lamp-pouch', 'panda-pouch', 'rabbit-night-lamp', 'horse-keychain', 'guardian-bell-keychain', 'couple-panda-keychain', 'mini-hamper-her', 'love-expressing-hamper', 'girlfriends-hamper', 'mens-mini-hamper'];
const customizableProductIds = new Set(['sweet-moments', 'grand-sweetness', 'gentleman-signature', 'perfect-gentleman', 'ultimate-surprise', 'royal-celebration', 'bond-togetherness']);
const staffEmails = (key) => new Set(String(process.env[key] || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean));
const staffRole = email => staffEmails('OWNER_EMAILS').has(email) ? 'owner' : staffEmails('MARKETING_EMAILS').has(email) ? 'marketing' : null;
const normalizedMobile = value => {
  const digits = String(value || '').replace(/\D/g, '');
  const localNumber = digits.startsWith('91') && digits.length === 12 ? digits.slice(2) : digits;
  return /^\d{10}$/.test(localNumber) ? `+91${localNumber}` : null;
};
const loadAccounts = () => fs.existsSync(accountFile) ? JSON.parse(fs.readFileSync(accountFile, 'utf8')) : [];
const saveAccounts = accounts => {
  fs.mkdirSync(path.dirname(accountFile), { recursive: true });
  fs.writeFileSync(accountFile, JSON.stringify(accounts, null, 2));
};
const loadOrders = () => fs.existsSync(orderFile) ? JSON.parse(fs.readFileSync(orderFile, 'utf8')) : [];
const saveOrders = orders => {
  fs.mkdirSync(path.dirname(orderFile), { recursive: true });
  fs.writeFileSync(orderFile, JSON.stringify(orders, null, 2));
};
const loadInventory = () => {
  const stored = fs.existsSync(inventoryFile) ? JSON.parse(fs.readFileSync(inventoryFile, 'utf8')) : {};
  let changed = false;
  productIds.forEach(id => { if (!Number.isInteger(stored[id]) || stored[id] < 0) { stored[id] = 10; changed = true; } });
  if (changed || !fs.existsSync(inventoryFile)) saveInventory(stored);
  return stored;
};
const saveInventory = inventory => {
  fs.mkdirSync(path.dirname(inventoryFile), { recursive: true });
  fs.writeFileSync(inventoryFile, JSON.stringify(inventory, null, 2));
};
const loadWebhookEvents = () => fs.existsSync(webhookEventFile) ? JSON.parse(fs.readFileSync(webhookEventFile, 'utf8')) : [];
const saveWebhookEvents = events => {
  fs.mkdirSync(path.dirname(webhookEventFile), { recursive: true });
  fs.writeFileSync(webhookEventFile, JSON.stringify(events.slice(-1000), null, 2));
};
// Prices and delivery charges are always calculated on the server. The browser
// display is only a convenience and must never decide the amount charged.
const loadProductCatalog = () => {
  const source = fs.readFileSync(shopFile, 'utf8');
  const start = source.indexOf('const joyProducts =');
  const end = source.indexOf('\n};', start) + 3;
  if (start < 0 || end < 3) throw new Error('Product catalogue could not be loaded.');
  const context = {};
  vm.runInNewContext(`${source.slice(start, end)}; result = joyProducts;`, context);
  return context.result;
};
const productCatalog = loadProductCatalog();
const tamilNaduCities = new Set(['ariyalur', 'chengalpattu', 'chennai', 'coimbatore', 'cuddalore', 'dharmapuri', 'dindigul', 'erode', 'kallakurichi', 'kancheepuram', 'kanniyakumari', 'karur', 'krishnagiri', 'madurai', 'mayiladuthurai', 'nagapattinam', 'namakkal', 'perambalur', 'pudukkottai', 'ramanathapuram', 'ranipet', 'salem', 'sivaganga', 'tenkasi', 'thanjavur', 'theni', 'the nilgiris', 'thoothukudi', 'tiruchirappalli', 'tirunelveli', 'tirupathur', 'tiruppur', 'tiruvallur', 'tiruvannamalai', 'tiruvarur', 'vellore', 'viluppuram', 'virudhunagar']);
const cleanLocation = value => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
const isTamilNaduDelivery = address => ['tamil nadu', 'tamilnadu', 'tn'].includes(cleanLocation(address.state)) && tamilNaduCities.has(cleanLocation(address.city));
const deliveryRate = (product, inTamilNadu) => {
  const rules = product.delivery || [];
  const rule = rules.find(item => inTamilNadu ? /tamil nadu/i.test(item) : /other states/i.test(item)) || rules[0] || '₹80';
  return Number((rule.match(/\d+/) || [80])[0]);
};
const hasHorseDeliveryRule = product => /horse/i.test(product?.title || '') && !/keychain/i.test(product?.title || '');
const deliveryCharge = (product, quantity, inTamilNadu) => {
  const rate = deliveryRate(product, inTamilNadu);
  return hasHorseDeliveryRule(product) ? rate + (quantity - 1) * 40 : rate;
};
const calculateOrder = ({ items, address }) => {
  if (!Array.isArray(items) || !items.length) throw new Error('Add at least one item before placing your order.');
  const requested = items.reduce((totals, item) => {
    const id = String(item.id || '');
    const quantity = Number(item.quantity);
    if (!productIds.includes(id) || !Number.isInteger(quantity) || quantity < 1) throw new Error('Your cart contains an invalid product.');
    const customizationMessage = String(item.customizationMessage || '').trim();
    if (customizationMessage.length > 500) throw new Error('Your customization message must be 500 characters or fewer.');
    if (customizationMessage && !customizableProductIds.has(id)) throw new Error('This product does not accept a customization message.');
    const key = JSON.stringify([id, String(item.variant || ''), customizationMessage]);
    totals[key] = { id, quantity: (totals[key]?.quantity || 0) + quantity, variant: String(item.variant || ''), customizationMessage };
    return totals;
  }, {});
  const inTamilNadu = isTamilNaduDelivery(address);
  const lineItems = Object.values(requested).map(item => ({ ...item, price: productCatalog[item.id].price }));
  const subtotal = lineItems.reduce((total, item) => total + item.price * item.quantity, 0);
  const deliveryQuantities = lineItems.reduce((totals, item) => ({ ...totals, [item.id]: (totals[item.id] || 0) + item.quantity }), {});
  const delivery = Object.entries(deliveryQuantities).reduce((total, [id, quantity]) => total + deliveryCharge(productCatalog[id], quantity, inTamilNadu), 0);
  return { items: lineItems, subtotal, delivery, total: subtotal + delivery };
};
const razorpayMode = String(process.env.RAZORPAY_MODE || 'test').trim().toLowerCase();
const razorpayConfigured = () => {
  const keyId = String(process.env.RAZORPAY_KEY_ID || '');
  const secret = String(process.env.RAZORPAY_KEY_SECRET || '');
  return ['test', 'live'].includes(razorpayMode) && Boolean(keyId && secret) &&
    !/your_|replace_me|example/i.test(`${keyId} ${secret}`) &&
    (razorpayMode !== 'live' || (keyId.startsWith('rzp_live_') && Boolean(process.env.RAZORPAY_WEBHOOK_SECRET)));
};
const razorpayRequest = async (endpoint, options = {}) => {
  const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64');
  const response = await fetch(`https://api.razorpay.com/v1${endpoint}`, { ...options, headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json', ...(options.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error?.description || 'Razorpay could not process the request.');
  return data;
};
const createStaffSession = account => {
  const role = staffRole(account.email);
  if (!role) return null;
  const token = crypto.randomUUID();
  staffSessions.set(token, { accountId: account.id, role, expiresAt: Date.now() + 8 * 60 * 60 * 1000 });
  return { token, role };
};
const requireStaff = (req, res, next) => {
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const session = staffSessions.get(token);
  if (!session || session.expiresAt < Date.now()) { if (token) staffSessions.delete(token); return res.status(403).json({ message: 'Staff access is required.' }); }
  req.staff = session;
  next();
};
const smtpConfigured = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS'].every(key => process.env[key]);
const mailer = smtpConfigured ? nodemailer.createTransport({
  host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT), secure: process.env.SMTP_SECURE === 'true',
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
}) : null;

async function deliverRecoveryCode({ destination, code }) {
  if (mailer) {
    await mailer.sendMail({
      from: process.env.MAIL_FROM || process.env.SMTP_USER,
      to: destination,
      subject: 'Your Joy Art Hunt password reset code',
      text: `Your Joy Art Hunt password reset code is ${code}. It expires in 10 minutes. Do not share this code. If you did not request a password reset, you can safely ignore this email.`
    });
    return;
  }
  if (process.env.NODE_ENV === 'production') throw new Error('Email delivery has not been configured.');
  console.log(`[Recovery code for email ${destination}] ${code}`);
}

async function sendOrderWhatsApp({ mobile, orderId }) {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const template = process.env.WHATSAPP_ORDER_TEMPLATE;
  if (!token || !phoneNumberId || !template) return { delivered: false, reason: 'not configured' };
  const response = await fetch(`https://graph.facebook.com/${process.env.WHATSAPP_GRAPH_VERSION || 'v27.0'}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp', to: mobile.replace(/^\+/, ''), type: 'template',
      template: { name: template, language: { code: process.env.WHATSAPP_TEMPLATE_LANGUAGE || 'en_US' }, components: [{ type: 'body', parameters: [{ type: 'text', text: orderId }] }] }
    })
  });
  if (!response.ok) throw new Error('WhatsApp order notification could not be sent.');
  const data = await response.json().catch(() => ({}));
  return { delivered: true, messageId: data.messages?.[0]?.id || null };
}

// Both the Razorpay browser callback and its webhook can reach the server for
// one payment. Keep a persistent delivery marker and an in-process lock so the
// customer receives one order-confirmation message, not two.
async function notifyOrderWhatsApp(order, orders) {
  if (order.whatsappOrderConfirmation?.deliveredAt) return { delivered: true, duplicate: true };
  if (orderWhatsAppNotifications.has(order.id)) return orderWhatsAppNotifications.get(order.id);

  const notification = sendOrderWhatsApp({ mobile: order.customer.mobile, orderId: order.id })
    .then(result => {
      if (result.delivered) {
        order.whatsappOrderConfirmation = {
          deliveredAt: new Date().toISOString(),
          messageId: result.messageId
        };
        saveOrders(orders);
      }
      return result;
    })
    .finally(() => orderWhatsAppNotifications.delete(order.id));
  orderWhatsAppNotifications.set(order.id, notification);
  return notification;
}

// Razorpay signs the exact request bytes. This route must be registered before
// express.json(), otherwise parsing/re-serialising the body breaks verification.
app.post('/api/payments/razorpay/webhook', express.raw({ type: 'application/json', limit: '1mb' }), async (req, res) => {
  const webhookSecret = String(process.env.RAZORPAY_WEBHOOK_SECRET || '');
  const signature = String(req.get('x-razorpay-signature') || '');
  if (!webhookSecret || !signature || !Buffer.isBuffer(req.body)) return res.status(400).json({ message: 'Invalid webhook request.' });
  const expected = crypto.createHmac('sha256', webhookSecret).update(req.body).digest('hex');
  if (signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return res.status(400).json({ message: 'Invalid webhook signature.' });

  let payload;
  try { payload = JSON.parse(req.body.toString('utf8')); } catch { return res.status(400).json({ message: 'Invalid webhook payload.' }); }
  const eventId = String(req.get('x-razorpay-event-id') || '');
  const events = loadWebhookEvents();
  if (eventId && events.some(event => event.id === eventId)) return res.status(200).json({ received: true, duplicate: true });
  if (eventId) { events.push({ id: eventId, event: payload.event, receivedAt: new Date().toISOString() }); saveWebhookEvents(events); }

  // The browser confirmation remains useful UX; this catches successful payments
  // when the browser is closed or loses connection before it can verify.
  if (payload.event === 'payment.captured') {
    const payment = payload.payload?.payment?.entity;
    const orders = loadOrders();
    const order = orders.find(item => item.razorpayOrderId === payment?.order_id);
    if (order && order.status !== 'paid' && payment.amount === order.total * 100 && payment.currency === 'INR') {
      const inventory = loadInventory();
      const unavailable = order.items.find(item => inventory[item.id] < item.quantity);
      if (!unavailable) {
        order.items.forEach(item => { inventory[item.id] -= item.quantity; });
        saveInventory(inventory);
        order.status = 'paid'; order.paidAt = new Date().toISOString(); order.razorpayPaymentId = payment.id;
        saveOrders(orders);
      } else {
        console.error(`Razorpay webhook: stock unavailable for paid order ${order.id}`);
      }
    }
    // This is the reliable delivery path when a customer closes Razorpay before
    // the browser can call /verify. The delivery marker prevents duplicates.
    if (order?.status === 'paid') {
      try { await notifyOrderWhatsApp(order, orders); }
      catch (error) { console.error('WhatsApp order notification failed:', error.message); }
    }
  }
  res.status(200).json({ received: true });
});

app.use(express.json());
app.use(express.static(__dirname));

app.post('/api/auth/signup', async (req, res) => {
  const { name, email, password } = req.body;
  const mobile = normalizedMobile(req.body.mobile);
  const emailAddress = String(email || '').trim().toLowerCase();
  if (!name || !/^\S+@\S+\.\S+$/.test(emailAddress) || !mobile || !password) return res.status(400).json({ message: 'Complete every field with a valid email and 10-digit mobile number.' });
  if (String(password).length < 8) return res.status(400).json({ message: 'Password must contain at least 8 characters.' });
  const accounts = loadAccounts();
  if (accounts.some(account => account.email === emailAddress || account.mobile === mobile)) return res.status(409).json({ message: 'An account already exists with this email or mobile number.' });
  accounts.push({ id: crypto.randomUUID(), name: String(name).trim(), email: emailAddress, mobile, passwordHash: await bcrypt.hash(password, 12), createdAt: new Date().toISOString() });
  saveAccounts(accounts);
  res.status(201).json({ message: 'Account created.' });
});

app.post('/api/auth/login', async (req, res) => {
  const identity = String(req.body.identity || '').trim().toLowerCase();
  const mobile = normalizedMobile(identity);
  const account = loadAccounts().find(item => item.email === identity || item.mobile === mobile);
  if (!account || !(await bcrypt.compare(String(req.body.password || ''), account.passwordHash))) return res.status(401).json({ message: 'Your email/mobile number or password is incorrect.' });
  const staff = createStaffSession(account);
  res.json({ message: 'Login successful.', user: { name: account.name, email: account.email, mobile: account.mobile, role: staff?.role || 'customer' }, staff });
});

app.post('/api/auth/recovery/request', async (req, res) => {
  const destination = String(req.body.destination || '').trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(destination)) return res.status(400).json({ message: 'Enter a valid registered email address.' });
  const account = loadAccounts().find(item => item.email === destination);
  if (!account) return res.status(404).json({ message: 'No account was found for those details.' });
  const code = String(crypto.randomInt(100000, 1000000));
  recoveryCodes.set(account.id, { hash: await bcrypt.hash(code, 10), expiresAt: Date.now() + 10 * 60 * 1000, attempts: 0 });
  try {
    await deliverRecoveryCode({ destination, code });
    res.json({ message: 'A password reset code has been sent to your email.' });
  } catch (error) {
    recoveryCodes.delete(account.id);
    res.status(503).json({ message: error.message || 'We could not send your code. Please try again.' });
  }
});

app.post('/api/auth/recovery/reset-password', async (req, res) => {
  const destination = String(req.body.destination || '').trim().toLowerCase();
  const newPassword = String(req.body.newPassword || '');
  if (!/^\S+@\S+\.\S+$/.test(destination)) return res.status(400).json({ message: 'Enter a valid registered email address.' });
  if (newPassword.length < 8) return res.status(400).json({ message: 'Your new password must contain at least 8 characters.' });
  const accounts = loadAccounts();
  const account = accounts.find(item => item.email === destination);
  const record = account && recoveryCodes.get(account.id);
  if (!record || record.expiresAt < Date.now()) {
    if (account) recoveryCodes.delete(account.id);
    return res.status(400).json({ message: 'This code is invalid or has expired. Request a new one.' });
  }
  record.attempts += 1;
  if (record.attempts > 5 || !(await bcrypt.compare(String(req.body.code || ''), record.hash))) {
    if (record.attempts > 5) recoveryCodes.delete(account.id);
    return res.status(400).json({ message: record.attempts > 5 ? 'Too many incorrect attempts. Request a new code.' : 'That code is incorrect. Please try again.' });
  }
  recoveryCodes.delete(account.id);
  account.passwordHash = await bcrypt.hash(newPassword, 12);
  account.passwordUpdatedAt = new Date().toISOString();
  saveAccounts(accounts);
  res.json({ message: 'Your password has been reset. Please sign in with your new password.' });
});

app.get('/api/inventory', (req, res) => res.json({ inventory: loadInventory() }));

app.get('/api/admin/inventory', requireStaff, (req, res) => res.json({ inventory: loadInventory(), role: req.staff.role }));

app.get('/api/admin/orders', requireStaff, (req, res) => {
  res.json({ orders: loadOrders() });
});

app.patch('/api/admin/orders/:orderId/status', requireStaff, (req, res) => {
  const status = String(req.body.status || '');
  if (!['payment_pending', 'paid', 'placed', 'cancelled', 'returned'].includes(status)) return res.status(400).json({ message: 'Invalid order status.' });
  const orders = loadOrders();
  const order = orders.find(item => item.id === req.params.orderId);
  if (!order) return res.status(404).json({ message: 'Order not found.' });
  order.status = status;
  order.updatedAt = new Date().toISOString();
  const outcomeReason = String(req.body.reason || '').trim().slice(0, 500);
  if (status === 'cancelled') { order.cancelledAt = order.updatedAt; if (outcomeReason) order.cancellationReason = outcomeReason; }
  if (status === 'returned') { order.returnedAt = order.updatedAt; if (outcomeReason) order.returnReason = outcomeReason; }
  saveOrders(orders);
  res.json({ message: 'Order status updated.', order });
});

app.patch('/api/admin/inventory/:productId', requireStaff, (req, res) => {
  const productId = req.params.productId;
  if (!productIds.includes(productId)) return res.status(404).json({ message: 'Product not found.' });
  const stock = Number(req.body.stock);
  if (!Number.isInteger(stock) || stock < 0) return res.status(400).json({ message: 'Stock must be a whole number of zero or more.' });
  const inventory = loadInventory();
  inventory[productId] = stock;
  saveInventory(inventory);
  res.json({ message: 'Stock updated.', productId, stock });
});

app.post('/api/payments/razorpay/order', async (req, res) => {
  if (!razorpayConfigured()) return res.status(503).json({ message: 'Payments are not configured. Set matching Razorpay API keys and RAZORPAY_MODE in the server environment, then restart.' });
  if (process.env.NODE_ENV === 'production' && razorpayMode !== 'live') return res.status(503).json({ message: 'Live payments are not enabled on this server.' });
  const customer = req.body.customer || {};
  const mobile = normalizedMobile(customer.mobile);
  const address = req.body.address || {};
  if (!customer.name || !mobile || !/^\S+@\S+\.\S+$/.test(String(customer.email || '')) || !address.house || !address.street || !address.city || !address.state || !/^\d{6}$/.test(String(address.pinCode || ''))) return res.status(400).json({ message: 'Please complete your contact and delivery details.' });
  if (cleanLocation(address.country) !== 'india') return res.status(400).json({ message: 'Online checkout is currently available only for deliveries within India. Please contact us on WhatsApp for international orders.' });
  try {
    const calculated = calculateOrder({ items: req.body.items, address });
    const inventory = loadInventory();
    const unavailable = calculated.items.find(item => inventory[item.id] < item.quantity);
    if (unavailable) return res.status(409).json({ message: `Sorry, ${unavailable.id} does not have enough stock. Please update your cart.` });
    const order = { id: `JAH-${Date.now().toString(36).toUpperCase()}-${crypto.randomInt(100, 1000)}`, customer: { name: String(customer.name).trim(), mobile, email: String(customer.email).trim() }, address, ...calculated, createdAt: new Date().toISOString(), status: 'payment_pending' };
    const razorpayOrder = await razorpayRequest('/orders', { method: 'POST', body: JSON.stringify({ amount: order.total * 100, currency: 'INR', receipt: order.id, notes: { joy_art_order_id: order.id } }) });
    order.razorpayOrderId = razorpayOrder.id;
    const orders = loadOrders(); orders.push(order); saveOrders(orders);
    res.status(201).json({ key: process.env.RAZORPAY_KEY_ID, businessOrderId: order.id, razorpayOrderId: razorpayOrder.id, amount: razorpayOrder.amount, currency: razorpayOrder.currency, customer: order.customer });
  } catch (error) {
    console.error('Razorpay order creation failed:', error.message);
    res.status(400).json({ message: error.message || 'Unable to start payment.' });
  }
});

app.post('/api/payments/razorpay/verify', async (req, res) => {
  const { businessOrderId, razorpay_order_id: razorpayOrderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body;
  const orders = loadOrders();
  const order = orders.find(item => item.id === businessOrderId);
  if (!order || order.razorpayOrderId !== razorpayOrderId) return res.status(404).json({ message: 'Payment order was not found.' });
  if (order.status === 'paid') {
    try { await notifyOrderWhatsApp(order, orders); }
    catch (error) { console.error('WhatsApp order notification failed:', error.message); }
    return res.json({ message: 'Payment has already been verified.', orderId: order.id });
  }
  const expectedSignature = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET).update(`${razorpayOrderId}|${paymentId}`).digest('hex');
  const signaturesMatch = signature && expectedSignature.length === signature.length && crypto.timingSafeEqual(Buffer.from(expectedSignature), Buffer.from(signature));
  if (!signaturesMatch) return res.status(400).json({ message: 'Payment signature verification failed.' });
  try {
    const payment = await razorpayRequest(`/payments/${encodeURIComponent(paymentId)}`);
    if (payment.order_id !== order.razorpayOrderId || payment.amount !== order.total * 100 || !['captured', 'authorized'].includes(payment.status)) throw new Error('Payment was not completed successfully.');
    // A payment.captured webhook can be processed while the payment lookup above
    // is in flight. Reload persisted state before changing stock to keep this path
    // idempotent with the webhook path.
    const currentOrders = loadOrders();
    const currentOrder = currentOrders.find(item => item.id === businessOrderId);
    if (!currentOrder || currentOrder.razorpayOrderId !== razorpayOrderId) return res.status(404).json({ message: 'Payment order was not found.' });
    if (currentOrder.status === 'paid') return res.json({ message: 'Payment has already been verified.', orderId: currentOrder.id });
    const inventory = loadInventory();
    const unavailable = currentOrder.items.find(item => inventory[item.id] < item.quantity);
    if (unavailable) return res.status(409).json({ message: 'Payment succeeded, but stock changed before confirmation. Please contact support with your payment ID.', orderId: currentOrder.id });
    currentOrder.items.forEach(item => { inventory[item.id] -= item.quantity; });
    saveInventory(inventory);
    currentOrder.status = 'paid'; currentOrder.paidAt = new Date().toISOString(); currentOrder.razorpayPaymentId = paymentId;
    saveOrders(currentOrders);
    try {
      const whatsapp = await notifyOrderWhatsApp(currentOrder, currentOrders);
      res.json({ message: whatsapp.delivered ? 'Payment successful. A WhatsApp confirmation is on its way.' : 'Payment successful. Your order is confirmed.', orderId: currentOrder.id });
    } catch (error) {
      console.error('WhatsApp order notification failed:', error.message);
      res.json({ message: 'Payment successful. Your order is confirmed.', orderId: currentOrder.id });
    }
  } catch (error) {
    console.error('Razorpay payment verification failed:', error.message);
    res.status(400).json({ message: error.message || 'Unable to verify payment.' });
  }
});

app.listen(port, () => console.log(`Joy Art Hunt is running at http://localhost:${port}`));
