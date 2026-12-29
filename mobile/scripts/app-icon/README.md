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
| `app.icon/` | `ios.icon` | Icon Composer document: ink fill plus one layer, the cream mark as SVG. iOS renders default, dark, tinted and clear from it |
| `icon.png` | `icon` | Cream mark on ink, 1024×1024, RGB (no alpha) |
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

`app.icon` replaced the separate dark and tinted PNGs (#241). On iOS 26 the
tinted-light appearance sets a pale background behind the icon, so a white mark
on transparent disappeared. To check every appearance without a build:

```bash
ictool="/Applications/Xcode.app/Contents/Applications/Icon Composer.app/Contents/Executables/ictool"
for r in Default Dark TintedLight TintedDark ClearLight ClearDark; do
  "$ictool" ../../assets/app.icon --export-image --output-file /tmp/$r.png \
    --platform iOS --rendition $r --width 256 --height 256 --scale 1
done
```
