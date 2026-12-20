# App icon

`render.mjs` builds every app icon PNG from the exact `TroveMark` path
(`MARK_SMALL_PATH` in `src/components/markPaths.ts`) and the colors in
`src/lib/theme.ts`. Nothing is drawn by hand.

```bash
cd mobile/scripts/app-icon
npm install
npm run render
```

It writes to `mobile/assets/`:

| File | Used by | Contents |
| --- | --- | --- |
| `icon.png` | `icon`, `ios.icon.light` | Cream mark on ink, 1024×1024, RGB (no alpha) |
| `icon-dark.png` | `ios.icon.dark` (iOS 18) | Cream mark on transparent; iOS adds the dark background |
| `icon-tinted.png` | `ios.icon.tinted` (iOS 18) | White mark on transparent; iOS tints it |
| `android-icon-foreground.png` | `android.adaptiveIcon.foregroundImage` | Cream mark inside the adaptive safe zone |
| `android-icon-monochrome.png` | `android.adaptiveIcon.monochromeImage` | White mark for Android 13+ themed icons |

The ink background matches the native splash (`expo-splash-screen` in
`app.json`) and `android.adaptiveIcon.backgroundColor`, so opening the app
reads as one continuous moment. Expo generates every smaller size at build
time, so a new icon only shows up after the next EAS build.

The mark is the smoothed drawing because it is about 35pt tall on the home
screen, and `TroveMark` switches to that drawing below 64pt. It fills 58% of
the iOS canvas, which keeps it inside Apple's icon grid circle, and 40% of the
Android foreground, which keeps it inside the 66/108 safe zone.
