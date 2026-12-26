# SupaBird plugin for ONLYOFFICE

Turn text from a document into a social media draft or scheduled post in [SupaBird](https://supabird.io).
SupaBird is a paid app with a free trial; there is no free plan.

What the plugin does, how to set it up and what data it sends: [plugin/README.md](plugin/README.md).

## Layout

- `plugin/`: the plugin, as it goes into the marketplace. Plain JavaScript, no build step, no dependencies.
- `test/unit.test.js`: text handling and API errors against a mock (`npm test`).
- `test/editor.e2e.js`: the plugin inside a real Document Server, driven by headless Chromium, against the mock.

## Run the editor test

```sh
docker run -d --name ds -p 127.0.0.1:58223:80 -e JWT_ENABLED=false -e ALLOW_PRIVATE_IP_ADDRESS=true onlyoffice/documentserver
sh test/setup-container.sh ds
npm install && npx playwright install chromium
npm run test:editor
```

JWT is off only for this local test; keep it on for a real server.

MIT license.
