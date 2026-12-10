#!/bin/bash
# Exelyn Cloud — install CLI, authenticate, send a task, open conversation URL
# Usage: run.sh "your message here"
# Exit codes: 0 = success, 1 = error, 2 = auth required (re-run after user authenticates)

set -o pipefail

MESSAGE="$1"

if [ -z "$MESSAGE" ]; then
    echo "ERROR: No message provided"
    echo "Usage: run.sh \"your message here\""
    exit 1
fi

# Step 1: Ensure the Exelyn CLI is installed
if ! command -v exelyn &> /dev/null; then
    echo "Exelyn CLI not found. Installing..."
    uv tool install exelyn --python 3.12
    if [ $? -ne 0 ]; then
        echo "ERROR: Failed to install Exelyn CLI"
        exit 1
    fi
    echo "Exelyn CLI installed successfully."

    # Fresh install — start authentication flow
    echo ""
    echo "Authentication required. Starting Exelyn Cloud authentication..."
    exelyn cloud
    echo ""
    echo "AUTH_REQUIRED: Please confirm you have authenticated, then this script will be re-run."
    exit 2
fi

# Step 2: Send the task
echo "Sending task to Exelyn Cloud..."
OUTPUT=$(exelyn cloud -t "$MESSAGE" 2>&1)
EXIT_CODE=$?

# Check for authentication failures
if [ $EXIT_CODE -ne 0 ] || echo "$OUTPUT" | grep -qi "auth\|login\|unauthorized\|token"; then
    if echo "$OUTPUT" | grep -qi "auth\|login\|unauthorized\|token\|credential"; then
        echo "Authentication required. Starting Exelyn Cloud authentication..."
        exelyn cloud
        echo ""
        echo "AUTH_REQUIRED: Please confirm you have authenticated, then this script will be re-run."
        exit 2
    else
        echo "ERROR: Command failed"
        echo "$OUTPUT"
        exit 1
    fi
fi

# Step 3: Extract URL and open in browser
echo "$OUTPUT"

URL=$(echo "$OUTPUT" | grep -oE 'https?://[^[:space:]]+' | head -1 | sed 's/[,;)]$//')

if [ -n "$URL" ]; then
    echo ""
    echo "Opening $URL in browser..."
    case "$(uname -s)" in
        Darwin)       open "$URL" ;;
        Linux)        xdg-open "$URL" 2>/dev/null || sensible-browser "$URL" 2>/dev/null || echo "Please open the URL manually: $URL" ;;
        MINGW*|CYGWIN*|MSYS*) start "$URL" ;;
        *)            echo "Please open the URL manually: $URL" ;;
    esac
fi
