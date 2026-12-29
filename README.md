# Skylight Overhaul: family hub

One home screen for the whole family, running on your own server. It opens on a wall tablet, phones and laptops, switches between English and Gujarati with one tap, and shows new apps on its own when you start them in Docker.

This is the first version: the home screen, the language switch and app discovery. Family apps (calendar, home control, food, workouts, family tree) are separate containers that come next.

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

## Add an app

Put a few labels on its container. See [docs/adding-an-app.md](docs/adding-an-app.md).

## Change the words

Hub text lives in `hub/locales/en.json` and `hub/locales/gu.json`. Rebuild with `docker compose up -d --build` after a change. A test fails if a word is missing in either language.

## Security

- There is no sign-in yet. Anyone on the home network can open the hub and pick any profile, and hiding an app from a profile only tidies the screen. Do not forward the port on your router.
- The hub cannot control Docker. It reads container details through a proxy that refuses every change.

## Development

Needs Node 22 or later. There is nothing to install.

```sh
cd hub
npm test
```
