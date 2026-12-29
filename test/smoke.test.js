// Smoke tests: start the real server and check the pages, SEO/AEO files and 404s.
// Run with: npm test   (Node 18+, no extra dependencies)
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const path = require("node:path");
const http = require("node:http");

const PORT = 3999;
const BASE = `http://127.0.0.1:${PORT}`;
let server;

before(async () => {
  server = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: { ...process.env, PORT: String(PORT), SMTP_HOST: "", SMTP_USER: "", SMTP_PASS: "" },
    stdio: "ignore"
  });
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(BASE + "/");
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error("Server did not start");
});

after(() => server && server.kill());

test("homepage loads", async () => {
  const res = await fetch(BASE + "/");
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /<link rel="canonical" href="https:\/\/digitalpierohio\.com\/" \/>/);
  assert.match(html, /<meta property="og:image"/);
});

test("JSON-LD is valid and matches the visible FAQ", async () => {
  const html = await (await fetch(BASE + "/")).text();
  const block = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(block, "JSON-LD block missing");
  const data = JSON.parse(block[1]);
  const types = data["@graph"].map((n) => n["@type"]);
  assert.deepEqual(types, ["WebSite", "ProfessionalService", "FAQPage"]);

  const business = data["@graph"][1];
  for (const url of business.sameAs || []) {
    assert.doesNotMatch(url, /YOUR-/, `placeholder sameAs: ${url}`);
  }

  const schemaQuestions = data["@graph"][2].mainEntity.map((q) => q.name);
  const pageQuestions = [...html.matchAll(/<summary>(.*?)<\/summary>/g)].map((m) => m[1]);
  assert.deepEqual(schemaQuestions, pageQuestions, "FAQ schema and visible FAQ differ");
});

test("robots.txt, sitemap.xml and llms.txt are served", async () => {
  const robots = await fetch(BASE + "/robots.txt");
  assert.equal(robots.status, 200);
  assert.match(await robots.text(), /Sitemap: https:\/\/digitalpierohio\.com\/sitemap\.xml/);

  const sitemap = await fetch(BASE + "/sitemap.xml");
  assert.equal(sitemap.status, 200);
  assert.match(sitemap.headers.get("content-type"), /xml/);
  assert.match(await sitemap.text(), /<loc>https:\/\/digitalpierohio\.com\/<\/loc>/);

  const llms = await fetch(BASE + "/llms.txt");
  assert.equal(llms.status, 200);
  assert.match(await llms.text(), /info@digitalpierohio\.com/);
});

test("images referenced in meta tags and schema exist", async () => {
  for (const p of ["/assets/logo-mark.png", "/assets/pier-circle.png"]) {
    const res = await fetch(BASE + p);
    assert.equal(res.status, 200, p);
  }
});

test("unknown pages return 404 with noindex", async () => {
  const res = await fetch(BASE + "/does-not-exist");
  assert.equal(res.status, 404);
  assert.match(await res.text(), /<meta name="robots" content="noindex" \/>/);
});

test("unknown API routes return JSON 404", async () => {
  const res = await fetch(BASE + "/api/nope");
  assert.equal(res.status, 404);
  assert.equal((await res.json()).ok, false);
});

// fetch() won't let us set the Host header, so use node:http for these.
function getWithHost(urlPath, host) {
  return new Promise((resolve, reject) => {
    http
      .get({ host: "127.0.0.1", port: PORT, path: urlPath, headers: { Host: host } }, (res) => {
        res.resume();
        resolve(res);
      })
      .on("error", reject);
  });
}

test("www redirects permanently to the main domain, keeping the path", async () => {
  const res = await getWithHost("/llms.txt?ref=test", "www.digitalpierohio.com");
  assert.equal(res.statusCode, 301);
  assert.equal(res.headers.location, "https://digitalpierohio.com/llms.txt?ref=test");
});

test("main domain is not redirected", async () => {
  const res = await getWithHost("/", "digitalpierohio.com");
  assert.equal(res.statusCode, 200);
});

test("contact form rejects empty submissions", async () => {
  const res = await fetch(BASE + "/api/contact", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}"
  });
  assert.equal(res.status, 400);
});
