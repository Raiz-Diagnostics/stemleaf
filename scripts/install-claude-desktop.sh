#!/usr/bin/env bash
# Installs Stemleaf into Claude Desktop on macOS or Linux: npm ci, find Node and Rscript, back up the Claude
# Desktop config, add the Stemleaf stdio entry. Safe to run twice.
set -euo pipefail
REPO=$(cd "$(dirname "$0")/.." && pwd); SERVER="$REPO/server"
echo "Stemleaf installer (repo: $REPO)"

NODE=$(command -v node || true)
[ -n "$NODE" ] || { echo "Node.js not found. Install Node 20 or newer (https://nodejs.org) and re-run."; exit 1; }
MAJOR=$("$NODE" --version | sed 's/^v//' | cut -d. -f1); [ "$MAJOR" -ge 20 ] || { echo "Node $MAJOR found; 20 or newer required."; exit 1; }
echo "Node: $NODE ($("$NODE" --version))"

RSCRIPT=$(command -v Rscript || true)
[ -n "$RSCRIPT" ] || [ ! -x /usr/local/bin/Rscript ] || RSCRIPT=/usr/local/bin/Rscript
[ -n "$RSCRIPT" ] || [ ! -x /opt/homebrew/bin/Rscript ] || RSCRIPT=/opt/homebrew/bin/Rscript
[ -n "$RSCRIPT" ] || { echo "Rscript not found. Install R 4.4 or newer (https://cloud.r-project.org) and re-run."; exit 1; }
echo "Rscript: $RSCRIPT"
if [ "$("$RSCRIPT" -e 'cat(requireNamespace("jsonlite", quietly=TRUE))' 2>/dev/null)" != "TRUE" ]; then
  echo "Installing the R package jsonlite into your user library..."
  "$RSCRIPT" -e 'dir.create(Sys.getenv("R_LIBS_USER"), recursive=TRUE, showWarnings=FALSE); install.packages("jsonlite", repos="https://cloud.r-project.org", lib=Sys.getenv("R_LIBS_USER"))' >/dev/null
fi

( cd "$SERVER" && echo "npm ci in $SERVER ..." && npm ci --no-audit --no-fund >/dev/null )

case "$(uname -s)" in
  Darwin) CFG="$HOME/Library/Application Support/Claude/claude_desktop_config.json" ;;
  *)      CFG="${XDG_CONFIG_HOME:-$HOME/.config}/Claude/claude_desktop_config.json" ;;
esac
mkdir -p "$(dirname "$CFG")"; [ -f "$CFG" ] || echo '{}' > "$CFG"
BACKUP="$CFG.bak-$(date +%Y%m%d%H%M%S)"; cp "$CFG" "$BACKUP"
echo "Config: $CFG (backup: $BACKUP)"
PY=$(command -v python3 || command -v python || true)
[ -n "$PY" ] || { echo "Python 3 not found (used to edit the config). Install it, or add the entry by hand: see the README."; exit 1; }
"$PY" - "$CFG" "$NODE" "$SERVER/server.mjs" "$RSCRIPT" <<'EOF'
import json, sys
cfg, node, server, rscript = sys.argv[1:5]
with open(cfg, encoding='utf-8-sig') as f:
    raw = f.read()
j = json.loads(raw) if raw.strip() else {}
if not isinstance(j, dict):
    sys.exit('The Claude Desktop config is not a JSON object; fix it or move it aside and re-run.')
if not isinstance(j.get('mcpServers'), dict):
    j['mcpServers'] = {}
j['mcpServers']['stemleaf'] = {'command': node, 'args': [server, '--stdio'], 'env': {'RSCRIPT': rscript}}
with open(cfg, 'w', encoding='utf-8') as f:
    json.dump(j, f, indent=2)
print('entry written')
EOF
echo
echo "Done. Quit Claude Desktop completely and reopen it."
echo "Then in a chat: 'Load this table with Stemleaf and open the Distribution of <column>'."
case "$(uname -s)" in
  Darwin) echo "Server log if anything fails: ~/Library/Logs/Claude/mcp-server-stemleaf.log" ;;
  *)      echo "Server log if anything fails: mcp-server-stemleaf.log in Claude Desktop's logs folder" ;;
esac
