# Local Express SDK smoke test

This project uses `@oneminutelogs/express` through `file:..`.

```bash
npm install
npm test
```

To send real requests to a locally running backend:

```bash
OML_API_KEY="your-test-key" \
npm start
```

Then open `http://127.0.0.1:3100/users/42`. After the SDK's two-second batch
window, the backend's `sendLogs` console output will contain the payload.

Only `npm test` enables the in-memory capture used by assertions.

Run `npm install` again after rebuilding or changing the parent SDK so npm refreshes
the locally installed package copy.
