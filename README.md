<div align="center">

# Notes

### One file. All your thoughts. Refined with AI.

A quiet, private space to write, organize, and improve your thoughts.

[Live app](https://notes.ideatinglabs.com) · [Run locally](#run-locally)

</div>

![Notes landing page](docs/screenshots/home.png)

## Simple by design

- **Just write** — a focused, borderless editor with automatic saving
- **Refine with AI** — press Enter to clean up a thought without changing its meaning
- **Stay organized** — daily notes, search, tasks, timestamps, and inline timers
- **Use your voice** — optional speech-to-text with AI refinement
- **Keep it yours** — drafts saved in your browser with no account required
- **Take it with you** — export notes as Markdown, PDF, or Word

<table>
  <tr>
    <td width="62%"><img src="docs/screenshots/editor.png" alt="Notes editor" /></td>
    <td width="38%"><img src="docs/screenshots/signup.png" alt="Notes sign-up" /></td>
  </tr>
</table>

## Built with

React · TypeScript · TipTap · Tailwind CSS · Cloudflare Workers + D1 · Better Auth · Resend

## Run locally

```bash
git clone <your-repository-url>
cd notes
npm install
cp .env.example .env.local
npm run dev
```

Open [the local preview](http://127.0.0.1:4174) and choose **Get started** to open the editor. For local sign-in testing, run `VITE_AUTH_ENABLED=true npm run dev`. The preview uses temporary D1 storage and prints test codes in the terminal.

For the local AI demo, set the server-only `OPENAI_API_KEY` in `.env.local` and run `npm run dev`. Write a short paragraph and press Enter to refine it. The preview accepts up to 20 model calls per run on loopback only.

## Check the project

```bash
npm run check
```

## Deploy

```bash
npm run deploy
```

Deploy the frontend and Worker together so the same origin serves the app and API. The default guest demo does not require Better Auth or Resend secrets. To enable email-code sign-in on the Worker:

1. For an existing Notes D1 database, apply the pending `0004_better_auth.sql` migration. For a new database, apply all migrations in `worker/migrations` in order.
2. Verify a sending domain in Resend and configure a sending address through the `NOTES_AUTH_FROM` deployment environment variable. Store `RESEND_API_KEY` and a random `BETTER_AUTH_SECRET` of at least 32 characters as Worker secrets.
3. Set `NOTES_AUTH_ENABLED=true` and `VITE_AUTH_ENABLED=true` in the build/deployment environment. Set the Worker’s `NOTES_AUTH_ORIGIN` binding to the canonical HTTPS origin if you deploy to a different domain.
4. Verify sign-in email delivery to a test address before inviting users.

New accounts start with their own cloud notes. Legacy cloud records remain in D1 and are not linked by email. Signing in does not grant hosted AI access.

---

<div align="center">
  Built by Amar.
</div>
