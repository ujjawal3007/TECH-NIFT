# Tech Nifty | Paper Trading

A full-stack paper-trading app for exploring Indian markets and practicing portfolio decisions with virtual funds. Built with React, Express, PostgreSQL, and Firebase Authentication. Orders are simulated only: the app is not connected to a broker and never places real trades.

**Cloud deployment is not included.** The app can be run and demonstrated locally without an Azure subscription, Firebase project, or PostgreSQL server. Hosted deployment requires those services and their configuration.

## Start the app

Use Node.js 20.19+ or 22.12+. From this directory:

```sh
npm ci
npm run dev
```

Open the local URL printed by the server (normally `http://127.0.0.1:5173`). No `.env` file is needed for this local demo: choose **Create an account** to create a localhost-only username and password. First-time users see a short setup screen; each account starts with its own ₹10,00,000 virtual balance. Local accounts are saved under `api/data/` on your computer.

The dashboard navigation opens separate Overview, Markets, Portfolio, Activity, and Learn views. On smaller screens, use the menu button in the top bar to open navigation.

To try optional Firebase sign-in or PostgreSQL storage, copy `.env.example` to `.env` and fill in the relevant settings. Firebase setup is described below; PostgreSQL storage requires a running PostgreSQL database and `DATABASE_URL`. Keep credentials out of source control.

For a production-style local run, use `npm run build` then `npm start`. Set `PORT` or `HOST` in the environment to change the address.

## Architecture

```mermaid
flowchart LR
  Browser[React dashboard] -->|Firebase ID token or local session token| API[Express API]
  API -->|When Firebase is configured| Auth[Firebase Admin verification]
  API --> Store[PostgreSQL hosted / JSON files local]
  API -->|Market chart requests| Market[Yahoo Finance]
```

The API is authoritative for account balances and order validation. Hosted PostgreSQL updates use transactions and row locks; local demo accounts use files on the current computer. Market data is provided by an upstream service, so availability and timing can vary.

## Engineering highlights

- Isolated accounts, persistent watchlists, learning progress, journal notes, and trade history.
- Server-side checks for tradable symbols, order quantities, available cash, and held shares.
- Firebase ID-token verification for hosted sign-in; localhost-only password accounts for the local demo.
- PostgreSQL transactions for consistent account updates, plus a local file-backed mode.
- Request IDs, structured logs that omit credentials and request bodies, security headers, and bounded HTTP timeouts.
- Automated API tests cover authentication, account isolation, persistence, invalid orders, concurrent updates, and PostgreSQL-backed behavior.

Run `npm run check` to run lint, tests, and the production frontend build. The repository's GitHub Actions workflow additionally exercises PostgreSQL 16 and builds the production Docker image when this project changes.

## Azure App Service (container)

The included `Dockerfile` builds the frontend and runs the API in one container. The production image **requires PostgreSQL** and will stop with a clear error if `DATABASE_URL` is missing; it cannot silently fall back to ephemeral container files. To build and smoke-test it locally:

```sh
docker build -t tandem-paper-trading --build-arg VITE_FIREBASE_API_KEY="..." --build-arg VITE_FIREBASE_AUTH_DOMAIN="..." --build-arg VITE_FIREBASE_PROJECT_ID="..." --build-arg VITE_FIREBASE_APP_ID="..." .
docker run --rm -p 8080:8080 -e DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/DATABASE?sslmode=require" -e FIREBASE_PROJECT_ID="..." -e FIREBASE_SERVICE_ACCOUNT_JSON="..." tandem-paper-trading
```

The production image requires a PostgreSQL connection and Firebase Admin credentials at startup. Supply both through environment variables; never bake secrets into the image. A local `npm run dev` demo is the simpler option when those hosted services are not configured.

Create an Azure Database for PostgreSQL Flexible Server and an Azure Container Registry, then publish the image to the registry. Configure App Service to use container port `8080`, enable HTTPS-only, and set `DATABASE_URL` as a protected app setting using the database's TLS-enabled connection string. Restrict the database firewall to the app's outbound addresses or use private networking. The app creates its account table on startup and uses PostgreSQL transactions/row locks for account updates, so multiple app instances share consistent balances and holdings. Set `PGPOOL_MAX` to an appropriate per-instance connection limit for the database tier.

Hosted sign-in requires Firebase: build the image with the four public `VITE_FIREBASE_*` build arguments from your Firebase web app, then set `FIREBASE_PROJECT_ID` and `FIREBASE_SERVICE_ACCOUNT_JSON` as protected App Service application settings (or configure Application Default Credentials). The image build fails if any public Firebase web setting is missing, and the server fails to start if its Firebase Admin credentials are missing. The service-account JSON is a secret—never put it in the image, source control, or a Docker build argument. Add the deployed site's hostname to Firebase Authentication's authorized domains. Hosted local username/password registration is disabled; users must sign in with Firebase.

