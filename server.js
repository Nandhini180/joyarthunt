require('dotenv').config();

const express = require('express');
const bcrypt = require('bcryptjs');
const nodemailer = require('nodemailer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const port = process.env.PORT || 5500;
const accountFile = path.join(__dirname, 'data', 'accounts.json');
const orderFile = path.join(__dirname, 'data', 'orders.json');
const inventoryFile = path.join(__dirname, 'data', 'inventory.json');
const recoveryCodes = new Map();
const staffSessions = new Map();
const productIds = ['mini-horse', 'royal-horse', 'sweet-moments', 'grand-sweetness', 'gentleman-signature', 'perfect-gentleman', 'ultimate-surprise', 'royal-celebration', 'bond-togetherness', 'perfect-pair-combo', 'sleeping-cat', 'korean-handbag-keychain', 'lighting-fidget-keychain', 'elephant-night-lamp', 'hello-kitty-love', 'panda-lamp-pouch', 'panda-pouch', 'rabbit-night-lamp', 'horse-keychain', 'guardian-bell-keychain', 'couple-panda-keychain', 'mini-hamper-her', 'love-expressing-hamper', 'girlfriends-hamper', 'mens-mini-hamper'];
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
    await mailer.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to: destination, subject: 'Your Joy Art Hunt sign-in code', text: `Your Joy Art Hunt sign-in code is ${code}. It expires in 10 minutes. Do not share this code.` });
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
  const response = await fetch(`https://graph.facebook.com/${process.env.WHATSAPP_GRAPH_VERSION || 'v26.0'}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp', to: mobile.replace(/^\+/, ''), type: 'template',
      template: { name: template, language: { code: process.env.WHATSAPP_TEMPLATE_LANGUAGE || 'en_US' }, components: [{ type: 'body', parameters: [{ type: 'text', text: orderId }] }] }
    })
  });
  if (!response.ok) throw new Error('WhatsApp order notification could not be sent.');
  return { delivered: true };
}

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
    res.json({ message: 'A sign-in code has been sent to your email.' });
  } catch (error) {
    recoveryCodes.delete(account.id);
    res.status(503).json({ message: error.message || 'We could not send your code. Please try again.' });
  }
});

app.post('/api/auth/recovery/verify', async (req, res) => {
  const identity = String(req.body.destination || '').trim().toLowerCase();
  const mobile = normalizedMobile(identity);
  const account = loadAccounts().find(item => item.email === identity || item.mobile === mobile);
  const record = account && recoveryCodes.get(account.id);
  if (!record || record.expiresAt < Date.now()) {
    if (account) recoveryCodes.delete(account.id);
    return res.status(400).json({ message: 'This code is invalid or has expired. Request a new one.' });
  }
  record.attempts += 1;
  if (record.attempts > 5 || !(await bcrypt.compare(String(req.body.code || ''), record.hash))) return res.status(400).json({ message: 'That code is incorrect. Please try again.' });
  recoveryCodes.delete(account.id);
  const staff = createStaffSession(account);
  res.json({ message: 'Code verified.', user: { name: account.name, email: account.email, mobile: account.mobile, role: staff?.role || 'customer' }, staff });
});

app.get('/api/inventory', (req, res) => res.json({ inventory: loadInventory() }));

app.get('/api/admin/inventory', requireStaff, (req, res) => res.json({ inventory: loadInventory(), role: req.staff.role }));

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

app.post('/api/orders', async (req, res) => {
  const customer = req.body.customer || {};
  const mobile = normalizedMobile(customer.mobile);
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  if (!customer.name || !mobile || !items.length) return res.status(400).json({ message: 'Sign in and add at least one item before placing your order.' });
  const requested = items.reduce((totals, item) => { const id = String(item.id || ''); const quantity = Number(item.quantity); if (productIds.includes(id) && Number.isInteger(quantity) && quantity > 0) totals[id] = (totals[id] || 0) + quantity; return totals; }, {});
  if (!Object.keys(requested).length || Object.keys(requested).length !== new Set(items.map(item => String(item.id || ''))).size) return res.status(400).json({ message: 'Your cart contains an invalid product.' });
  const inventory = loadInventory();
  const unavailable = Object.entries(requested).find(([id, quantity]) => inventory[id] < quantity);
  if (unavailable) return res.status(409).json({ message: `Sorry, ${unavailable[0]} does not have enough stock. Please update your cart.` });
  Object.entries(requested).forEach(([id, quantity]) => { inventory[id] -= quantity; });
  saveInventory(inventory);
  const order = { id: `JAH-${Date.now().toString(36).toUpperCase()}-${crypto.randomInt(100, 1000)}`, customer: { name: String(customer.name).trim(), mobile }, items, createdAt: new Date().toISOString(), status: 'placed' };
  const orders = loadOrders(); orders.push(order); saveOrders(orders);
  try {
    const whatsapp = await sendOrderWhatsApp({ mobile, orderId: order.id });
    res.status(201).json({ message: whatsapp.delivered ? 'Order placed. A WhatsApp confirmation is on its way.' : 'Order placed successfully.', orderId: order.id, whatsapp });
  } catch (error) {
    console.error('WhatsApp order notification failed:', error.message);
    res.status(201).json({ message: 'Order placed successfully. WhatsApp confirmation could not be sent.', orderId: order.id, whatsapp: { delivered: false } });
  }
});

app.listen(port, () => console.log(`Joy Art Hunt is running at http://localhost:${port}`));
