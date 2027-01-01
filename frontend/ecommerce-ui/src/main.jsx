import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { io } from 'socket.io-client';
import './style.css';

function App() {
  const [products, setProducts] = useState([]);
  const [orders, setOrders] = useState([]);
  const [status, setStatus] = useState('Add a development JWT to connect');
  const [token, setToken] = useState(sessionStorage.getItem('ecommerce_token') || '');
  const [paymentMethodId, setPaymentMethodId] = useState('');
  const auth = () => ({ Authorization: `Bearer ${token}` });
  async function load() {
    if (!token) return;
    const [p, o] = await Promise.all([
      fetch('/api/products', { headers: auth() }),
      fetch('/api/orders', { headers: auth() }),
    ]);
    if (!p.ok || !o.ok) throw new Error('Authentication failed or API unavailable');
    setProducts(await p.json());
    setOrders(await o.json());
  }
  useEffect(() => {
    if (!token) return;
    sessionStorage.setItem('ecommerce_token', token);
    load().catch((e) => setStatus(e.message));
    const socket = io(location.origin, {
      path: '/socket.io/',
      auth: { token },
    });
    socket.on('connect', () => {
      setStatus('Realtime connected');
      load().catch((e) => setStatus(e.message));
    });
    // socket.on("connect_error", () =>
    //   setStatus("Realtime authentication failed"),
    // );
    socket.on('connect_error', (err) => {
      console.error('Socket connection failed:', {
        message: err.message,
        description: err.description,
        context: err.context,
      });

      setStatus(`Realtime error: ${err.message}`);
    });
    socket.on('order:updated', (evt) => setStatus(`Order update: ${evt.eventType || 'received'}`));
    return () => socket.close();
  }, [token]);
  async function checkout(product) {
    try {
      const response = await fetch('/api/orders', {
        method: 'POST',
        headers: {
          ...auth(),
          'Content-Type': 'application/json',
          'Idempotency-Key': crypto.randomUUID(),
        },
        body: JSON.stringify({
          items: [{ productId: product.id, quantity: 1 }],
          currency: 'USD',
          ...(paymentMethodId ? { paymentMethodId } : {}),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Checkout failed');
      setOrders((old) => [data, ...old]);
      setStatus(`Order ${data.id} submitted.`);
    } catch (e) {
      setStatus(e.message);
    }
  }
  return (
    <main>
      <header>
        <div>
          <h1>Observability Store</h1>
          <p>Node.js microservices demo</p>
        </div>
        <span>{status}</span>
      </header>
      <section className="auth">
        <h2>Session</h2>
        <label>
          JWT access token
          <input
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Paste a short-lived development JWT"
          />
        </label>
        <button
          onClick={() => {
            sessionStorage.setItem('ecommerce_token', token);
            load()
              .then(() => setStatus('Authenticated'))
              .catch((e) => setStatus(e.message));
          }}
        >
          Connect
        </button>
        <button
          onClick={() => {
            setToken('');
            sessionStorage.removeItem('ecommerce_token');
            setProducts([]);
            setOrders([]);
            setStatus('Disconnected');
          }}
        >
          Disconnect
        </button>
      </section>
      <label>
        Stripe PaymentMethod ID (Stripe mode only)
        <input
          value={paymentMethodId}
          onChange={(e) => setPaymentMethodId(e.target.value)}
          placeholder="pm_... (from Stripe Elements)"
        />
      </label>
      <h2>Products</h2>
      <section className="products">
        {products.map((p) => (
          <article key={p.id}>
            <h3>{p.name}</h3>
            <p>{p.description}</p>
            <strong>${Number(p.price).toFixed(2)}</strong>
            <button disabled={!token} onClick={() => checkout(p)}>
              Place order
            </button>
          </article>
        ))}
      </section>
      <div className="orders-head">
        <h2>Your orders</h2>
        <button onClick={() => load().catch((e) => setStatus(e.message))}>Refresh</button>
      </div>
      <section>
        {orders.map((o) => (
          <article className="order" key={o.id}>
            <strong>{o.id}</strong>
            <span>{o.status}</span>
            <small>${Number(o.totalAmount).toFixed(2)}</small>
          </article>
        ))}
      </section>
    </main>
  );
}
createRoot(document.getElementById('root')).render(<App />);
