# Adding an app

The hub looks at Docker every few seconds. Any container with `hub.enable: "true"` gets a tile, usually within 15 seconds of starting. The hub itself never changes.

## An app that already exists

Add labels to the service in its compose file, then run `docker compose up -d`:

```yaml
    labels:
      hub.enable: "true"
      hub.name.en: Movies
      hub.name.gu: ફિલ્મો
      hub.icon: video
```

The app needs a published port. The hub opens it at the same server address the screen is already using, so it also works through a private network such as Tailscale.

Some apps refuse to be shown inside another page and stay blank. Add `hub.open: tab` to open those in their own tab.

## A new app

Copy `template-app`, then change its names, labels and port. It already has English and Gujarati word files, follows the hub's language button, and shows a card on the home screen.

## Labels

| Label | What it does |
| --- | --- |
| `hub.enable` | `"true"` shows the app. Required. |
| `hub.name.en`, `hub.name.gu` | Name in each language. |
| `hub.icon` | `app`, `calendar`, `home`, `workout`, `food`, `tree`, `energy`, `server`, `photo`, `video`, `music`, `note`, `star` or `globe`. |
| `hub.color` | Icon color, such as `"#C2410C"`. |
| `hub.order` | Smaller numbers come first. The default is 100. |
| `hub.profiles` | Who sees it, such as `mom,dad`. Leave it out for everyone. |
| `hub.port` | The port inside the container, when it publishes more than one. |
| `hub.url` | A full address to open instead of the published port. |
| `hub.open` | `tab` opens a new tab instead of inside the hub. |
| `hub.lang` | `"true"` if the app follows the language button. |
| `hub.widget` | Path to the app's home screen card, such as `/widget`. |
| `hub.id` | A fixed id. The default is the container name. |

## Language

With `hub.lang: "true"`, the hub opens the app with `?lang=en` or `?lang=gu`. When someone taps the button it sends the page this message:

```js
{ type: 'hub:lang', lang: 'gu' }
```

## Home screen card

The app must join the `family-hub` network, as `template-app/compose.yaml` does. Its widget path answers with up to five lines:

```json
{
  "lines": [
    { "text": { "en": "Rice", "gu": "ચોખા" }, "detail": { "en": "Low", "gu": "ઓછું" }, "tone": "warn" },
    { "text": "Typed by the family, shown as is" }
  ]
}
```

`tone` is `good`, `warn` or `bad`. The hub skips the card if the app does not answer within 2 seconds.
