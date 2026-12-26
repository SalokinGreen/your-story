# Developing Endless Adventure

Use Node.js 20.9 or newer (CI builds on 22) and npm. From a fresh checkout run

```sh
git clone https://github.com/SalokinGreen/your-story.git
cd your-story
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000). The install script patches the dice physics worker. Keep the lockfile when reinstalling.

## First story

Open API Keys Settings and add an OpenRouter key for the default GM, DeepSeek V4 Flash. Provider usage is billed to your key. You can browse the library, open setup and run unit tests without a key. Choose **Play Now** for a freeform story or **Library** for a starter.

The browser stores keys locally and saves stories in IndexedDB. Use the same browser profile and origin to return to a save. Export important stories before clearing site data. No Supabase project or database initialization is required.

## Optional configuration

A local web checkout needs no environment file. If you change public configuration in `.env.local`, restart Next.js. Keep provider secrets out of public variables.

- `NEXT_PUBLIC_SITE_URL` sets the `HTTP-Referer` sent to OpenRouter.
- `NEXT_PUBLIC_SYNC_API_URL` enables [optional sync](../sync-worker/README.md).
- `NEXT_PUBLIC_STANDALONE` selects the standalone build path. Leave it unset for normal web development.

See [Testing](testing.md) for verification and paid model evaluations. Production builds need access to Google Fonts. Run `npm run build` and then `npm run start` to check a production build locally.
