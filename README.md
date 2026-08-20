# RouteBoard

A browser soundboard that routes each audio file or direct audio link to a selected speaker or headset. It also includes live microphone monitoring, YouTube/YouTube Music link playback, local browser persistence, and portable board files.

## Browser support

Use current Chrome or Edge over HTTPS. Output-device routing depends on the Audio Output Devices API. The browser will request permission before exposing microphones and non-default speakers.

## Link sources

Choose **Add link** and paste either a direct audio URL (such as an MP3 or WAV file) or a YouTube/YouTube Music URL. Direct audio links use RouteBoard's per-source output selector. YouTube links play through the visible official embedded player and use the Windows system-default output device; browsers do not expose that embedded player's audio for RouteBoard to reroute.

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
