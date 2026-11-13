#!/usr/bin/env bash
# Runs inside the builder image. /src is apps/shell (read only), /pkg the staged package tree, /out receives the .deb.
set -euo pipefail

: "${DEB_NAME:?}"

cd /src
go build -tags gtk3,production -trimpath -buildvcs=false -ldflags='-s -w' -o /pkg/opt/mishu/mishu .

find /pkg -type d -exec chmod 0755 {} +
find /pkg -type f -perm -u+x -exec chmod 0755 {} +
find /pkg -type f ! -perm -u+x -exec chmod 0644 {} +

is_elf() { [ "$(head -c4 "$1" | od -An -tx1 | tr -d ' \n')" = 7f454c46 ]; }

work=$(mktemp -d)
mkdir "$work/debian"
printf 'Source: mishu\n\nPackage: mishu\nArchitecture: any\n' >"$work/debian/control"
args=()
while IFS= read -r -d '' file; do
  if is_elf "$file"; then args+=("-e$file"); fi
done < <(find /pkg/opt/mishu -type f -size +3c -print0)
depends=$(cd "$work" && dpkg-shlibdeps -O "${args[@]}")
echo "$depends" >&2

size=$(du -sk --exclude=DEBIAN /pkg | cut -f1)
{
  echo "Depends: ${depends#shlibs:Depends=}"
  echo "Installed-Size: $size"
} >>/pkg/DEBIAN/control

dpkg-deb --root-owner-group -Zxz -z6 --build /pkg "/out/$DEB_NAME"
