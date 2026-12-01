# FinPilot

FinPilot is a personal finance dashboard for tracking income, expenses, budgets, recurring payments, and savings goals.

## Run locally

```bash
npm install
npm run dev
```

Open the local URL printed by Vite. To create and preview a production build:

```bash
npm run build
npm run preview
```

## Authentication

Sign-in and account creation use Firebase Authentication with email and password. In the Firebase Console, enable **Authentication → Sign-in method → Email/Password** and add the app's local and deployed domains under **Authentication → Settings → Authorized domains**.

The Firebase web app configuration is in `src/firebase.ts`. Firebase web API keys identify a client app; they are not service-account credentials. Do not add private keys, service-account files, or passwords to this repository.

## Transactions

Transactions are stored in this browser's local storage. CSV statements can be imported and exported. PhonePe and Google Pay SMS or notification text can also be pasted for a reviewable transaction preview. The web app does not read SMS, notifications, or GPay history automatically; copy or export the data yourself before importing it.

## Privacy

Authentication is handled by Firebase, but finance records are currently stored locally in the browser and are not synced to Firebase or isolated by account. Avoid using shared browsers for sensitive financial information.
