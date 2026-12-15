# Shelv

Shelv is an iPhone app for checking skincare products. Scan a barcode or search by name to see what the label says, how it relates to your preferences and what remains uncertain.

## Product direction

- **Check** a product by scanning or searching, then review supported product facts and, where enough context exists, a personal next step. When evidence is missing, Shelv should say so and offer a useful way forward.
- **Shelf** is intended to bring saved products, products in use and clearable recent activity together.
- **Settings** provides a place for personal context, privacy and account controls. The goal is to let people get started without forced signup.

These goals guide development. Shelv offers cosmetic guidance and makes no diagnosis. A barcode can identify a product without confirming its formula. The app should flag uncertainty and avoid universal ratings. Photo-only recognition remains experimental.

## What works today

A separate offline iPhone build has demonstrated a barcode scan, a product detail screen and a recent check on a physical device. Its small private test collection is outside this repository. This result does not establish broad catalog coverage, personalized scores or App Store readiness.

## What is in the repository

The mobile app uses Expo, React Native, TypeScript and Expo Router. Supabase provides the database, authentication, private storage and server functions for the remote paths. Mock mode is the default for ordinary development. Local source and fixtures do not by themselves prove hosted or physical-device behavior.

The main branch has a separate `scanner-release` candidate that uses remote services and the existing authenticated entry flow. It requires explicit configuration and does not deploy or activate a backend. Ordinary remote staging and production routing retain legacy managed access. See [scanner release routing](docs/SCANNER_RELEASE_ROUTING.md) and [environment setup](docs/ENVIRONMENT.md) before changing modes.

The scanner work in [PR 196](https://github.com/KanujVerma/shelv/pull/196) and its dependent [PR 198](https://github.com/KanujVerma/shelv/pull/198) is unmerged. The separate [coverage benchmark PR 162](https://github.com/KanujVerma/shelv/pull/162) is also unmerged and does not establish broad product coverage. Check their current state before relying on them.

The earlier [concierge portal](apps/portal/README.md) and managed skincare work are parked. The free scanner has no billing dependency.

## Local setup

Prerequisites are Node.js 22.23.0 or newer, npm 10 or newer, and an iOS Simulator with Xcode or a compatible Expo Go installation.

```sh
git clone https://github.com/KanujVerma/shelv.git
cd shelv
npm ci
test -e .env.local || cp .env.example .env.local
npx expo start --go
```

Keep the default mock configuration for ordinary UI work. Copy the template only if you do not already have a local environment file. Expo public variables are included in the client bundle. Keep service-role, model-provider and payment secrets on the server. The [environment guide](docs/ENVIRONMENT.md) explains local Supabase and trusted-server configuration.

For a disposable local Supabase stack, use the repository's documented start, migration reset and database test procedure. A reset destroys local data. Never reset a hosted database as part of a local check. Hosted changes and releases require their own authorization and acceptance.

## Verification and release

Run these checks before merging substantial app changes.

```sh
npm test
npx tsc --noEmit
npm run typecheck:tests
EXPO_NO_TELEMETRY=1 npx expo export -p web
```

Mobile changes also need applicable iOS validation. Database, Auth, RLS and backend changes need the local migration, database and integration checks in [AGENTS.md](AGENTS.md). A build or a passing test suite does not establish a signed iPhone release, real-world product coverage or customer acceptance. Use the [safety and privacy guide](docs/SAFETY_PRIVACY.md) when evaluating a release. Older [roadmap](docs/ROADMAP.md) entries describe previous milestones.

## Contributing

Start with [AGENTS.md](AGENTS.md), [ownership](docs/OWNERSHIP.md) and the [architecture](docs/ARCHITECTURE.md). Check current source, Git and release evidence before relying on historical documentation. Preserve private photos and personal context, keep customer session replay disabled, and avoid putting sensitive skin or ingredient text in analytics. The [brand guide](docs/BRANDING.md) covers the Shelv name and artwork.
