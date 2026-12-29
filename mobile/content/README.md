# Website content

Words and images for the marketing pages of https://shoptrove.app live in
[`site.json`](site.json). Edit it on github.com: open the file, click the pencil,
change the text, and click **Commit changes**. Vercel rebuilds and publishes the
site in about two minutes.

## Rules for editing `site.json`
- Keep the quotes and commas. Text goes between `"double quotes"`; use `'` inside
  text, or write `\"` for a double quote. GitHub shows a red mark if the file breaks,
  and Vercel keeps the old site live if a build fails.
- `\n` in a headline is a line break.
- Links (`href`) are paths on the site, such as `/sign-up`, `/sign-in`, `/faq`.

## Images
1. Upload the file to [`mobile/public/site/`](../public/site) (Add file → Upload files).
2. Reference it in `site.json` as `"/site/<file name>"`.

Where images appear:
- `home.heroImage`: the phone screen in the hero (an app screenshot, 390×844).
- `home.gallery`: a list of photos for the image wall, for example
  `["/site/look-1.jpg", "/site/look-2.jpg"]`. Portrait (4:5) works best. While the
  list is empty, the wall shows live pieces from the catalog.
- `features.sections[].image`: the phone screens on the Features page.
- `about.team`: people, for example
  `[{ "name": "Your Name", "role": "Founder", "bio": "…", "photo": "/site/your-photo.jpg", "link": "https://…" }]`.
  The team section stays hidden while the list is empty.
- `site.shareImage`: the picture shown in link previews.

## Not in this file
- Privacy policy and terms: `mobile/app/privacy-policy.tsx` and `mobile/app/terms.tsx`.
  The app and the website both render those files, so there is one copy of each.
- The signed-in app (feed, Boards, messages) is the same code as the iPhone app.
