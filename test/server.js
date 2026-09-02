const express = require("express");
const { withOneMinuteLogs } = require("@oneminutelogs/express");

const capturedBatches = [];

// Automated tests opt into capture mode. Normal `npm start` sends to the backend.
if (process.env.OML_CAPTURE_LOGS === "true") {
  global.fetch = async (_url, options = {}) => {
    capturedBatches.push(JSON.parse(options.body));
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
}

const app = express();
app.use(
  withOneMinuteLogs({
    apiKey: 'OML_f7571deca1e8493da32700116d7fabfd_5eQN6N-vKc-vYwn19K4oPafTE0S7RmBEcNCiWWVF-Ms',
    projectName: "OneMinute Logs",
    environment: "test",
  }),
);

app.get("/health", (_req, res) => res.json({ ok: true }));

app.get("/users/:id", (req, res) => {
  req.logger.info({
    message: "User loaded",
    eventName: "user.loaded",
    attributes: { "user.id": req.params.id },
  });
  res.json({ id: req.params.id });
});

app.get("/bad-request", (_req, res) =>
  res.status(400).json({ error: "bad request" }),
);
app.get("/server-error", (_req, res) =>
  res.status(500).json({ error: "server error" }),
);

app.get("/slow", (_req, res) => {
  setTimeout(() => {
    if (!res.destroyed) res.json({ finished: true });
  }, 500);
});

app.get("/__captured", (_req, res) => res.json(capturedBatches));

module.exports = { app, capturedBatches };

if (require.main === module) {
  app.listen(3100, () => {
    console.log("Local SDK test app: http://localhost:3100");
  });
}
