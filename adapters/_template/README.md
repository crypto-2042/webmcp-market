# Adapter starter template

Use this template for one site origin. From the repository root, copy the directory and choose a unique ID.

```bash
cp -R adapters/_template adapters/my-site
```

1. Edit [adapter.json](adapter.json). Replace the example ID, name, author, origin and version. Use a lowercase ID such as `my-site` and an exact HTTP or HTTPS origin without a path or trailing slash.
2. Declare all five capabilities. Keep only the tools you need. Give each a name, description and object input schema. Mark read-only tools explicitly and flag consequential actions. Use a path template such as `/items/:id` to limit page scope.
3. Bind each tool to a callback in [index.js](index.js) using `toolManager.registerTool({ name, execute })`. Keep metadata in the manifest. Validate arguments and handle cancellation in the callback.
4. Run `pnpm build` and `pnpm preview`. The build skips directories starting with an underscore or dot. Find your package at `.generated/adapters/<adapterId>/<version>/package.json`.

To pack one adapter separately, use a new output file.

```bash
out="$(mktemp -d)/package.json"
pnpm adapter:pack adapters/my-site/adapter.json adapters/my-site/index.js "$out"
```

Verify the package on the target site before submitting it. Only the packaged JSON and reviewed catalog records belong in `content/`. Keep the example origin and sample data out of the public catalog. See the [authoring guide](../../docs/adapter-authoring.md).