Configure PostgreSQL backups, monitoring, and an appropriate retention policy before inviting users. Keep Firebase credentials and `DATABASE_URL` in App Service settings or Key Vault, use least-privilege credentials, and periodically rotate secrets. This remains a paper-trading app: it does not connect to a broker or place real orders. Deployment to Azure has not been performed by this setup.

## Local trader accounts

Username/password registration and sign-in work without Firebase and are restricted to the computer running the app. Passwords are stored as salted scrypt hashes, not plain text. Local paper accounts and trader records are saved under `api/data/`, which is excluded from Git. These local credentials are for a localhost demo and are not a hosted, multi-device identity service.

## Optional Google and phone sign-in

1. Create a Firebase project at [Firebase Console](https://console.firebase.google.com/) and add a **Web app**.
2. In **Authentication → Sign-in method**, enable **Email/Password**, **Google**, and **Phone**.
3. In **Authentication → Settings → Authorized domains**, add `localhost` and `127.0.0.1` if they are not already listed. Configure test phone numbers in the Firebase console before using SMS in development; real SMS may require billing.
4. Copy the web app's API key, auth domain, project ID, and app ID into the matching `VITE_FIREBASE_*` values in `.env`.
5. For backend token verification, create a Firebase service account and keep its JSON file **outside this repository**. Set `GOOGLE_APPLICATION_CREDENTIALS` to its absolute path and `FIREBASE_PROJECT_ID` to the project ID in `.env`.
6. Optionally customize the email address verification message in **Authentication → Templates**. Restart the server. Email/password signup sends Firebase's verification link; the app blocks unverified email accounts until the link is opened. Google and phone OTP sign-in are also available. Firebase-authenticated traders get a separate ₹10,00,000 paper account.

Never commit `.env` or service-account credentials. The sample `.env.example` contains variable names only.

## Features

- Login-first experience with local username/password signup, wrong-password feedback, and sign-out.
- Optional email/password signup with email verification, Google sign-in, SMS OTP, and password reset when Firebase is configured.
- Salted password hashes for local sign-in; Firebase ID tokens are verified by the backend.
- Separate persisted paper accounts, balances, holdings, and learning progress for each trader.
- Per-trader watchlists that are saved between sessions and can be edited from the markets table.
- Buy/sell simulation with server-side validation, persistent balances, average cost, holdings, and trade history.
- Optional trade journal notes, saved learning progress, and a confirmed practice-account reset.
- Four short interactive lessons about paper trading, orders, risk management, portfolio P&L, and journaling.
- Searchable watchlist of 14 NSE companies plus the view-only NIFTY 50 index, with Yahoo Finance charts and quote refreshes every 60 seconds for watched/held assets. Market data availability and timing depend on the upstream provider.
- Markets chart includes an educational SMA 20 trend comparison, RSI 14 momentum, recent five-candle price move, and recent-versus-prior volume summary. These historical indicators are not predictions or trade recommendations.
- Mobile-responsive dashboard and portfolio P&L.

## API

- `GET /api/health` — public backend health check.
- `GET /api/account` — authenticated trader's paper account.
- `POST /api/orders` — validates and records an authenticated paper order.
- `POST /api/auth/signup` — creates a localhost-only username/password trader account.
- `POST /api/auth/login` — signs in by username/email and password.
- `POST /api/account/reset` — resets the authenticated paper account to its starting balance.
- `GET`/`POST /api/lessons` — reads or saves completed lessons for the authenticated trader.
- `GET`/`PUT /api/watchlist` — reads or updates the authenticated trader's supported market symbols.
- `GET /api/market/chart/:symbol` — market chart data proxy.

Authenticated bearer tokens are required for all account, order, reset, and lesson endpoints. Local username/password authentication is accepted only from loopback requests; Firebase bearer tokens are verified when Firebase is configured.

Every API response includes an `X-Request-Id` header. Error responses include the same ID in their JSON body, and the backend emits structured JSON request logs with the method, route, status, and duration. Request logs intentionally omit query strings, request bodies, and authorization headers.

The HTTP server also bounds header-receive time, request-body receive time, keep-alive duration, header count, and requests per connection to reduce slow-client resource exhaustion.

For local development, per-user account JSON files and the password-hash registry are generated under `api/data/` and excluded from Git. Set `DATABASE_URL` locally to exercise PostgreSQL storage. Run `npm test` for signup/login, incorrect passwords, account isolation and persistence, journal notes, lesson progress, resets, concurrency, and order validation.
