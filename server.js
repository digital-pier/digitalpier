const express = require("express");
const path = require("path");
const nodemailer = require("nodemailer");

const app = express();
const PORT = process.env.PORT || 3000;
const recentRequests = new Map();
const MAX_REQUESTS_PER_HOUR = 6;
const ONE_HOUR_MS = 60 * 60 * 1000;

app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.set("trust proxy", 1);

// Send www.digitalpierohio.com to the main domain so search engines see one site.
// Hostinger's redirect tool can't do this for a Node.js app.
app.use((req, res, next) => {
  if (req.hostname && req.hostname.startsWith("www.")) {
    return res.redirect(301, `https://${req.hostname.slice(4)}${req.originalUrl}`);
  }
  next();
});

app.use(express.static(path.join(__dirname, "public")));

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

const REQUIRED_SMTP_VARS = [
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_USER",
  "SMTP_PASS",
  "CONTACT_TO_EMAIL",
  "CONTACT_FROM_EMAIL"
];

// Returns the list of SMTP/contact env vars that are not set.
// Used only for logging and request-time guarding — never throws.
function missingSmtpConfig() {
  return REQUIRED_SMTP_VARS.filter((key) => !process.env[key]);
}

function isRateLimited(ip) {
  const now = Date.now();
  const history = recentRequests.get(ip) || [];
  const freshHistory = history.filter((timestamp) => now - timestamp < ONE_HOUR_MS);

  freshHistory.push(now);
  recentRequests.set(ip, freshHistory);

  return freshHistory.length > MAX_REQUESTS_PER_HOUR;
}

async function sendContactEmail({ name, email, phone, service, message }) {
  const {
    SMTP_HOST,
    SMTP_PORT,
    SMTP_USER,
    SMTP_PASS,
    CONTACT_TO_EMAIL,
    CONTACT_FROM_EMAIL
  } = process.env;

  const transporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port: Number(SMTP_PORT),
    secure: Number(SMTP_PORT) === 465,
    auth: {
      user: SMTP_USER,
      pass: SMTP_PASS
    }
  });

  const subject = `New Digital Pier lead: ${name}`;
  const text = [
    `Name: ${name}`,
    `Email: ${email}`,
    `Phone: ${phone || "Not provided"}`,
    `Service: ${service}`,
    "",
    "Message:",
    message
  ].join("\n");

  await transporter.sendMail({
    to: CONTACT_TO_EMAIL,
    from: CONTACT_FROM_EMAIL,
    replyTo: email,
    subject,
    text
  });
}

app.post("/api/contact", async (req, res) => {
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  if (isRateLimited(ip)) {
    return res.status(429).json({
      ok: false,
      message: "Too many requests. Please try again in about an hour."
    });
  }

  const name = String(req.body.name || "").trim();
  const email = String(req.body.email || "").trim();
  const phone = String(req.body.phone || "").trim();
  const service = String(req.body.service || "").trim();
  const message = String(req.body.message || "").trim();
  const companyWebsite = String(req.body.companyWebsite || "").trim();

  if (companyWebsite) {
    return res.status(200).json({ ok: true });
  }

  if (!name || !email || !service || !message) {
    return res.status(400).json({
      ok: false,
      message: "Please fill out all required fields."
    });
  }

  if (!isValidEmail(email)) {
    return res.status(400).json({
      ok: false,
      message: "Please enter a valid email address."
    });
  }

  const missing = missingSmtpConfig();
  if (missing.length) {
    console.warn(
      `Contact form not sent: SMTP not configured (missing ${missing.join(", ")}).`
    );
    return res.status(500).json({
      ok: false,
      message: "Email is temporarily unavailable. Please email info@digitalpierohio.com."
    });
  }

  try {
    await sendContactEmail({ name, email, phone, service, message });
    return res.status(200).json({
      ok: true,
      message: "Message sent. We will get back to you shortly."
    });
  } catch (error) {
    console.error("Contact form send failed:", error.message);
    return res.status(500).json({
      ok: false,
      message: "Unable to send right now. Please email info@digitalpierohio.com."
    });
  }
});

// Anything not served above is a real 404, so search engines don't index
// stray URLs as copies of the homepage. express.static already serves "/".
const NOT_FOUND_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="robots" content="noindex" />
    <title>Page not found | Digital Pier</title>
    <link rel="icon" type="image/svg+xml" href="/assets/logo-mark.svg" />
    <link rel="stylesheet" href="/styles.css" />
  </head>
  <body>
    <main class="section" style="min-height: 60vh; text-align: center">
      <h1>Page not found</h1>
      <p>That page doesn’t exist. It may have moved, or the link may be mistyped.</p>
      <p><a class="btn btn-primary" href="/">Go to the homepage</a></p>
    </main>
  </body>
</html>`;

app.use((req, res) => {
  if (req.path.startsWith("/api/")) {
    return res.status(404).json({ ok: false, message: "Not found." });
  }
  res.status(404).type("html").send(NOT_FOUND_HTML);
});

const missingSmtpAtBoot = missingSmtpConfig();
if (missingSmtpAtBoot.length) {
  console.warn(
    `[startup] SMTP not fully configured (missing ${missingSmtpAtBoot.join(", ")}). ` +
      "The site will still start and serve pages; the contact form will return an error until these are set."
  );
}

app.listen(PORT, () => {
  console.log(`Digital Pier site running on port ${PORT}`);
  console.log(
    missingSmtpConfig().length
      ? "[startup] Contact form: DISABLED (SMTP env vars missing)"
      : "[startup] Contact form: ENABLED"
  );
});
