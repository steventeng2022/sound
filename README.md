# RouteBoard

A browser soundboard that routes each audio file to a selected speaker or headset. It also includes live microphone monitoring, local browser persistence, and portable board files.

## Browser support

Use current Chrome or Edge over HTTPS. Output-device routing depends on the Audio Output Devices API. The browser will request permission before exposing microphones and non-default speakers.

## Development

```bash
npm install
npm run dev
```

## Production

```bash
npm run build
```

Deploy the generated `dist` directory. Files selected by the user remain in their browser and are not uploaded.

For Cloudflare Workers Builds, use `npm run build` as the build command and `npx wrangler deploy` as the deploy command. The included `wrangler.jsonc` serves `dist` as a single-page application.
