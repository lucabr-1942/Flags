# Flags

A flag-learning app for Hannah's phone, served by GitHub Pages.

- Open it at https://lucabr-1942.github.io/Flags/ in Chrome, then use "Add to home screen".
- Progress is saved on the phone (Backup screen copies it out).

## Changing the flags or the facts

Everything about each flag lives in `build/`:

- `build/entries.js` – the list of flags, names and alternative names
- `build/content/*.js` – hint, what's on the flag, and the memory trick
- `build/lookalikes.js` – flags that are easy to mix up

After editing, rebuild the data and the offline file list:

```
npm i --prefix /tmp/build i18n-iso-countries world-atlas@2 topojson-client d3-geo d3-array flag-icons@7.7.0
node build/build.js
```

Flag images: [flag-icons](https://github.com/lipis/flag-icons) (MIT). Map data: [world-atlas](https://github.com/topojson/world-atlas) from Natural Earth (public domain).
