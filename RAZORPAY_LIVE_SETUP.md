# Razorpay live payments

The website is ready for Razorpay Standard Checkout. Real payments cannot be enabled from code alone: the merchant Razorpay account must be activated and live credentials must be generated in the Razorpay Dashboard.

1. Complete Razorpay account activation and website verification, then switch the Dashboard to **Live** mode.
2. In **Account & Settings → API Keys**, generate live API keys. Put them only in the production server environment:

   ```env
   NODE_ENV=production
   RAZORPAY_MODE=live
   RAZORPAY_KEY_ID=rzp_live_...
   RAZORPAY_KEY_SECRET=...
   RAZORPAY_WEBHOOK_SECRET=... 
   ```

   Do not put the Key Secret or webhook secret in `checkout.html`, `shop.js`, source control, or a hosting provider's public variables.

3. In **Developers → Webhooks** while still in Live mode, add:

   ```text
   https://YOUR-DOMAIN/api/payments/razorpay/webhook
   ```

   Subscribe to `payment.captured` and use the same webhook secret as `RAZORPAY_WEBHOOK_SECRET`. The URL must be publicly reachable over HTTPS.

4. Deploy and restart the Node server. Make one small live payment, confirm the payment is captured in Razorpay Dashboard, and confirm the order appears as `paid` in the site admin page.

The server creates each order itself, calculates the amount on the server, verifies the Checkout signature, and verifies Razorpay's signed `payment.captured` webhook. The webhook handles the case where a customer pays but closes the browser before the confirmation returns.
