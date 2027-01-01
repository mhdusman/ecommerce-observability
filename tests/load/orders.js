import http from 'k6/http';
import { check, sleep } from 'k6';
export const options = { vus: 5, duration: '30s' };
export default function () {
  const body = JSON.stringify({
    customerId: 'load-test-user',
    items: [{ productId: '11111111-1111-4111-8111-111111111111', quantity: 1 }],
    currency: 'USD',
  });
  const params = {
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': `${__VU}-${__ITER}-${Date.now()}`,
    },
  };
  const res = http.post('http://localhost/api/orders', body, params);
  check(res, { 'accepted async order': (r) => r.status === 202 });
  sleep(1);
}
