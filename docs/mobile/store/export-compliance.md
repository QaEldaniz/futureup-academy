# Export compliance (encryption) — App Store

## What the app uses
- HTTPS (TLS) to `https://futureup.az`, Sentry, Expo push, Cloudinary — through the operating system's
  networking stack (React Native → `NSURLSession` on iOS).
- Keychain via `expo-secure-store` (OS-provided storage of the sign-in tokens).
- No own or third-party crypto libraries, no end-to-end encryption, no VPN, no encrypted file formats,
  no proprietary algorithms.

## Classification
Encryption is used only for authentication and to protect data in transit with standard protocols, and
only through the operating system. The app's primary function is education, not information security.
This is the case Apple describes as **exempt**: no export documentation and no French declaration needed.

## Info.plist key
```xml
<key>ITSAppUsesNonExemptEncryption</key>
<false/>
```
Already set in `apps/mobile/app.config.ts`:
```ts
ios: { infoPlist: { ITSAppUsesNonExemptEncryption: false, … } }
```
With this key App Store Connect does **not** ask the encryption questions for each build; builds go to
TestFlight without the "Missing Compliance" stop.

## If App Store Connect still asks (e.g. key missing in a build)
| Question | Answer |
|---|---|
| Does your app use encryption? | **Yes** (HTTPS counts) |
| Does your app qualify for any of the exemptions provided in Category 5, Part 2 of the U.S. EAR? | **Yes** |
| Does your app implement any encryption algorithms that are proprietary or not accepted as standards? | **No** |
| Does your app implement any standard encryption algorithms instead of, or in addition to, using or accessing the encryption within Apple's operating system? | **No** |

Result: exempt, no documents to upload.

## Keep it true
If a future version adds its own cryptography (e.g. an E2E-encrypted chat, a bundled OpenSSL / libsodium,
encrypted offline lessons with a custom key), revisit this file before setting the key to `false`.

## Google Play
No encryption declaration is required in Play Console. (For distribution in some countries Google relies
on the developer's own compliance; nothing to file for a standard HTTPS app.)
