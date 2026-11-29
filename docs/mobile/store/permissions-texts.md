# Permission texts (iOS usage descriptions + Android)

Apple rejects vague purpose strings (Guideline 5.1.1(ii)): each text must say **what** the app uses the
permission for, ideally with an example. The texts below replace the current ones in
`apps/mobile/app.config.ts` (plugins `expo-image-picker`, `expo-local-authentication`) and add
localized versions.

## Which permissions the app asks for

| Permission | iOS key | When it is asked | Code |
|---|---|---|---|
| Camera | `NSCameraUsageDescription` | Student taps "Camera" in an assignment | `ImagePicker.requestCameraPermissionsAsync()` in `apps/mobile/src/app/assignment/[assignmentId].tsx` |
| Photo library (read) | `NSPhotoLibraryUsageDescription` | Student taps "Photo library" in an assignment | `ImagePicker.requestMediaLibraryPermissionsAsync()` (same file) |
| Face ID | `NSFaceIDUsageDescription` | Student turns on biometric unlock in Profile, and on unlock | `LocalAuthentication.authenticateAsync()` in `apps/mobile/src/lib/session.tsx` |
| Notifications | — (system dialog, no purpose string) | After the first completed lesson, after our own explanation dialog (`mPushAskTitle/Text`) | `maybeAskPushPermission()` in `apps/mobile/src/lib/push.ts` |
| Files | — (document picker needs no permission) | Student taps "File" | `DocumentPicker.getDocumentAsync()` |
| Microphone | **not requested** (`microphonePermission: false`) | — | `app.config.ts` |

Do **not** add `NSPhotoLibraryAddUsageDescription` (the app never saves to the library),
`NSMicrophoneUsageDescription`, `NSLocationWhenInUseUsageDescription` or `NSUserTrackingUsageDescription`.
The development build also contains `NSLocalNetworkUsageDescription` from `expo-dev-client`; it must not
be in the production build (it is not, when the production profile is built without the dev client — check
the `Info.plist` of the first production `.ipa`).

## English (base, goes into `app.config.ts`)

| Key | Text |
|---|---|
| `NSCameraUsageDescription` | FutureUp Academy uses the camera when you choose to take a photo of your work, for example a handwritten solution, and attach it to an assignment. |
| `NSPhotoLibraryUsageDescription` | FutureUp Academy opens your photo library when you choose an image, for example a screenshot of your work, to attach to an assignment. Only the image you select is uploaded. |
| `NSFaceIDUsageDescription` | FutureUp Academy uses Face ID, if you turn it on in Profile, to unlock your saved session on this phone. |
| `CFBundleDisplayName` | FutureUp |

## Azerbaijani — `apps/mobile/locales/az.json`

```json
{
  "CFBundleDisplayName": "FutureUp",
  "NSCameraUsageDescription": "FutureUp Academy kameradan yalnız siz işinizin şəklini, məsələn, əlyazma həllini çəkib tapşırığa əlavə etmək istədikdə istifadə edir.",
  "NSPhotoLibraryUsageDescription": "FutureUp Academy foto qalereyanı yalnız siz tapşırığa əlavə etmək üçün şəkil, məsələn, işinizin ekran görüntüsünü seçdikdə açır. Yalnız seçdiyiniz şəkil yüklənir.",
  "NSFaceIDUsageDescription": "FutureUp Academy Face ID-dən, onu Profildə aktivləşdirsəniz, bu telefonda saxlanılmış sessiyanı açmaq üçün istifadə edir."
}
```

## Russian — `apps/mobile/locales/ru.json`

```json
{
  "CFBundleDisplayName": "FutureUp",
  "NSCameraUsageDescription": "FutureUp Academy использует камеру, когда вы сами решаете сфотографировать работу, например решение от руки, и прикрепить её к заданию.",
  "NSPhotoLibraryUsageDescription": "FutureUp Academy открывает галерею, когда вы выбираете изображение для задания, например скриншот своей работы. Загружается только выбранное изображение.",
  "NSFaceIDUsageDescription": "FutureUp Academy использует Face ID, если вы включите его в профиле, чтобы разблокировать сохранённую сессию на этом телефоне."
}
```

## English — `apps/mobile/locales/en.json`

```json
{
  "CFBundleDisplayName": "FutureUp",
  "NSCameraUsageDescription": "FutureUp Academy uses the camera when you choose to take a photo of your work, for example a handwritten solution, and attach it to an assignment.",
  "NSPhotoLibraryUsageDescription": "FutureUp Academy opens your photo library when you choose an image, for example a screenshot of your work, to attach to an assignment. Only the image you select is uploaded.",
  "NSFaceIDUsageDescription": "FutureUp Academy uses Face ID, if you turn it on in Profile, to unlock your saved session on this phone."
}
```

## Wiring in `apps/mobile/app.config.ts` (for the app developer)

```ts
// top level of the returned config
locales: {
  az: './locales/az.json',
  ru: './locales/ru.json',
  en: './locales/en.json',
},
plugins: [
  // …
  ['expo-local-authentication', {
    faceIDPermission: 'FutureUp Academy uses Face ID, if you turn it on in Profile, to unlock your saved session on this phone.',
  }],
  ['expo-image-picker', {
    photosPermission: 'FutureUp Academy opens your photo library when you choose an image, for example a screenshot of your work, to attach to an assignment. Only the image you select is uploaded.',
    cameraPermission: 'FutureUp Academy uses the camera when you choose to take a photo of your work, for example a handwritten solution, and attach it to an assignment.',
    microphonePermission: false,
  }],
],
```

`ios.infoPlist` already has `CFBundleLocalizations: ['az', 'ru', 'en']` and
`CFBundleAllowMixedLocalizations: true`, so iOS shows the strings in the phone's language.
`CFBundleDisplayName` "FutureUp" keeps the home-screen label short (≤ 12 characters are shown in full);
drop it from the files if the full "FutureUp Academy" should be used and is not truncated.

## Android

- Camera: `expo-image-picker` adds `android.permission.CAMERA`; the system dialog has no custom text. The
  in-app texts `mCameraPermission` / `mPhotosPermission` (packages/shared/i18n/mobile.ts) explain a denial.
- Photos: Android 13+ uses the system Photo Picker — no `READ_MEDIA_IMAGES` needed (see
  `data-safety-googleplay.md`).
- Notifications: Android 13+ asks `POST_NOTIFICATIONS`; the app shows its own explanation first
  (`mPushAskTitle` / `mPushAskText`).
- Biometrics: `USE_BIOMETRIC` / `USE_FINGERPRINT` (normal permissions, no dialog).
