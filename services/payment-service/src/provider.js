const Stripe = require('stripe');
const { secret } = require('./common');
class StripeProvider {
  constructor() {
    const key = secret('STRIPE_SECRET_KEY');
    if (!key) throw new Error('STRIPE_SECRET_KEY is required when PAYMENT_PROVIDER=stripe');
    this.client = new Stripe(key);
  }
  async authorize({ amount, currency, paymentMethodId, orderId }) {
    if (!paymentMethodId) throw new Error('payment_method_required');
    const intent = await this.client.paymentIntents.create(
      {
        amount: Math.round(Number(amount) * 100),
        currency: String(currency || 'USD').toLowerCase(),
        payment_method: paymentMethodId,
        confirm: true,
        capture_method: 'manual',
        metadata: { orderId },
      },
      { idempotencyKey: `${orderId}:authorize` },
    );
    if (intent.status !== 'requires_capture')
      throw new Error(`payment_not_authorized:${intent.status}`);
    return { reference: intent.id, status: 'AUTHORIZED' };
  }
  async capture(reference, orderId) {
    const intent = await this.client.paymentIntents.capture(
      reference,
      {},
      { idempotencyKey: `${orderId}:capture` },
    );
    return {
      reference: intent.id,
      status: intent.status === 'succeeded' ? 'CAPTURED' : intent.status,
    };
  }
  async void(reference, orderId) {
    const intent = await this.client.paymentIntents.cancel(
      reference,
      {},
      { idempotencyKey: `${orderId}:void` },
    );
    return {
      reference: intent.id,
      status: intent.status === 'canceled' ? 'VOIDED' : intent.status,
    };
  }
  async refund(reference, orderId) {
    const refund = await this.client.refunds.create(
      { payment_intent: reference },
      { idempotencyKey: `${orderId}:refund` },
    );
    return {
      reference: refund.id,
      status: refund.status === 'succeeded' ? 'REFUNDED' : refund.status,
    };
  }
}
class ExplicitMockProvider {
  async authorize({ amount, orderId }) {
    if (String(amount).endsWith('.13')) throw new Error('mock_decline');
    return { reference: `mock-${orderId}`, status: 'AUTHORIZED' };
  }
  async capture(reference) {
    return { reference, status: 'CAPTURED' };
  }
  async void(reference) {
    return { reference, status: 'VOIDED' };
  }
  async refund(reference) {
    return { reference, status: 'REFUNDED' };
  }
}
function createProvider() {
  const kind = process.env.PAYMENT_PROVIDER || 'stripe';
  if (kind === 'mock' && process.env.NODE_ENV !== 'production') return new ExplicitMockProvider();
  if (kind === 'stripe') return new StripeProvider();
  throw new Error(`Unsupported or unsafe PAYMENT_PROVIDER: ${kind}`);
}
module.exports = { createProvider };
