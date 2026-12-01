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

Transactions are stored in this browser's local storage. CSV statements can be imported and exported, and PhonePe/Google Pay text can be pasted for a reviewable preview.

### Android notification companion

The optional Android app in `android/` imports **new** payment notifications from Google Pay India and PhonePe after notification access is explicitly enabled. It cannot retrieve old transaction history, read SMS, initiate payments, or access UPI PINs/OTPs. The Android app requires a one-time sign-in with the same FinPilot email/password.

In the website, open **Settings → PhonePe / Google Pay sync → Connect phone** for the setup steps. On Android, **Open Android companion** launches the companion if it is installed.

To configure it:

1. In Firebase Console, create a Cloud Firestore database and register an Android app with package ID `com.sahil902465.finpilot`.
2. Download that app's `google-services.json` to `android/app/google-services.json`. It is ignored by Git; do not commit it.
3. Publish the per-user Firestore rules from the repository root with `npx --yes firebase-tools deploy --only firestore:rules --project finpilot-558c1`. Sign in to Firebase CLI when prompted.
4. Open the `android/` folder in Android Studio, build and install the app. Sign in, then enable **FinPilot Phone transaction notifications** in Android's Notification access settings.
5. Keep transaction notifications enabled in Google Pay/PhonePe. Only parsed amount, date, merchant/category, type, and source are sent to `users/{uid}/phoneTransactions`; raw notification text is not stored. The website listens only to the signed-in user's documents.

The Android project requires Android Studio, JDK 17+, and Android SDK 35. This repository does not include `google-services.json`.

## Privacy

Budgets, goals, and profile preferences remain in browser local storage. Only transactions parsed by the Android companion are synced to Firestore, protected by `firestore.rules` so each account can read and write only its own records. FinPilot does not connect to a bank or ask for payment credentials.
