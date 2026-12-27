# SchemeSaathi

SchemeSaathi helps citizens discover Indian Central and State government welfare schemes, understand eligibility criteria, prepare documents, and find application guidance. The portal supports English, Hindi, and Marathi.

SchemeSaathi is an independent informational project. Check current eligibility, deadlines, and application instructions on the relevant official government portal.

## Features

- Search and filter the scheme directory by location, category, and beneficiary group.
- Use the personalised finder and review eligibility results rule by rule.
- Track documents with a scheme checklist and follow application guidance.
- Save schemes and view activity in the citizen dashboard.
- Use the optional Gemini powered assistant for scheme questions.
- Manage catalog entries through the admin dashboard.

## Getting started

Use a current Node.js release compatible with Vite 8 and TypeScript execution (Node.js 22.12 or newer), and npm or Bun.

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Set `PORT` to use a different port.

The bundled catalog supports local browsing without a Supabase database. Configure the services in `.env.local` for account features, email delivery, and the AI assistant as needed. Refer to [the environment template](.env.example) for variable names. Keep local credentials out of version control.

### Supabase

For persistent accounts and catalog management, create a Supabase project and configure the project URL, publishable key, and server service role key. In the Supabase SQL Editor, run migrations 001, 003, 004, and 005 from `supabase/migrations/` in order. Migration 002 is an optional verification script. The optional catalog sync loads the bundled records into Supabase:

```bash
npm run sync:supabase
```

The email OTP flow also requires the Gmail SMTP settings listed in `.env.example`. Set `GEMINI_API_KEY` to enable the assistant.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Express and the Vite development server |
| `npm run build` | Build the frontend into `dist/` |
| `npm run start` | Start the server using the current environment |
| `npm run lint` | Type check the project |
| `npm run sync:supabase` | Sync the local catalog to Supabase |
| `npm run import:schemes` | Import schemes using the configured source |
| `npm run localize:schemes` | Generate missing scheme translations |

For a production build, run `npm run build` and start with `NODE_ENV=production npm run start`.

## Project layout

```text
src/                 React application
  pages/             Citizen and admin screens
  components/        Shared interface components
  context/           Application state
  i18n/              Interface translations
  utils/             Eligibility and catalog helpers
server/              Express routes and services
server.ts            Server entry point
data/                Local catalog and translation cache
scripts/             Import, sync, and translation tools
supabase/            Database schema and migrations
design/              Design references
```

## Scheme translations

English is the source language for scheme content. Hindi and Marathi translations can be stored in `data/scheme-translations-cache.json` or the Supabase `scheme_translations` table. Interface labels are in `src/i18n/`.

With `GEMINI_API_KEY` configured, generate a small batch while the application is stopped:

```bash
npm run localize:schemes -- --language=both --offset=0 --limit=10
```

Use `--language=hi` or `--language=mr` for one language. Omit `--limit` to process the full catalog. Generation may incur provider charges; review eligibility conditions and application instructions against the English source.

## Data attribution

The bundled catalog contains 4,692 normalized records from 4,693 source entries. It is based on [Indian Government Schemes 2025](https://huggingface.co/datasets/lakshya2476/indian-government-schemes-2025) by SmartDuke Technologies, licensed under CC BY 4.0. Catalog links and eligibility information may be incomplete; confirm details with the relevant department.
