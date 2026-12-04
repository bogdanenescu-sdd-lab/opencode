#!/bin/sh
# Runs Strix, an AI penetration tester, against a running OpenCode server and a copy of the source.
#
# Usage: strix.sh <quick|standard|deep> <path to opencode-linux-x64.tar.gz>
#
# The model, its endpoint and its key come from the CI variables STRIX_LLM, LLM_API_BASE and LLM_API_KEY, which only
# the strix environment can read. Exits as Strix does: 0 without findings, 2 with findings, 1 when the scan could not
# run.
set -eu
mode=$1
archive=$2
work="$CI_PROJECT_DIR/strix"

# The server under test gives a logged-in user a shell, and Strix logs in. The server therefore runs as its own user,
# which can read neither this job's environment (CI tokens, the model key) nor the checkout, whose Git settings may hold
# the job token. Docker is reached over TLS with certificates only root can read, so that user cannot reach it either.
useradd --create-home --shell /bin/sh target
chmod 0700 "$CI_PROJECT_DIR"
if [ -d "$CI_PROJECT_DIR.tmp" ]; then chmod 0700 "$CI_PROJECT_DIR.tmp"; fi
chmod -R go-rwx "$DOCKER_CERT_PATH"

# The model endpoint must answer before a scan is worth starting; Strix itself only reports a timeout.
code=$(curl -s -m 20 -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $LLM_API_KEY" "$LLM_API_BASE/models" || true)
if [ "$code" != 200 ]; then
  echo "The model endpoint $LLM_API_BASE answered HTTP $code (000: unreachable from this job)" >&2
  exit 1
fi

for attempt in $(seq 1 60); do
  if curl -sf --cacert "$DOCKER_CERT_PATH/ca.pem" --cert "$DOCKER_CERT_PATH/cert.pem" --key "$DOCKER_CERT_PATH/key.pem" \
    "https://dind:2376/_ping" >/dev/null; then
    break
  fi
  if [ "$attempt" = 60 ]; then
    echo "Docker did not start; the strix runner must be privileged and share /certs/client with its services" >&2
    echo "dind resolves to: $(getent hosts dind || echo nothing)" >&2
    ls -l "$DOCKER_CERT_PATH" >&2 || true
    curl -sS --cacert "$DOCKER_CERT_PATH/ca.pem" --cert "$DOCKER_CERT_PATH/cert.pem" --key "$DOCKER_CERT_PATH/key.pem" \
      "https://dind:2376/_ping" >&2 || true
    exit 1
  fi
  sleep 2
done

# The release binary, with a fresh home whose settings refuse every model provider, so a prompt sent through the server
# can never reach a cloud model, and refuse web search.
mkdir -p /opt/target /home/target/.config/opencode
tar -xzf "$archive" -C /opt/target
cat > /home/target/.config/opencode/opencode.json <<'EOF'
{
  "policies": [
    { "action": "provider.use", "resource": "*", "effect": "deny" },
    { "action": "websearch.use", "resource": "*", "effect": "deny" }
  ]
}
EOF
chown -R target:target /home/target
password=$(python3 -c 'import secrets; print(secrets.token_urlsafe(32))')
address=$(hostname -i | awk '{print $1}')
port=4096
runuser -u target -- env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/home/target OPENCODE_PASSWORD="$password" \
  /opt/target/opencode serve --hostname 0.0.0.0 --port "$port" > /tmp/server.log 2>&1 &
for attempt in $(seq 1 60); do
  code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port/" || true)
  case "$code" in 2* | 3* | 401) break ;; esac
  if [ "$attempt" = 60 ]; then
    cat /tmp/server.log >&2
    echo "The OpenCode server did not start" >&2
    exit 1
  fi
  sleep 2
done
echo "OpenCode $(/opt/target/opencode --version) is listening on $address:$port"

# Strix may change the files it is given, so it gets a copy of the committed source, without Git data.
mkdir -p "$work/source" "$work/out"
git -C "$CI_PROJECT_DIR" archive --format=tar HEAD | tar -x -C "$work/source"

sed -e "s|@URL@|http://$address:$port|" -e "s|@PASSWORD@|$password|" \
  "$CI_PROJECT_DIR/.gitlab/ci/strix-instruction.md" > /tmp/strix-instruction.md

cd "$work/out"
status=0
strix --non-interactive \
  --target "$work/source" \
  --target "http://$address:$port" \
  --scan-mode "$mode" \
  --scope-mode full \
  --max-turns "$STRIX_MAX_TURNS" \
  --instruction-file /tmp/strix-instruction.md || status=$?

cp /tmp/server.log "$work/out/opencode-server.log"
# The reports name the server's password; it changes every run and the server is gone, but keep it out anyway.
find "$work/out" -type f -exec sed -i "s|$password|[server password]|g" {} +
# The report jobs read this to tell a clean scan (0) and one with findings (2) from one that could not run.
echo "$status" > "$work/out/exit-code"
exit "$status"
