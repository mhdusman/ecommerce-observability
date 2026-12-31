import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { io } from "socket.io-client";
import "./style.css";

function App() {
  const [products, setProducts] = useState([]);
  const [orders, setOrders] = useState([]);
  const [status, setStatus] = useState("Connecting...");

  useEffect(() => {
    fetch("/api/products")
      .then((r) => r.json())
      .then(setProducts)
      .catch(() => setStatus("Product API unavailable"));
    fetch("/api/orders?customerId=demo-user")
      .then((r) => r.json())
      .then(setOrders)
      .catch(() => {});
    const socket = io(`${location.protocol}//${location.hostname}:3007`, {
      auth: { userId: "demo-user" },
    });
    socket.on("socket:ready", () => setStatus("Realtime connected"));
    socket.on("order:updated", (evt) =>
      setStatus(`Order update: ${evt.eventType || "received"}`),
    );
    return () => socket.close();
  }, []);

  async function checkout(product) {
    const key = crypto.randomUUID();
    const response = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": key },
      body: JSON.stringify({
        customerId: "demo-user",
        items: [{ productId: product.id, quantity: 1 }],
        currency: "USD",
      }),
    });
    const data = await response.json();
    if (!response.ok) return setStatus(data.error || "Checkout failed");
    setOrders((old) => [data, ...old]);
    setStatus(
      `Order ${data.id} submitted. Refresh shortly to see final status.`,
    );
  }

  async function refresh() {
    const data = await fetch("/api/orders?customerId=demo-user").then((r) =>
      r.json(),
    );
    setOrders(data);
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
      <h2>Products</h2>
      <section className="products">
        {products.map((p) => (
          <article key={p.id}>
            <h3>{p.name}</h3>
            <p>{p.description}</p>
            <strong>${Number(p.price).toFixed(2)}</strong>
            <button onClick={() => checkout(p)}>Place order</button>
          </article>
        ))}
      </section>
      <div className="orders-head">
        <h2>Your orders</h2>
        <button onClick={refresh}>Refresh</button>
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
createRoot(document.getElementById("root")).render(<App />);
