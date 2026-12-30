# Skylight Overhaul: family hub

One home screen for the whole family, running on your own server. It opens on a wall tablet, phones and laptops, switches between English and Gujarati with one tap, and shows new apps on its own when you start them in Docker.

It has the home screen, the language switch, app discovery and the family calendar. The other family apps (home control, food, workouts, family tree) come next, each in its own container.

## Start it

You need Docker with Compose on the server.

```sh
git clone https://github.com/Jaydev-Bhakta/Skylight-overhaul.git
cd Skylight-overhaul
docker compose up -d --build
```

Open `http://<server name or address>:8080` from any device on the home network. If port 8080 is taken, put `HUB_PORT=8090` (or any free port) in a file named `.env` and run the command again.

### On ZimaOS

ZimaOS keeps its system folders read-only and only lets the administrator write to `/DATA`, so the commands are a little different. In a terminal on the server:

```sh
sudo git clone https://github.com/Jaydev-Bhakta/Skylight-overhaul.git /DATA/AppData/skylight-hub
cd /DATA/AppData/skylight-hub
sudo env DOCKER_CONFIG=/DATA/.docker docker compose up -d --build
```

Put `sudo env DOCKER_CONFIG=/DATA/.docker` in front of every other `docker` command on this page, and `sudo` in front of `cp`. If it says the port is already allocated, pick another one and run the last command again:

```sh
echo "HUB_PORT=8090" | sudo tee .env
```

### Try the sample app

To see an app appear by itself, start the sample and watch the home screen:

```sh
cd template-app
docker compose up -d --build
```

Remove it with `docker compose down`.

## Set up the family

```sh
cp config/family.example.json config/family.json
```

Edit the names, colors and starting language, then run `docker compose restart hub`. After that, the hub remembers the last language each person picked. Set `gujaratiDigits` to `false` to keep 0-9 while in Gujarati.

`config/family.json` and `.env` are ignored by git, because this repository is public. Keep family details and home network settings in those two files only.

## Family calendar

The calendar starts with the hub and has its own tile and home screen card. Tap a day to see it, and tap **Add event** to add to it. Events can last several days, repeat, belong to one or more people, and have a title in both languages.

- **Google and Apple calendars:** tap **Google and Apple calendars** and follow the steps there for each calendar. Their events show here read-only and update every 15 minutes. Anyone who has a calendar's link can see that calendar, so paste links only on that screen. They stay on the server and are never shown again.
- **Event types:** bills, trips, doctor visits and more are recognized from the title, on the server itself. Doctor visits are also recognized from the place and notes; notes from Google and Apple are never shown on the page. Birthdays from Google and Apple are left out, and so are events whose title starts with "Bill:". If one is wrong, tap the event and pick another type. For a Google or Apple event, the choice is remembered for every event with that title. Each type has its own color, and a small dot shows whose event it is. The words it looks for are in `calendar/src/types.js`, and the colors are at the top of `calendar/public/calendar.js`.
- **Who an event is for:** a Google or Apple event starts with the people chosen for its calendar. Tap it to move it to someone else. The change stays in this calendar, and Google and Apple are not changed.
- **Port:** it uses port 8102. If that is taken, put `CALENDAR_PORT=8103` (or any free port) in `.env`.
- **Time zone:** the home screen card uses the time zone of the first device that adds an event. To set it yourself, put a line such as `FAMILY_TIMEZONE=America/Chicago` in `.env`.
- **Back up:** events added here are kept on the server in one file. This copies it to the current folder, where git ignores it. Connected calendars are not in it:

  ```sh
  docker compose cp calendar:/data/calendar.json calendar-backup.json
  ```

After changing `.env`, run `docker compose up -d`.

## Add an app

Put a few labels on its container. See [docs/adding-an-app.md](docs/adding-an-app.md).

## Change the words

Hub text lives in `hub/locales/en.json` and `hub/locales/gu.json`, and calendar text in `calendar/locales`. Rebuild with `docker compose up -d --build` after a change. A test fails if a word is missing in either language.

## Security

- There is no sign-in yet. Anyone on the home network can open the hub, pick any profile and change the calendar, and hiding an app from a profile only tidies the screen. Do not forward the port on your router.
- The hub cannot control Docker. It reads container details through a proxy that refuses every change.

## Development

Needs Node 22 or later. Only the calendar has something to install.

```sh
(cd hub && npm test)
(cd calendar && npm ci && npm test)
```
