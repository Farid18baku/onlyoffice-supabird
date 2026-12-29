# SupaBird plugin for ONLYOFFICE

A side panel for the ONLYOFFICE document editor that hands text from a document to [SupaBird](https://supabird.io) as a
draft or a scheduled post. SupaBird is paid after a trial.

How to use it and what data it sends: [plugin/README.md](plugin/README.md).

## Layout

- `plugin/`: the plugin as it goes into the marketplace. Plain JavaScript, no build step, no dependencies.
- `test/unit.test.js`: text rules and the service's answers, against a mock (`npm test`).
- `test/editor.e2e.js`: the plugin in a real Document Server, driven by headless Chromium, against the mock.
- `test/captures.js` and `test/make-icons.js`: make the screenshots and the icon files.

## Run the editor test

```sh
docker run -d --name ds -p 127.0.0.1:58223:80 -e JWT_ENABLED=false -e ALLOW_PRIVATE_IP_ADDRESS=true onlyoffice/documentserver
sh test/setup-container.sh ds
npm install && npx playwright install chromium
npm run test:editor
```

JWT is off only for this local test; keep it on for a real server.

## License

MIT. What goes to the ONLYOFFICE marketplace is only the plugin's code, texts, screenshots and feather icon. The SupaBird
name, logo, service, API and API documentation are not part of it, and this license doesn't cover them.
