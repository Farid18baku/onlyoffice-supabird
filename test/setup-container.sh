#!/bin/sh
# Copies the plugin, the test page and a test document into a running Document Server container.
# Usage: sh setup-container.sh <container> [captures]
set -eu
here=$(cd "$(dirname "$0")" && pwd)
C=$1
D=/var/www/onlyoffice/documentserver
tmp=$(mktemp -d)
python3 -I "$here/make-docx.py" "$tmp/doc.docx" ${2:-}
docker exec "$C" sh -c "rm -rf $D/sdkjs-plugins/sbtest $D/web-apps/sbtest; mkdir -p $D/web-apps/sbtest"
docker cp "$here/../plugin" "$C:$D/sdkjs-plugins/sbtest"
docker cp "$here/host.html" "$C:$D/web-apps/sbtest/host.html"
docker cp "$tmp/doc.docx" "$C:$D/web-apps/sbtest/doc.docx"
docker exec "$C" chmod -R a+rX "$D/sdkjs-plugins/sbtest" "$D/web-apps/sbtest"
rm -rf "$tmp"
