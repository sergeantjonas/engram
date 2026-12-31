# nginx for engram

Two vhosts, both committed as **plain HTTP**. That is deliberate and not an
oversight: a vhost naming a certificate that has not been issued yet makes
`nginx -t` fail, which blocks the reload that has to happen before certbot can
issue anything.

`scripts/deploy.sh` copies these to `/srv/engram/deploy/nginx/` on the box. It
does **not** install them — nginx and systemd are left alone by the deploy on
purpose, so a routine deploy can never break the ingress for the other tenant
on the same machine.

## First install

`http2 on;` needs nginx 1.25.1 or later; an older one refuses the file.

Run on the box, once:

```sh
sudo cp /srv/engram/deploy/nginx/engram.vyoh.gg.conf \
        /srv/engram/deploy/nginx/api.engram.vyoh.gg.conf \
        /etc/nginx/sites-available/
sudo ln -s /etc/nginx/sites-available/engram.vyoh.gg.conf /etc/nginx/sites-enabled/
sudo ln -s /etc/nginx/sites-available/api.engram.vyoh.gg.conf /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

Then the certificate, one covering both names:

```sh
sudo certbot --nginx -d engram.vyoh.gg -d api.engram.vyoh.gg
```

Renewal is the bundled `certbot.timer`. There is no cron to add.

## After certbot, never `cp` over these again

Certbot **rewrites the installed files in place** — it adds the `listen 443
ssl` block, the certificate paths and the `:80` redirect. The copies in this
repo stay plain HTTP by the rule above, so copying one over an installed file
silently drops TLS and the site keeps answering, on port 80, with no warning.

To change a vhost after the first certificate: edit the installed file under
`/etc/nginx/sites-available/` directly, or copy and re-run certbot.

## Compression, in the files installed before it

The vhosts carry the gzip lines since 2026-12-29. Files that certbot already
rewrote do not get them from a deploy, so they go in by hand, once.

1. Keep a copy, in case the edit goes wrong. nginx does not read
   `sites-available` itself:

   ```sh
   cd /etc/nginx/sites-available
   sudo cp -p engram.vyoh.gg.conf engram.vyoh.gg.conf.before-gzip
   sudo cp -p api.engram.vyoh.gg.conf api.engram.vyoh.gg.conf.before-gzip
   ```

2. In both files, in the `server` block that has `listen 443 ssl`, under the
   `error_log` line. In `engram.vyoh.gg.conf`:

   ```nginx
       gzip on;
       gzip_vary on;
       gzip_comp_level 5;
       gzip_min_length 1024;
       gzip_types text/javascript application/javascript text/css;
   ```

   In `api.engram.vyoh.gg.conf` the same, with another last line:

   ```nginx
       gzip on;
       gzip_vary on;
       gzip_comp_level 5;
       gzip_min_length 1024;
       gzip_types application/json text/csv;
   ```

3. `sudo nginx -t && sudo systemctl reload nginx`. A reload drops no request.

Check, from anywhere. Each prints `content-encoding: gzip`, and printed nothing
before:

```sh
curl -s -o /dev/null -D - --compressed https://api.engram.vyoh.gg/titles | grep -i content-encoding
curl -s -o /dev/null -D - --compressed "https://engram.vyoh.gg$(curl -s https://engram.vyoh.gg/ | grep -o '/assets/index-[^"]*\.js' | head -1)" | grep -i content-encoding
```

Then remove the two copies. An old one put back later would silently drop
whatever certbot changed since.

Undo: take the five lines out of both files again, then step 3.

Measured on a local nginx 1.26 with the built page and made-up data: the main
script went from 433 to 140 kB, the stylesheet from 37 to 8, `/titles` from 34
to 6 and `/history` from 276 to 63. The contents were the same byte for byte.
A webhook, what is playing now, a 3 MB library walk and a `304` answered as
before. The export arrives whole, but its first bytes come later: nginx fills
a buffer before it sends compressed data on. Fonts and answers under 1 kB stay as they are.

## The old paths, in the file installed before 2026-12-29

The API answers under `/api` alone. The installed `api.engram.vyoh.gg.conf` gets
that in front of what its callers still ask for, by hand and once, and **before**
an image without the old paths goes live. Images from before that answer on both,
so the entry can be there first.

1. `sudo cp -p /etc/nginx/sites-available/api.engram.vyoh.gg.conf{,.before-api}`
2. In the `server` block that has `listen 443 ssl`, replace both `location` blocks
   with the six of the file in this folder. Leave what certbot wrote.
3. `sudo nginx -t && sudo systemctl reload nginx`. A reload drops no request.

Check, on the box. An image that still has the old paths answers `200` with either
entry, so look at what the API was asked. It has to print
`"url":"/api/titles?probe=old-paths"`, with `/api` in front:

```sh
curl -s -o /dev/null 'https://api.engram.vyoh.gg/titles?probe=old-paths'
docker logs --since 1m engram-prod-api-1 2>&1 | grep -o '"url":"[^"]*probe=old-paths"'
```

Undo: put the copy back, then step 3. That only works with an image that still
has the old paths. Remove the copy once such an image is no longer the way back,
because an old one put back later drops whatever certbot changed since.

## No `conf.d/` file

Neither vhost declares anything that has to live in the `http` context —
no `proxy_cache_path`, no `limit_req_zone`. If one ever does, it goes in its
own file under `/etc/nginx/conf.d/` and **every name in it must be prefixed
`engram_`**: that directory is one namespace shared with every other tenant,
and a colliding zone name makes nginx refuse to load with an error that names
neither file.
