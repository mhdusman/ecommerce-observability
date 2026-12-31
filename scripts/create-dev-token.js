const fs = require("fs");
const path = require("path");
const { createHmac } = require("crypto");
const secret =
  process.env.JWT_SECRET ||
  fs
    .readFileSync(
      process.env.JWT_SECRET_FILE ||
        path.join(__dirname, "../secrets/jwt_secret.txt"),
      "utf8",
    )
    .trim();
if (secret.length < 32 || secret.startsWith("LOCAL_ONLY"))
  throw new Error(
    "Run ./scripts/setup-local.sh first to generate a local JWT secret",
  );
const [sub = "demo-user", role = "customer"] = process.argv.slice(2);
if (!["customer", "admin"].includes(role))
  throw new Error("role must be customer or admin");
const now = Math.floor(Date.now() / 1000);
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const input = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub, role, iss: "ecommerce-platform", aud: "ecommerce-api", iat: now, exp: now + 3600 })}`;
const signature = createHmac("sha256", secret)
  .update(input)
  .digest("base64url");
console.log(`${input}.${signature}`);
