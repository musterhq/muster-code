#!/bin/sh
# Resets the throwaway Mattermost database (containers named h1222-mm-*) and provisions fresh users and bots into $1 (state file).
set -e
docker stop h1222-mm-app >/dev/null
docker exec h1222-mm-db psql -U mmuser -d postgres -c "DROP DATABASE mattermost" -c "CREATE DATABASE mattermost" >/dev/null
docker start h1222-mm-app >/dev/null
for i in $(seq 1 60); do curl -s -m2 http://127.0.0.1:18965/api/v4/system/ping | grep -q OK && break; sleep 3; done
node "$(dirname "$0")/mm-provision.mjs" http://127.0.0.1:18965 "$1"
