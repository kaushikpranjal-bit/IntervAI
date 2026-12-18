#!/bin/sh
set -e

if [ -z "$MONGO_APP_USERNAME" ] || [ -z "$MONGO_APP_PASSWORD" ]; then
  echo "[mongo-init] MONGO_APP_USERNAME and MONGO_APP_PASSWORD not set; skipping dedicated app user creation."
  exit 0
fi

APP_DB="${MONGO_APP_DB:-intervai}"

mongosh --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin <<EOF
use ${APP_DB};
if (!db.getUser("${MONGO_APP_USERNAME}")) {
  db.createUser({
    user: "${MONGO_APP_USERNAME}",
    pwd: "${MONGO_APP_PASSWORD}",
    roles: [{ role: "readWrite", db: "${APP_DB}" }]
  });
}
EOF
